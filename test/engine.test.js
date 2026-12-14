import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toTimelineEvent } from '../src/engine/claude-code.js';
import { providerEnv } from '../src/engine/providers.js';

test('turns stream-json lines into readable timeline events', () => {
  assert.deepEqual(toTimelineEvent({ type: 'system', subtype: 'init', model: 'claude-opus-5-5' }), {
    kind: 'agent', text: 'session started · model claude-opus-5-5',
  });

  const events = toTimelineEvent({
    type: 'assistant',
    message: {
      content: [
        { type: 'text', text: 'Reproducing first.' },
        { type: 'tool_use', name: 'mcp__playwright__browser_navigate', input: { url: 'http://127.0.0.1:5100/' } },
        { type: 'tool_use', name: 'mcp__playwright__browser_click', input: { element: 'Delete button for Alpha' } },
        { type: 'tool_use', name: 'Edit', input: { file_path: 'server.js' } },
        { type: 'tool_use', name: 'Bash', input: { command: 'node --test test/' } },
      ],
    },
  });
  assert.deepEqual(events.map((e) => e.text), [
    'Reproducing first.',
    'browser · navigate http://127.0.0.1:5100/',
    'browser · click "Delete button for Alpha"',
    'edit server.js',
    '$ node --test test/',
  ]);
});

test('ignores events that carry nothing for the timeline', () => {
  assert.equal(toTimelineEvent({ type: 'user', message: { content: [] } }), null);
  assert.equal(toTimelineEvent({ type: 'result', total_cost_usd: 1.2 }), null);
});

test('subscription mode strips API keys so the local login is used', () => {
  const env = providerEnv({ type: 'subscription' }, { ANTHROPIC_API_KEY: 'sk', PATH: '/bin' });
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.equal(env.PATH, '/bin');
});

test('gateway mode points Claude Code at any Anthropic-compatible endpoint', () => {
  const env = providerEnv(
    { type: 'gateway', baseUrl: 'https://api.deepseek.com/anthropic', tokenEnv: 'DEEPSEEK_API_KEY' },
    { DEEPSEEK_API_KEY: 'k', ANTHROPIC_API_KEY: 'sk' },
  );
  assert.equal(env.ANTHROPIC_BASE_URL, 'https://api.deepseek.com/anthropic');
  assert.equal(env.ANTHROPIC_AUTH_TOKEN, 'k');
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
});

test('cloud providers set the Claude Code switches', () => {
  assert.equal(providerEnv({ type: 'bedrock', region: 'eu-west-1' }, {}).CLAUDE_CODE_USE_BEDROCK, '1');
  assert.equal(providerEnv({ type: 'vertex', projectId: 'p' }, {}).ANTHROPIC_VERTEX_PROJECT_ID, 'p');
  assert.throws(() => providerEnv({ type: 'anthropic' }, {}), /ANTHROPIC_API_KEY/);
});

test('local mode carries over the env block of ~/.claude/settings.json, nothing else', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { readUserSettingsEnv } = await import('../src/engine/providers.js');
  const home = mkdtempSync(join(tmpdir(), 'fixloop-home-'));
  mkdirSync(join(home, '.claude'));
  writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({
    env: { ANTHROPIC_BASE_URL: 'https://gw', CLAUDE_CODE_PLUGIN_DIRS: '/plugins' },
    hooks: { SessionStart: [] },
  }));
  const userEnv = readUserSettingsEnv(home);
  assert.deepEqual(userEnv, { ANTHROPIC_BASE_URL: 'https://gw' });
  const env = providerEnv({ type: 'local', cleanEnv: true }, { ANTHROPIC_API_KEY: 'stale', PATH: '/bin' }, userEnv);
  assert.equal(env.ANTHROPIC_BASE_URL, 'https://gw');
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.deepEqual(readUserSettingsEnv(join(home, 'missing')), {});
});

test('local cleanEnv drops inherited ANTHROPIC_* so ~/.claude settings decide', () => {
  const env = providerEnv({ type: 'local', cleanEnv: true }, { ANTHROPIC_API_KEY: 'stale', ANTHROPIC_BASE_URL: 'x', PATH: '/bin' }, {});
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.equal(env.ANTHROPIC_BASE_URL, undefined);
  assert.equal(env.PATH, '/bin');
});

test('agents never load the operator\'s CLAUDE.md or memory', () => {
  const env = providerEnv({ type: 'local' }, {}, {});
  assert.equal(env.CLAUDE_CODE_DISABLE_CLAUDE_MDS, '1');
  assert.equal(env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, '1');
});

test('each agent gets only its own built-in tools', async () => {
  const { builtinTools } = await import('../src/engine/claude-code.js');
  const { FIX_TOOLS, VERIFY_TOOLS } = await import('../src/prompts.js');
  assert.deepEqual(builtinTools(VERIFY_TOOLS), ['Write']);
  assert.deepEqual(builtinTools(FIX_TOOLS), ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'Bash']);
});
