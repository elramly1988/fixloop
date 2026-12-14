#!/usr/bin/env node
import { loadConfig } from './config.js';
import { Store } from './store.js';
import { startServer, startWorker } from './server.js';
import { processBug } from './pipeline.js';

const [cmd = 'serve', ...rest] = process.argv.slice(2);
const flag = (name) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};

const cfg = loadConfig(flag('config'));
if (flag('engine')) cfg.engine.type = flag('engine');
const store = new Store(cfg.runsDir);

if (cmd === 'serve') {
  startServer(cfg, store);
  startWorker(cfg, store);
} else if (cmd === 'fix') {
  // One-shot: fixloop fix --title "..." --steps "..." [--expected "..."] [--url /path]
  const bug = store.create({ title: flag('title'), steps: flag('steps'), expected: flag('expected'), actual: flag('actual'), url: flag('url') });
  store.on('change', (m) => m.type === 'event' && console.log(`  ${m.event.kind === 'step' ? `[${m.event.step}:${m.event.status}]` : '·'} ${m.event.text || ''}`));
  const done = await processBug(cfg, store, bug);
  console.log(JSON.stringify(done.result, null, 2));
  process.exit(done.status === 'fixed' ? 0 : 1);
} else {
  console.log('usage: fixloop serve | fixloop fix --title "..." --steps "..." [--expected "..."] [--config path]');
  process.exit(2);
}
