// Minimal GitHub REST client for branch-based delivery. Nothing is ever pushed
// to the base branch: every change goes to a new branch and a pull request.

type Dest = { owner: string; repo: string; baseBranch: string; token: string };

async function gh<T>(d: Dest, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`https://api.github.com/repos/${d.owner}/${d.repo}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${d.token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "Citewise",
      ...(init.body ? { "content-type": "application/json" } : {}),
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`GitHub ${init.method ?? "GET"} ${path} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export async function checkRepo(d: Dest, contentRoot?: string | null) {
  const repo = await gh<{ default_branch: string; permissions?: { push?: boolean } }>(d, "");
  await gh(d, `/branches/${encodeURIComponent(d.baseBranch)}`);
  if (contentRoot) await gh(d, `/contents/${contentRoot.replace(/^\/|\/$/g, "")}?ref=${encodeURIComponent(d.baseBranch)}`);
  return { defaultBranch: repo.default_branch, canPush: repo.permissions?.push !== false };
}

export async function listTree(d: Dest): Promise<string[]> {
  const t = await gh<{ tree: { path: string; type: string }[]; truncated: boolean }>(d, `/git/trees/${encodeURIComponent(d.baseBranch)}?recursive=1`);
  return t.tree.filter((x) => x.type === "blob").map((x) => x.path);
}

export async function readFile(d: Dest, path: string): Promise<string | null> {
  try {
    const f = await gh<{ content: string; encoding: string }>(d, `/contents/${path}?ref=${encodeURIComponent(d.baseBranch)}`);
    return Buffer.from(f.content, "base64").toString("utf8");
  } catch (e) {
    if ((e as Error).message.includes("404")) return null;
    throw e;
  }
}

export async function openPullRequest(d: Dest, opts: { branch: string; files: { path: string; content: string }[]; title: string; body: string }) {
  const ref = await gh<{ object: { sha: string } }>(d, `/git/ref/heads/${encodeURIComponent(d.baseBranch)}`);
  await gh(d, `/git/refs`, { method: "POST", body: JSON.stringify({ ref: `refs/heads/${opts.branch}`, sha: ref.object.sha }) });
  for (const f of opts.files) {
    let sha: string | undefined;
    try {
      sha = (await gh<{ sha: string }>(d, `/contents/${f.path}?ref=${encodeURIComponent(opts.branch)}`)).sha;
    } catch {
      sha = undefined;
    }
    await gh(d, `/contents/${f.path}`, {
      method: "PUT",
      body: JSON.stringify({ message: opts.title, content: Buffer.from(f.content, "utf8").toString("base64"), branch: opts.branch, ...(sha ? { sha } : {}) }),
    });
  }
  const pr = await gh<{ html_url: string; number: number }>(d, `/pulls`, {
    method: "POST",
    body: JSON.stringify({ title: opts.title, head: opts.branch, base: d.baseBranch, body: opts.body }),
  });
  return { url: pr.html_url, number: pr.number };
}

export async function closePullRequest(d: Dest, number: number) {
  await gh(d, `/pulls/${number}`, { method: "PATCH", body: JSON.stringify({ state: "closed" }) });
}

export async function pullRequestState(d: Dest, number: number): Promise<"open" | "merged" | "closed"> {
  const pr = await gh<{ state: string; merged: boolean }>(d, `/pulls/${number}`);
  return pr.merged ? "merged" : pr.state === "open" ? "open" : "closed";
}
