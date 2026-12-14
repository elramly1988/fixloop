import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Deterministic stand-in for Claude Code, used by the test suite and `FIXLOOP_ENGINE=fake`.
 * It knows the demo app's planted bugs, so the whole pipeline (worktree → fix → tests →
 * deploy → verify → commit) can be exercised in CI without spending tokens.
 */
const KNOWN_FIXES = [
  {
    match: /remaining|count/i,
    file: 'public/app.js',
    from: 'const remaining = todos.length;',
    to: 'const remaining = todos.filter((t) => !t.done).length;',
    rootCause: 'The counter used todos.length instead of counting items that are not done.',
  },
  {
    match: /empty/i,
    file: 'server.js',
    from: "if (typeof body.title !== 'string') return send(res, 400, { error: 'title required' });",
    to: "if (typeof body.title !== 'string' || !body.title.trim()) return send(res, 400, { error: 'title required' });",
    rootCause: 'The API only checked the title type, so a blank string passed validation.',
  },
  {
    match: /delet/i,
    file: 'server.js',
    from: 'todos.splice(index + 1, 1);',
    to: 'todos.splice(index, 1);',
    rootCause: 'Off-by-one: the delete handler spliced index + 1.',
  },
];

/** What each run was given, so tests can check what an agent could reach. */
export const calls = [];

export async function runAgent({ cwd, logDir, addDirs = [], name, prompt, reportPath, onEvent }) {
  calls.push({ name, cwd, logDir, addDirs, reportPath });
  const isVerify = name.startsWith('verify');
  onEvent({ kind: 'agent', text: `[fake engine] ${isVerify ? 'verifying' : 'fixing'}` });

  if (isVerify) {
    writeFileSync(reportPath, JSON.stringify({ verdict: 'pass', evidence: 'fake engine: assumed pass', variationsTried: [] }));
  } else {
    const title = prompt.match(/BUG #\d+: (.*)/)?.[1] || '';
    const fix = KNOWN_FIXES.find((f) => f.match.test(title));
    if (fix) {
      const path = join(cwd, fix.file);
      writeFileSync(path, readFileSync(path, 'utf8').replace(fix.from, fix.to));
      onEvent({ kind: 'tool', text: `edit ${fix.file}` });
    }
    writeFileSync(
      reportPath,
      JSON.stringify({
        reproduced: Boolean(fix),
        rootCause: fix?.rootCause || 'unknown',
        fix: fix ? `${fix.from} → ${fix.to}` : '',
        filesChanged: fix ? [fix.file] : [],
        testAdded: '',
        testsPassed: true,
      }),
    );
  }
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  return { ok: true, exitCode: 0, stopReason: 'success', costUsd: 0, turns: 1, durationMs: 5, summary: '', report, stderr: '' };
}
