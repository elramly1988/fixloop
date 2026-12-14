/** Open a pull request with the GitHub REST API (no gh CLI needed). */
export async function openPullRequest(cfg, { branch, title, body }) {
  const token = process.env[cfg.github.tokenEnv];
  if (!cfg.github.owner || !cfg.github.repo || !token) return null;
  const res = await fetch(`https://api.github.com/repos/${cfg.github.owner}/${cfg.github.repo}/pulls`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ title, head: branch, base: cfg.baseBranch, body }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`GitHub PR failed (${res.status}): ${json.message || JSON.stringify(json)}`);
  return json.html_url;
}

export function evidenceUrl(cfg, branch, path) {
  return `https://github.com/${cfg.github.owner}/${cfg.github.repo}/blob/${branch}/${path}?raw=true`;
}
