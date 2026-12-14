import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { q } from '../exec.js';
import { providerEnv } from './providers.js';

/** Parse one line of `claude -p --output-format stream-json` into a timeline event (or null). */
export function toTimelineEvent(msg) {
  if (msg.type === 'system' && msg.subtype === 'init') {
    return { kind: 'agent', text: `session started · model ${msg.model}` };
  }
  if (msg.type === 'assistant') {
    const out = [];
    for (const block of msg.message?.content || []) {
      if (block.type === 'text' && block.text.trim()) out.push({ kind: 'agent', text: block.text.trim().slice(0, 600) });
      if (block.type === 'tool_use') out.push({ kind: 'tool', text: describeTool(block) });
    }
    return out.length ? out : null;
  }
  return null;
}

function describeTool({ name, input = {} }) {
  if (name.startsWith('mcp__playwright__')) {
    const action = name.replace('mcp__playwright__browser_', '').replace('mcp__playwright__', '');
    return `browser · ${action}${input.url ? ` ${input.url}` : ''}${input.element ? ` "${input.element}"` : ''}`;
  }
  if (name === 'Bash') return `$ ${String(input.command).slice(0, 160)}`;
  if (['Read', 'Edit', 'Write'].includes(name)) return `${name.toLowerCase()} ${input.file_path || ''}`;
  return name;
}

/**
 * Run one headless Claude Code session.
 *
 * The agent writes its structured verdict to `reportPath` with the Write tool; that is
 * more robust than scraping prose. Cost and turn counts come from the final `result` event.
 *
 * The agent can reach only `cwd` and `addDirs`. Its MCP config and transcript go to `logDir`,
 * which it is not given, so one agent's transcript is never visible to the next.
 */
export async function runAgent({ cfg, cwd, logDir, addDirs = [], shotsDir, allowedOrigins = [], name, prompt, allowedTools, reportPath, onEvent, signal }) {
  const mcpFile = join(logDir, `${name}.mcp.json`);
  writeFileSync(
    mcpFile,
    JSON.stringify({
      mcpServers: {
        playwright: {
          command: 'npx',
          args: [
            '-y', cfg.engine.playwrightMcp, '--headless', '--isolated', '--output-dir', shotsDir,
            ...(allowedOrigins.length ? ['--allowed-origins', allowedOrigins.join(';')] : []),
          ],
        },
      },
    }),
  );

  const args = [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--model', cfg.engine.model,
    '--permission-mode', 'dontAsk',
    // Load only the built-in tools this agent is allowed; the rest do not exist for it.
    '--tools', builtinTools(allowedTools).join(','),
    '--allowedTools', allowedTools.join(','),
    '--mcp-config', mcpFile,
    '--strict-mcp-config',
    ...addDirs.flatMap((d) => ['--add-dir', d]),
    '--max-budget-usd', String(cfg.engine.maxBudgetUsdPerRun),
    '--no-session-persistence',
    // Never load the operator's personal settings: their hooks, plugins and memory tools could
    // carry context from one agent to the next. Provider variables come from providerEnv().
    '--setting-sources', 'project',
  ];

  const bin = process.env.FIXLOOP_CLAUDE_BIN || cfg.engine.claudeBin || 'claude';
  const win = process.platform === 'win32';
  const env = providerEnv(cfg.engine.provider);
  // Windows needs a shell to resolve claude.cmd; quote every arg ourselves in that case.
  const child = win
    ? spawn([bin, ...args].map((a, i) => (i === 0 ? a : q(a))).join(' '), { cwd, env, shell: true })
    : spawn(bin, args, { cwd, env });

  const transcript = createWriteStream(join(logDir, `${name}.jsonl`));
  let buffer = '';
  let result = null;

  const timer = setTimeout(() => child.kill('SIGKILL'), cfg.engine.timeoutMinutes * 60_000);
  signal?.addEventListener('abort', () => child.kill('SIGKILL'));

  child.stdout.on('data', (chunk) => {
    transcript.write(chunk);
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.type === 'result') result = msg;
      const ev = toTimelineEvent(msg);
      if (ev) [].concat(ev).forEach(onEvent);
    }
  });
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));

  child.stdin.end(prompt);
  const code = await new Promise((r) => child.on('close', r));
  clearTimeout(timer);
  transcript.end();

  const report = existsSync(reportPath) ? safeJson(readFileSync(reportPath, 'utf8')) : null;
  return {
    ok: code === 0 && result && !result.is_error,
    exitCode: code,
    stopReason: result?.subtype || 'no-result',
    costUsd: result?.total_cost_usd ?? 0,
    turns: result?.num_turns ?? 0,
    durationMs: result?.duration_ms ?? 0,
    summary: result?.result || '',
    report,
    stderr: stderr.slice(-2000),
  };
}

/** 'Bash(node *)' → 'Bash'; MCP tools come from --mcp-config instead. */
export function builtinTools(allowed) {
  return [...new Set(allowed.filter((t) => !t.startsWith('mcp__')).map((t) => t.replace(/\(.*$/, '')))];
}

function safeJson(s) {
  try { return JSON.parse(s); } catch { return null; }
}
