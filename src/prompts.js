const bugBlock = (bug, url) => `
BUG #${bug.id}: ${bug.title}
Page: ${url}${bug.url}
Steps to reproduce:
${bug.steps}
${bug.expected ? `Expected: ${bug.expected}\n` : ''}${bug.actual ? `Actual: ${bug.actual}\n` : ''}`.trim();

/** The fixer: reproduce in a real browser, find the root cause, fix it, prove it with a test. */
export function fixPrompt({ bug, url, reportPath, shotsDir, testCommand, previousFailure }) {
  return `You are an autonomous QA engineer working inside a git worktree of a web app.
A tester filed the bug below. The app from this worktree is running at ${url}.

${bugBlock(bug, url)}

Do this, in order:
1. REPRODUCE: use the Playwright browser tools to follow the steps at ${url}. Take a screenshot that shows the bug, saved as ${shotsDir}/bug-${bug.id}-before.png. If you cannot reproduce it after a real attempt, stop and report reproduced=false.
2. ROOT CAUSE: read the code and find why it happens. Fix the cause, not the symptom.
3. FIX: make the smallest correct change. Do not reformat unrelated code.
4. TEST: add or update an automated test that fails without your fix and passes with it, then run: ${testCommand}
   All tests must pass.
${previousFailure ? `\nA previous attempt FAILED independent verification:\n${previousFailure}\nAddress that specifically.\n` : ''}
Note: the running app was started before your edits. Do not try to restart it; an independent verifier will test your change on a fresh deploy.

Finally, write this JSON (and nothing else) to ${reportPath} with the Write tool:
{"reproduced": true|false, "rootCause": "<one or two sentences>", "fix": "<what you changed and why>", "filesChanged": ["..."], "testAdded": "<test name or file>", "testsPassed": true|false}`;
}

/**
 * The verifier runs in a fresh context: it never sees the fixer's reasoning or diff,
 * only the original bug report and a freshly deployed build. That independence is the point.
 */
export function verifyPrompt({ bug, url, reportPath, shotsDir }) {
  return `You are an independent QA verifier. Someone claims the bug below is fixed.
A fresh build is deployed at ${url}. You have not seen the fix and must not trust the claim.

${bugBlock(bug, url)}

1. Follow the reproduction steps exactly in the browser at ${url}.
2. Check the expected behaviour holds. Also try one or two obvious variations (e.g. a second item, an edge case) to make sure it is not a narrow patch.
3. Take a screenshot showing the result, saved as ${shotsDir}/bug-${bug.id}-after.png.

Write this JSON (and nothing else) to ${reportPath} with the Write tool:
{"verdict": "pass"|"fail", "evidence": "<what you did and observed>", "variationsTried": ["..."]}`;
}

export const FIX_TOOLS = [
  'Read', 'Edit', 'Write', 'Glob', 'Grep',
  'Bash(node *)', 'Bash(npm test*)', 'Bash(npm run test*)', 'Bash(npx vitest*)', 'Bash(npx jest*)',
  'Bash(git diff*)', 'Bash(git status*)', 'Bash(ls*)',
  'mcp__playwright',
];

export const VERIFY_TOOLS = ['Write', 'mcp__playwright'];
