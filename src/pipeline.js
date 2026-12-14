import { cpSync, existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { startApp } from './app-runner.js';
import { sh } from './exec.js';
import * as git from './git.js';
import { openPullRequest, evidenceUrl } from './github.js';
import { fixPrompt, verifyPrompt, FIX_TOOLS, VERIFY_TOOLS } from './prompts.js';

async function loadEngine(type) {
  if (type === 'fake') return import('./engine/fake.js');
  if (type === 'claude-code') return import('./engine/claude-code.js');
  throw new Error(`Unknown engine "${type}"`);
}

/**
 * bug report → worktree → reproduce + fix (agent 1) → tests → fresh deploy →
 * independent verify (agent 2) → retry up to N times → commit → PR.
 */
export async function processBug(cfg, store, bug) {
  const started = Date.now();
  const engine = await loadEngine(cfg.engine.type);
  const runDir = join(cfg.runsDir, `bug-${bug.id}`);
  const shotsDir = join(runDir, 'screenshots'); // collected evidence; no agent is given this folder
  const logDir = join(runDir, 'logs'); // transcripts + MCP configs; no agent is given this folder
  mkdirSync(shotsDir, { recursive: true });
  mkdirSync(logDir, { recursive: true });

  let cost = 0;
  const step = (name, status, text = '') => store.log(bug.id, { kind: 'step', step: name, status, text });
  const agentEvents = (e) => store.log(bug.id, e);
  const addCost = (r) => {
    cost += r.costUsd;
    store.update(bug.id, { costUsd: Number(cost.toFixed(4)) });
  };

  store.update(bug.id, { status: 'running', startedAt: new Date().toISOString() });
  step('worktree', 'start');
  const { dir, branch } = await git.createWorktree(cfg, bug.id);
  step('worktree', 'done', branch);

  let previousFailure = '';
  let fixReport = null;
  let verifyReport = null;
  let attempt = 0;

  try {
    for (attempt = 1; attempt <= cfg.maxAttempts; attempt++) {
      store.update(bug.id, { attempts: attempt });
      if (attempt > 1) await git.reset(dir);

      // 1. Reproduce + fix, against the unfixed build.
      step('fix', 'start', `attempt ${attempt}/${cfg.maxAttempts}`);
      const before = await startApp(cfg, dir);
      const fixDir = join(runDir, `fix-${attempt}`); // the fixer's only folder outside the worktree
      mkdirSync(fixDir, { recursive: true });
      const fixReportPath = join(fixDir, 'report.json');
      let fix;
      try {
        fix = await engine.runAgent({
          cfg, cwd: dir, logDir, addDirs: [fixDir], shotsDir: fixDir, allowedOrigins: [origin(before.url)], name: `fix-${attempt}`,
          prompt: fixPrompt({ bug, url: before.url, reportPath: fixReportPath, shotsDir: fixDir, testCommand: cfg.testCommand, previousFailure }),
          allowedTools: FIX_TOOLS, reportPath: fixReportPath, onEvent: agentEvents,
        });
      } finally {
        before.stop();
      }
      addCost(fix);
      fixReport = fix.report;
      collectShots(dir, shotsDir); // a screenshot saved into the worktree must not end up in the diff
      collectShots(fixDir, shotsDir);

      if (!fix.ok && !fixReport) throw new Error(`Fix agent stopped (${fix.stopReason}): ${fix.summary || fix.stderr}`);
      if (fixReport?.reproduced === false) {
        step('fix', 'fail', 'Could not reproduce the bug — needs more detail from the tester.');
        return finish('failed', 'not-reproduced');
      }
      if (!(await git.diffStat(dir))) {
        previousFailure = 'You reported a fix but no files changed.';
        step('fix', 'fail', previousFailure);
        continue;
      }
      step('fix', 'done', fixReport?.rootCause || fix.summary.slice(0, 300));

      // 2. Test gate — our own run, not the agent's word for it.
      step('tests', 'start', cfg.testCommand);
      const tests = await sh(cfg.testCommand, { cwd: dir, timeoutMs: 10 * 60_000 });
      if (tests.code !== 0) {
        previousFailure = `The test suite failed after your change:\n${(tests.stdout + tests.stderr).slice(-1500)}`;
        step('tests', 'fail', 'test suite failed');
        continue;
      }
      step('tests', 'done', 'all tests pass');

      // 3. Fresh deploy + independent verification. The verifier works in an empty folder of its
      //    own: no code, no diff, no fixer report or transcript, no file-reading tools, and a
      //    browser limited to the deployed app.
      step('verify', 'start', 'fresh deploy');
      const after = await startApp(cfg, dir);
      const verifyDir = join(runDir, `verify-${attempt}`);
      mkdirSync(verifyDir, { recursive: true });
      const verifyReportPath = join(verifyDir, 'report.json');
      let verify;
      try {
        verify = await engine.runAgent({
          cfg, cwd: verifyDir, logDir, shotsDir: verifyDir, allowedOrigins: [origin(after.url)], name: `verify-${attempt}`,
          prompt: verifyPrompt({ bug, url: after.url, reportPath: verifyReportPath, shotsDir: verifyDir }),
          allowedTools: VERIFY_TOOLS, reportPath: verifyReportPath, onEvent: agentEvents,
        });
      } finally {
        after.stop();
      }
      addCost(verify);
      verifyReport = verify.report;
      collectShots(verifyDir, shotsDir);

      if (verifyReport?.verdict === 'pass') {
        step('verify', 'done', verifyReport.evidence);
        break;
      }
      previousFailure = verifyReport?.evidence || `Verifier gave no verdict (${verify.stopReason}).`;
      step('verify', 'fail', previousFailure);
    }

    if (verifyReport?.verdict !== 'pass') return finish('failed', 'not-verified');

    // 4. Ship: commit (with evidence), push, open the PR.
    step('pr', 'start');
    const shots = listShots(runDir);
    if (cfg.github.commitEvidence && shots.length) {
      const dest = join(dir, '.fixloop', 'evidence', `bug-${bug.id}`);
      mkdirSync(dest, { recursive: true });
      for (const s of shots) cpSync(join(runDir, 'screenshots', s), join(dest, s));
    }
    const commit = await git.commitAll(dir, `fix: ${bug.title} (fixloop #${bug.id})\n\n${fixReport?.rootCause || ''}`);
    let prUrl = null;
    if (cfg.github.owner) {
      await git.push(dir, branch);
      prUrl = await openPullRequest(cfg, { branch, title: `fix: ${bug.title}`, body: prBody(cfg, bug, branch, shots, fixReport, verifyReport, attempt, cost, started) });
    }
    step('pr', 'done', prUrl || `branch ${branch} @ ${commit.slice(0, 7)} (no GitHub remote configured)`);
    return finish('fixed', 'verified', { commit, prUrl });
  } catch (err) {
    step('error', 'fail', err.message.slice(0, 1500));
    return finish('failed', 'error');
  } finally {
    await git.removeWorktree(cfg, dir); // the branch stays; only the checkout goes
  }

  function finish(status, outcome, extra = {}) {
    return store.update(bug.id, {
      status,
      finishedAt: new Date().toISOString(),
      result: {
        outcome,
        branch,
        attempts: attempt,
        costUsd: Number(cost.toFixed(4)),
        durationMs: Date.now() - started,
        rootCause: fixReport?.rootCause || '',
        fix: fixReport?.fix || '',
        filesChanged: fixReport?.filesChanged || [],
        testAdded: fixReport?.testAdded || '',
        verdict: verifyReport?.verdict || null,
        evidence: verifyReport?.evidence || '',
        screenshots: listShots(runDir),
        ...extra,
      },
    });
  }
}

function origin(url) {
  return new URL(url).origin;
}

/** Agents sometimes save screenshots relative to their cwd; move them into the evidence folder. */
function collectShots(from, shotsDir) {
  if (!existsSync(from)) return;
  for (const f of readdirSync(from)) if (/^bug-\d+-(before|after).*\.png$/i.test(f)) renameSync(join(from, f), join(shotsDir, f));
}

function listShots(runDir) {
  const d = join(runDir, 'screenshots');
  return existsSync(d) ? readdirSync(d).filter((f) => /\.(png|jpe?g)$/i.test(f)) : [];
}

function prBody(cfg, bug, branch, shots, fix, verify, attempts, cost, started) {
  const img = (name) => `![${name}](${evidenceUrl(cfg, branch, `.fixloop/evidence/bug-${bug.id}/${name}`)})`;
  const before = shots.find((s) => s.includes('before'));
  const after = shots.find((s) => s.includes('after'));
  const mins = ((Date.now() - started) / 60000).toFixed(1);
  return `## 🐞 ${bug.title}

**Reported steps**
${bug.steps}

### Root cause
${fix?.rootCause || '—'}

### Fix
${fix?.fix || '—'}

**Test added:** ${fix?.testAdded || '—'}

### Independent verification: ${verify?.verdict === 'pass' ? '✅ pass' : '❌ fail'}
${verify?.evidence || ''}
${verify?.variationsTried?.length ? `\nVariations tried: ${verify.variationsTried.join('; ')}` : ''}

| Before | After |
|---|---|
| ${before ? img(before) : '—'} | ${after ? img(after) : '—'} |

---
<sub>Opened by [fixloop](https://github.com/elramly1988/fixloop) · ${attempts} attempt(s) · ${mins} min · $${cost.toFixed(2)} · verified on a fresh deploy by a separate agent that never saw the diff</sub>`;
}
