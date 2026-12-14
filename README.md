# fixloop

**Bug report in, verified pull request out.**

A tester describes a bug in plain language. fixloop opens an isolated git worktree, has an AI agent reproduce the bug in a real browser, find the root cause, fix it and add a test. It then deploys the change fresh and hands it to a **second agent that has never seen the code or the diff**, which tries to break it. Only when that independent check passes does fixloop commit and open a PR with before/after screenshots, the root cause, cost and time.

<p align="center"><img src="docs/portal.png" alt="fixloop portal after a real run: three demo bugs fixed and independently verified" width="100%"></p>

<p align="center"><img src="docs/architecture.svg" alt="fixloop architecture: bug report, isolated worktree, fix agent, test gate, fresh deploy, independent verify agent, pull request" width="100%"></p>

Zero dependencies. Node 20+, git, and [Claude Code](https://docs.claude.com/en/docs/claude-code) with the [Playwright MCP](https://github.com/microsoft/playwright-mcp) server. Runs on **whatever your local Claude Code already uses** (subscription, key or gateway), or on **any API provider** you configure (Anthropic, Bedrock, Vertex, Foundry, DeepSeek, Kimi, OpenRouter, or LiteLLM in front of OpenAI, Gemini and local models).

## Why two agents

An agent that fixes a bug and then grades its own fix will usually say it worked. fixloop separates the roles:

| | Fix agent | Verify agent |
|---|---|---|
| Sees the code | yes | **no**: runs in an empty directory |
| Sees the diff / reasoning | its own | **no** |
| Tools | read/edit files, run tests, browser | **browser only** |
| Target | the build before the fix | a **fresh deploy** of the fixed branch |
| Job | reproduce, root-cause, fix, test | follow the original steps and try variations to break it |

And fixloop runs the test suite itself. An agent saying "tests pass" is not trusted.

## Quick start (no API cost)

```bash
git clone https://github.com/<you>/fixloop && cd fixloop
npm run demo                  # creates a demo todo app with 3 planted bugs + 3 queued reports
node src/cli.js serve --engine fake
# open http://localhost:4747
```

The `fake` engine is deterministic and knows the demo's bugs. It exercises the real pipeline (worktrees, deploys, test gate, commits) without spending tokens. It is what the test suite uses (`npm test`).

## Run it for real

```bash
npm run demo
npm start                     # engine: claude-code
```

Each report becomes one or two headless Claude Code sessions:

```
claude -p --output-format stream-json --model opus \
  --permission-mode dontAsk --allowedTools <allowlist> \
  --mcp-config <playwright> --strict-mcp-config --max-budget-usd 3
```

The stream is parsed live into the portal timeline. Cost and turn count come from the session's final `result` event.

One-shot from a terminal or CI:

```bash
node src/cli.js fix --title "Deleting a todo removes the wrong item" \
  --steps "1. Add Alpha, Bravo, Charlie  2. Delete Alpha" --expected "Alpha is gone"
```

## The big picture

<p align="center"><img src="docs/deployment.svg" alt="Deployment: tester, fixloop server (portal, worker, worktrees, preview apps, two Claude Code sessions, Playwright), model provider, GitHub, CI/CD" width="100%"></p>

Everything runs on one machine you control: a VPS, a cloud VM, a CI runner or your laptop. Only two things leave it: model calls to the provider you pick, and the branch plus PR to GitHub. Point the gateway at a local model and nothing leaves at all.

## Models and providers

fixloop always uses the Claude Code harness (tools, browser, permissions, streaming). The **model behind it** is one config line, `engine.provider`:

| `type` | What it uses | Config |
|---|---|---|
| `local` (default) | exactly what `claude` uses on this machine: your login, API key or gateway from `~/.claude/settings.json`. Zero setup | `{ "type": "local" }` |
| `subscription` | force the Claude login (Pro / Max / Team) and ignore any keys or gateways | `{ "type": "subscription" }` |
| `anthropic` | Anthropic API key | `{ "type": "anthropic", "apiKeyEnv": "ANTHROPIC_API_KEY" }` |
| `bedrock` | Amazon Bedrock, your AWS credentials | `{ "type": "bedrock", "region": "us-east-1" }` |
| `vertex` | Google Vertex AI, your gcloud credentials | `{ "type": "vertex", "region": "global", "projectId": "..." }` |
| `gateway` | any Anthropic-compatible endpoint | `{ "type": "gateway", "baseUrl": "https://api.deepseek.com/anthropic", "tokenEnv": "DEEPSEEK_API_KEY" }` |
| `custom` | raw env passthrough (e.g. Microsoft Foundry, see the Claude Code docs) | `{ "type": "custom", "env": { ... } }` |

With `gateway`, set `engine.model` to the provider's model name: `deepseek-chat`, `kimi-k2`, or whatever your LiteLLM proxy routes (GPT, Gemini, `ollama/*`). More examples are in `providerExamples` in [fixloop.config.example.json](fixloop.config.example.json).

Every type except `local` runs the agents with `--setting-sources project`, so your personal `~/.claude` settings (env overrides, hooks, plugins) never leak into a run, and `subscription` also strips any exported API key so the login is really used. Reported cost is Claude Code's estimate; with non-Anthropic models, check your provider's billing.

## Point it at your own app

Copy `fixloop.config.example.json` to `fixloop.config.json`:

| Key | Meaning |
|---|---|
| `repo`, `baseBranch` | the git repo to fix and the branch PRs target |
| `app.install`, `app.start` | how to install and start the app from a worktree; `PORT` is injected |
| `app.healthPath` | fixloop waits for this to respond before testing |
| `testCommand` | the gate every fix must pass |
| `engine.model`, `engine.maxBudgetUsdPerRun`, `engine.timeoutMinutes` | per-session limits |
| `maxAttempts` | fix → verify rounds before giving up |
| `github.owner`, `github.repo`, `github.tokenEnv` | set these and fixloop pushes the branch and opens the PR via the REST API |
| `github.commitEvidence` | commit screenshots under `.fixloop/evidence/` so the PR can show them |

## Safety model

- Every fix happens in its **own git worktree and branch**. Your checkout and `main` are never touched.
- Agents run with `--permission-mode dontAsk` and an **explicit tool allowlist**. Anything not on the list is denied, not prompted.
- The **verifier is isolated from the fixer**. It starts in an empty folder of its own, has no tool that reads files, and its browser may only open the freshly deployed app. The worktree, the fixer's report and both agents' transcripts sit in folders it is never given. A test checks this on every run of the suite.
- Agents **never load your personal Claude Code setup**: your hooks, plugins, `CLAUDE.md` and memory are all off, and each agent gets only the built-in tools on its allowlist (the verifier gets just `Write`).
- Hard **budget and time caps** per session (`--max-budget-usd`, timeout kill).
- fixloop **never pushes to the base branch**. It opens a PR, and a human merges.
- Bugs that cannot be reproduced are rejected back to the tester instead of being "fixed" speculatively.

## Project layout

```
src/
  pipeline.js          the state machine: worktree → fix → tests → deploy → verify → PR
  engine/claude-code.js  headless Claude Code runner + stream-json parser
  engine/fake.js       deterministic engine for tests and demos
  prompts.js           fix and verify prompts + tool allowlists
  server.js            portal API, SSE live updates, worker loop
  ui/index.html        the portal (single file)
demo-app/              todo app with three planted bugs
test/                  end-to-end pipeline tests (fake engine) + parser tests
```

## Results

Real run on the demo app: Claude Opus 5.5 through a local Claude Code install, one bug at a time.

| Bug (demo app) | Root cause the agent found | Test it added | Attempts | Time | Cost |
|---|---|---|---|---|---|
| Delete removes the wrong item | `todos.splice(index + 1, 1)`, off by one | `deletes the requested todo, not its neighbour` | 1 | 7.6 min | $0.50 |
| Items-left counter counts done items | footer used `todos.length` | `items-left counter excludes completed todos` | 1 | 8.6 min | $0.46 |
| Empty todos can be added | API only checked the title's type, not blank/whitespace | `rejects empty or whitespace-only titles` | 1 | 9.1 min | $0.51 |
| **Total** | | | | **25.3 min** | **$1.47** |

| Before (bug reproduced by the fix agent) | After (fresh deploy, checked by the verifier) |
|---|---|
| ![before](docs/demo-bug1-before.png) | ![after](docs/demo-bug1-after.png) |

Each fix was independently verified on a fresh deploy. The verifier also tried variations of its own, such as deleting the last item, deleting a middle item, and a title of only spaces.

## Roadmap

- OpenAI-compatible engine (any model behind a chat-completions endpoint)
- Parallel workers with per-bug containers
- Intake from Jira / Linear / GitHub Issues; GitLab and Azure DevOps PRs
- Preview environments via Docker for apps that need a database

## License

MIT
