import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';

const DEFAULTS = {
  baseBranch: 'main',
  worktreeRoot: './.fixloop/worktrees',
  runsDir: './.fixloop/runs',
  port: 4747,
  app: { install: '', start: 'npm start', healthPath: '/', portRangeStart: 5100 },
  testCommand: 'npm test',
  engine: { type: 'claude-code', provider: { type: 'local' }, model: 'opus', maxBudgetUsdPerRun: 3, timeoutMinutes: 20, playwrightMcp: '@playwright/mcp@latest' },
  maxAttempts: 3,
  github: { owner: '', repo: '', tokenEnv: 'GITHUB_TOKEN', commitEvidence: true },
};

function merge(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(over || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) ? merge(base[k] || {}, v) : v;
  }
  return out;
}

/** Load fixloop.config.json (or the given path). Relative paths resolve against the config file. */
export function loadConfig(path = 'fixloop.config.json') {
  const file = resolve(path);
  if (!existsSync(file)) {
    throw new Error(`Config not found: ${file}\nCopy fixloop.config.example.json to fixloop.config.json, or run "npm run demo".`);
  }
  const cfg = merge(DEFAULTS, JSON.parse(readFileSync(file, 'utf8')));
  const base = dirname(file);
  cfg.repo = resolve(base, cfg.repo);
  cfg.worktreeRoot = resolve(base, cfg.worktreeRoot);
  cfg.runsDir = resolve(base, cfg.runsDir);
  if (process.env.FIXLOOP_ENGINE) cfg.engine.type = process.env.FIXLOOP_ENGINE;
  return cfg;
}
