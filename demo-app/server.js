// A tiny todo app used to demo fixloop. It ships with three planted bugs.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const todos = [];
let nextId = 1;

export function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'content-type': type });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

function readJson(req) {
  return new Promise((resolve) => {
    let s = '';
    req.on('data', (d) => (s += d));
    req.on('end', () => {
      try { resolve(JSON.parse(s || '{}')); } catch { resolve({}); }
    });
  });
}

const file = (name) => readFileSync(new URL(`./public/${name}`, import.meta.url));

export async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'GET' && url.pathname === '/') return send(res, 200, file('index.html'), 'text/html');
  if (req.method === 'GET' && url.pathname === '/app.js') return send(res, 200, file('app.js'), 'text/javascript');
  if (req.method === 'GET' && url.pathname === '/api/todos') return send(res, 200, todos);

  if (req.method === 'POST' && url.pathname === '/api/todos') {
    const body = await readJson(req);
    if (typeof body.title !== 'string') return send(res, 400, { error: 'title required' });
    const todo = { id: nextId++, title: body.title.trim(), done: false };
    todos.push(todo);
    return send(res, 201, todo);
  }

  const m = url.pathname.match(/^\/api\/todos\/(\d+)$/);
  if (m) {
    const index = todos.findIndex((t) => t.id === Number(m[1]));
    if (index < 0) return send(res, 404, { error: 'not found' });
    if (req.method === 'PATCH') {
      const body = await readJson(req);
      todos[index].done = Boolean(body.done);
      return send(res, 200, todos[index]);
    }
    if (req.method === 'DELETE') {
      todos.splice(index + 1, 1);
      return send(res, 204, '', 'text/plain');
    }
  }
  send(res, 404, { error: 'not found' });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  createServer(handle).listen(port, () => console.log(`todo app on http://localhost:${port}`));
}
