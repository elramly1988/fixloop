import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Where the model behind the Claude Code harness comes from.
 *
 * The harness (tools, browser, permissions, stream-json) stays the same; only the
 * environment handed to the `claude` process changes.
 *
 *   local         (default) whatever `claude` already uses on this machine: your login,
 *                 API key or gateway from ~/.claude/settings.json. Zero setup.
 *   subscription  force the Claude login (Pro / Max / Team), ignoring any keys or gateways.
 *   anthropic     Anthropic API key.
 *   bedrock       Amazon Bedrock (uses your AWS credentials).
 *   vertex        Google Vertex AI (uses your gcloud credentials).
 *   gateway       any Anthropic-compatible endpoint: DeepSeek, Moonshot Kimi, OpenRouter,
 *                 or a LiteLLM proxy in front of OpenAI, Gemini, Azure, Ollama…
 *   custom        pass `env` through untouched (e.g. Microsoft Foundry; see Claude Code docs).
 *
 * Every type also accepts `env: { ... }` for extra variables.
 *
 * Agents always run with `--setting-sources project` and with CLAUDE.md and auto-memory
 * switched off, so the operator's personal hooks, plugins, instructions and memory never reach them. For `local`, the `env` block of ~/.claude/settings.json
 * (where a gateway or API key usually lives) is carried over explicitly instead.
 */
export function providerEnv(provider = { type: 'local' }, processEnv = process.env, userEnv = readUserSettingsEnv()) {
  const env = { ...processEnv };
  const secret = (name, fallback) => {
    const key = name || fallback;
    if (!processEnv[key]) throw new Error(`Provider "${provider.type}" needs the ${key} environment variable.`);
    return processEnv[key];
  };

  switch (provider.type || 'local') {
    case 'local':
      // cleanEnv: drop ANTHROPIC_* inherited from the parent process (e.g. an IDE or desktop app
      // session) so ~/.claude/settings.json alone decides the login, key or gateway.
      if (provider.cleanEnv) for (const k of Object.keys(env)) if (k.startsWith('ANTHROPIC_')) delete env[k];
      Object.assign(env, userEnv);
      break;
    case 'subscription':
      // An API key in the environment would silently take precedence over the login.
      delete env.ANTHROPIC_API_KEY;
      delete env.ANTHROPIC_AUTH_TOKEN;
      delete env.ANTHROPIC_BASE_URL;
      break;
    case 'anthropic':
      env.ANTHROPIC_API_KEY = secret(provider.apiKeyEnv, 'ANTHROPIC_API_KEY');
      break;
    case 'bedrock':
      env.CLAUDE_CODE_USE_BEDROCK = '1';
      if (provider.region) env.AWS_REGION = provider.region;
      break;
    case 'vertex':
      env.CLAUDE_CODE_USE_VERTEX = '1';
      if (provider.region) env.CLOUD_ML_REGION = provider.region;
      if (provider.projectId) env.ANTHROPIC_VERTEX_PROJECT_ID = provider.projectId;
      break;
    case 'gateway':
      if (!provider.baseUrl) throw new Error('Provider "gateway" needs baseUrl.');
      env.ANTHROPIC_BASE_URL = provider.baseUrl;
      env.ANTHROPIC_AUTH_TOKEN = secret(provider.tokenEnv, 'GATEWAY_API_KEY');
      delete env.ANTHROPIC_API_KEY;
      break;
    case 'custom':
      break;
    default:
      throw new Error(`Unknown provider type "${provider.type}"`);
  }
  return {
    ...env,
    // Keep the operator's personal CLAUDE.md and auto-memory out of every agent.
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    ...(provider.env || {}),
  };
}

/** Short human label for the portal and PR footer. */
export function providerLabel(provider = {}) {
  const type = provider.type || 'local';
  if (type === 'local') return 'local Claude Code';
  if (type === 'gateway') return `gateway ${new URL(provider.baseUrl).host}`;
  return type === 'subscription' ? 'Claude subscription (local)' : type;
}

/**
 * The `env` block of the operator's ~/.claude/settings.json, minus plugin wiring.
 * Only the variables are carried over; hooks, plugins and other settings are not.
 */
export function readUserSettingsEnv(home = homedir()) {
  const file = join(home, '.claude', 'settings.json');
  if (!existsSync(file)) return {};
  try {
    const env = JSON.parse(readFileSync(file, 'utf8')).env || {};
    return Object.fromEntries(Object.entries(env).filter(([k]) => !/PLUGIN/i.test(k)));
  } catch {
    return {};
  }
}

