import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { handle } from '../server.js';

let server;
let base;
before(async () => {
  server = createServer(handle).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const post = (title) => fetch(`${base}/api/todos`, { method: 'POST', body: JSON.stringify({ title }) });

test('creates a todo', async () => {
  const res = await post('Buy milk');
  assert.equal(res.status, 201);
  assert.equal((await res.json()).title, 'Buy milk');
});

test('marks a todo done', async () => {
  const todo = await (await post('Walk dog')).json();
  const res = await fetch(`${base}/api/todos/${todo.id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) });
  assert.equal((await res.json()).done, true);
});
