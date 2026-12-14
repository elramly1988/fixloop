// End-to-end run of the real pipeline (worktree, app deploys, test gate, commit)
// with the deterministic fake engine standing in for Claude Code.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.js';
import { processBug } from '../src/pipeline.js';

let root;
let cfg;

before(() => {
  root = mkdtempSync(join(tmpdir(), 'fixloop-'));
  const repo = join(root, 'repo');
  cpSync('demo-app', repo, { recursive: true });
  const git = (c) => execSync(`git ${c}`, { cwd: repo, stdio: 'pipe' });
  git('init -b main');
  git('add -A');
  git('-c user.name=t -c user.email=t@t commit -m init');
  cfg = {
    repo,
    baseBranch: 'main',
    worktreeRoot: join(root, 'wt'),
    runsDir: join(root, 'runs'),
    app: { install: '', start: 'node server.js', healthPath: '/', portRangeStart: 5600 },
    testCommand: 'node --test test/*.test.js',
    engine: { type: 'fake' },
    maxAttempts: 2,
    github: { owner: '', commitEvidence: false },
  };
});

after(() => rmSync(root, { recursive: true, force: true }));

const cases = [
  ['Deleting a todo removes the wrong item', 'server.js', 'todos.splice(index, 1);'],
  ['Items-left counter counts completed todos', 'public/app.js', 'filter((t) => !t.done)'],
  ['Empty todos can be added', 'server.js', '!body.title.trim()'],
];

for (const [title, file, expectInFix] of cases) {
  test(`fixes: ${title}`, async () => {
    const store = new Store(cfg.runsDir);
    const bug = store.create({ title, steps: 'see title' });
    const done = await processBug(cfg, store, bug);

    assert.equal(done.status, 'fixed', JSON.stringify(done.events.filter((e) => e.status === 'fail'), null, 2));
    assert.equal(done.result.verdict, 'pass');
    const steps = done.events.filter((e) => e.kind === 'step' && e.status === 'done').map((e) => e.step);
    assert.deepEqual(steps, ['worktree', 'fix', 'tests', 'verify', 'pr']);

    // The fix lives on its own branch, not on main.
    const onBranch = execSync(`git show ${done.result.branch}:${file}`, { cwd: cfg.repo }).toString();
    const onMain = execSync(`git show main:${file}`, { cwd: cfg.repo }).toString();
    assert.ok(onBranch.includes(expectInFix));
    assert.ok(!onMain.includes(expectInFix));
  });
}

test('gives up cleanly when the bug cannot be reproduced', async () => {
  const store = new Store(cfg.runsDir);
  const bug = store.create({ title: 'Logo is the wrong shade of blue', steps: 'look at it' });
  const done = await processBug(cfg, store, bug);
  assert.equal(done.status, 'failed');
  assert.equal(done.result.outcome, 'not-reproduced');
});

test('the verifier can reach nothing the fixer wrote', async () => {
  const { calls } = await import('../src/engine/fake.js');
  const { readdirSync } = await import('node:fs');
  const { relative, isAbsolute } = await import('node:path');
  const inside = (child, parent) => { const r = relative(parent, child); return !r.startsWith('..') && !isAbsolute(r); };
  const verifies = calls.filter((c) => c.name.startsWith('verify'));
  assert.ok(verifies.length > 0);
  for (const v of verifies) {
    const reach = [v.cwd, ...v.addDirs];
    const fixes = calls.filter((c) => c.name.startsWith('fix'));
    for (const f of fixes) {
      for (const dir of reach) {
        assert.ok(!inside(f.reportPath, dir), `verifier can reach ${f.reportPath}`);
        assert.ok(!inside(f.cwd, dir) && !inside(dir, f.cwd), 'verifier can reach the worktree');
      }
    }
    for (const dir of reach) assert.ok(!inside(v.logDir, dir), 'verifier can reach the transcripts');
    assert.deepEqual(readdirSync(v.cwd).filter((n) => n !== 'report.json'), [], 'verifier folder holds only its own report');
  }
});
