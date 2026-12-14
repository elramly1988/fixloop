import { spawn } from 'node:child_process';

/** Run a shell command, resolve { code, stdout, stderr }. Never rejects on non-zero exit. */
export function sh(command, { cwd, env, timeoutMs = 10 * 60_000, input } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, { cwd, env: { ...process.env, ...env }, shell: true });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    if (input) child.stdin.end(input);
    else child.stdin.end();
  });
}

/** Like sh() but throws with the command output when it fails. */
export async function run(command, opts) {
  const r = await sh(command, opts);
  if (r.code !== 0) throw new Error(`Command failed (${r.code}): ${command}\n${r.stderr || r.stdout}`);
  return r.stdout.trim();
}

/** Quote one argument for the platform shell. */
export function q(arg) {
  const s = String(arg);
  if (process.platform === 'win32') return `"${s.replace(/"/g, '\\"')}"`;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}
