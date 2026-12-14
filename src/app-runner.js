import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { sh } from './exec.js';

function freePort(start) {
  return new Promise((resolve) => {
    const srv = createServer();
    srv.once('error', () => resolve(freePort(start + 1)));
    srv.listen(start, '127.0.0.1', () => srv.close(() => resolve(start)));
  });
}

async function waitForHttp(url, timeoutMs) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const r = await fetch(url);
      if (r.status < 500) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`App did not come up at ${url} within ${timeoutMs / 1000}s`);
}

/**
 * Start the target app from a worktree on its own port — the "deploy" step.
 * Returns { url, stop, logs }.
 */
export async function startApp(cfg, dir) {
  if (cfg.app.install) {
    const r = await sh(cfg.app.install, { cwd: dir, timeoutMs: 10 * 60_000 });
    if (r.code !== 0) throw new Error(`Install failed:\n${r.stderr || r.stdout}`);
  }
  const port = await freePort(cfg.app.portRangeStart);
  const child = spawn(cfg.app.start, { cwd: dir, shell: true, env: { ...process.env, PORT: String(port) } });
  let logs = '';
  child.stdout.on('data', (d) => (logs += d));
  child.stderr.on('data', (d) => (logs += d));
  const url = `http://127.0.0.1:${port}`;
  const stop = () => {
    if (child.exitCode !== null) return;
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']);
    else child.kill('SIGTERM');
  };
  try {
    await waitForHttp(url + cfg.app.healthPath, 30_000);
  } catch (e) {
    stop();
    throw new Error(`${e.message}\n--- app output ---\n${logs.slice(-2000)}`);
  }
  return { url, port, stop, logs: () => logs };
}
