import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { run, sh, q } from './exec.js';

/** Each bug gets its own git worktree + branch, so fixes never touch the main checkout. */
export async function createWorktree(cfg, bugId) {
  mkdirSync(cfg.worktreeRoot, { recursive: true });
  const branch = `fixloop/bug-${bugId}`;
  const dir = join(cfg.worktreeRoot, `bug-${bugId}`);
  if (existsSync(dir)) await removeWorktree(cfg, dir);
  await sh(`git branch -D ${q(branch)}`, { cwd: cfg.repo }); // stale branch from an earlier run
  await run(`git worktree add -b ${q(branch)} ${q(dir)} ${q(cfg.baseBranch)}`, { cwd: cfg.repo });
  return { dir, branch };
}

export async function removeWorktree(cfg, dir) {
  await sh(`git worktree remove --force ${q(dir)}`, { cwd: cfg.repo });
}

export async function diffStat(dir) {
  return (await sh('git status --porcelain', { cwd: dir })).stdout.trim();
}

export async function diff(dir) {
  return (await sh('git diff', { cwd: dir })).stdout;
}

/** Discard the agent's edits (used between failed attempts). */
export async function reset(dir) {
  await run('git checkout -- .', { cwd: dir });
  await run('git clean -fd', { cwd: dir });
}

export async function commitAll(dir, message) {
  await run('git add -A', { cwd: dir });
  await run(`git -c user.name=fixloop -c user.email=fixloop@users.noreply.github.com commit -m ${q(message)}`, { cwd: dir });
  return run('git rev-parse HEAD', { cwd: dir });
}

export async function push(dir, branch) {
  await run(`git push -u origin ${q(branch)} --force-with-lease`, { cwd: dir, timeoutMs: 120_000 });
}
