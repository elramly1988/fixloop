// Sets up a throwaway git repo from demo-app/, writes fixloop.config.json and seeds three bug reports.
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../src/store.js';

// Lives outside the project by default: short paths keep git happy on Windows.
const demoRoot = resolve(process.env.FIXLOOP_DEMO_DIR || join(tmpdir(), 'fixloop-demo'));
const target = join(demoRoot, 'todo-app');
rmSync(demoRoot, { recursive: true, force: true });
cpSync('demo-app', target, { recursive: true });

const git = (c) => execSync(`git ${c}`, { cwd: target, stdio: 'pipe' });
git('init -b main');
git('add -A');
git('-c user.name=demo -c user.email=demo@example.com commit -m "todo app"');

if (process.env.FIXLOOP_FRESH_CONFIG || !existsSync('fixloop.config.json')) {
  const cfg = JSON.parse(readFileSync('fixloop.config.example.json', 'utf8'));
  cfg.repo = target;
  cfg.worktreeRoot = join(demoRoot, 'worktrees');
  cfg.runsDir = join(demoRoot, 'runs');
  writeFileSync('fixloop.config.json', JSON.stringify(cfg, null, 2));
}

const store = new Store(JSON.parse(readFileSync('fixloop.config.json', 'utf8')).runsDir);
store.create({
  title: 'Deleting a todo removes the wrong item',
  steps: '1. Add three todos: "Alpha", "Bravo", "Charlie"\n2. Click Delete next to "Alpha"',
  expected: '"Alpha" disappears; "Bravo" and "Charlie" remain',
  actual: '"Bravo" disappears and "Alpha" is still there',
});
store.create({
  title: 'Items-left counter counts completed todos',
  steps: '1. Add two todos\n2. Tick the checkbox on one of them',
  expected: 'The footer says "1 item left"',
  actual: 'It still says "2 items left"',
});
store.create({
  title: 'Empty todos can be added',
  steps: '1. Leave the input empty (or type only spaces)\n2. Click Add',
  expected: 'Nothing is added',
  actual: 'A blank todo appears in the list',
});

console.log(`Demo repo ready at ${target} with 3 bug reports queued.\nNext: npm start, then open http://localhost:4747`);
