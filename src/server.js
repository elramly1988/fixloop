import { createServer } from 'node:http';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { processBug } from './pipeline.js';

const UI = join(fileURLToPath(new URL('.', import.meta.url)), 'ui');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml' };

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', (d) => {
      s += d;
      if (s.length > 1e6) req.destroy();
    });
    req.on('end', () => {
      try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); }
    });
  });
}

/** Serve a file only if it stays inside `root` (no path traversal). */
function serveFile(res, root, rel) {
  const path = normalize(join(root, rel));
  if (!path.startsWith(normalize(root) + sep) || !existsSync(path)) return json(res, 404, { error: 'not found' });
  res.writeHead(200, { 'content-type': TYPES[extname(path).toLowerCase()] || 'application/octet-stream' });
  createReadStream(path).pipe(res);
}

export function startServer(cfg, store) {
  const clients = new Set();
  store.on('change', (msg) => {
    const line = `data: ${JSON.stringify(msg)}\n\n`;
    for (const c of clients) c.write(line);
  });

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'content-type': TYPES['.html'] });
        return res.end(readFileSync(join(UI, 'index.html')));
      }
      if (req.method === 'GET' && url.pathname.startsWith('/ui/')) return serveFile(res, UI, url.pathname.slice(4));
      if (req.method === 'GET' && url.pathname === '/api/bugs') return json(res, 200, store.list());
      if (req.method === 'GET' && url.pathname.startsWith('/api/bugs/')) {
        const bug = store.get(url.pathname.split('/')[3]);
        return bug ? json(res, 200, bug) : json(res, 404, { error: 'not found' });
      }
      if (req.method === 'POST' && url.pathname === '/api/bugs') {
        const bug = store.create(await readBody(req));
        return json(res, 201, bug);
      }
      if (req.method === 'POST' && /^\/api\/bugs\/\d+\/retry$/.test(url.pathname)) {
        const bug = store.get(url.pathname.split('/')[3]);
        if (!bug || bug.status === 'running') return json(res, 409, { error: 'cannot retry' });
        return json(res, 200, store.update(bug.id, { status: 'queued', events: [], result: null, costUsd: 0, attempts: 0 }));
      }
      if (req.method === 'GET' && url.pathname === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
        res.write(': connected\n\n');
        clients.add(res);
        const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
        req.on('close', () => {
          clearInterval(ping);
          clients.delete(res);
        });
        return;
      }
      if (req.method === 'GET' && url.pathname.startsWith('/runs/')) return serveFile(res, cfg.runsDir, url.pathname.slice(6));
      json(res, 404, { error: 'not found' });
    } catch (e) {
      json(res, 400, { error: e.message });
    }
  });

  server.listen(cfg.port, () => console.log(`fixloop portal → http://localhost:${cfg.port}`));
  return server;
}

/** One bug at a time: agents edit files and drive a browser, so serial is the safe default. */
export function startWorker(cfg, store) {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    const bug = store.nextQueued();
    if (!bug) return;
    busy = true;
    try {
      console.log(`▶ bug #${bug.id}: ${bug.title}`);
      const done = await processBug(cfg, store, bug);
      console.log(`■ bug #${bug.id}: ${done.status} (${done.result?.outcome}) $${done.costUsd}`);
    } catch (e) {
      console.error(e);
      store.update(bug.id, { status: 'failed' });
    } finally {
      busy = false;
      setImmediate(tick);
    }
  };
  store.on('change', (m) => m.type === 'bug' && m.bug.status === 'queued' && tick());
  setInterval(tick, 3000);
  tick();
}
