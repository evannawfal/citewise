import { and, desc, eq, isNull } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { REAL_PLATFORMS, platformConfigured } from "@/lib/platforms";
import { appUrl } from "@/lib/notify";
import { llmModelName, llmProvider } from "@/lib/llm";
import { Notice, PageHeader, Panel, Status, Tag, fmtAgo, inputClass, selectClass } from "@/components/ui";
import { CopyButton, SubmitButton } from "@/components/client";
import { Flash } from "@/components/flash";
import * as A from "../actions";

export const metadata = { title: "Integrations" };

const CATS = [
  { id: "action_required", label: "Needs you" },
  { id: "completion", label: "Finished work" },
  { id: "error", label: "Errors" },
  { id: "insight", label: "Insights" },
  { id: "status_update", label: "Status updates" },
];

export default async function Integrations({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  const { session } = await requireProject(projectId);
  const db = await getDb();
  const [[gh], hooks, keys] = await Promise.all([
    db.select().from(s.destinations).where(and(eq(s.destinations.projectId, projectId), eq(s.destinations.platform, "github"))),
    db.select().from(s.webhooks).where(eq(s.webhooks.workspaceId, session.workspaceId)).orderBy(s.webhooks.createdAt),
    db.select().from(s.apiKeys).where(and(eq(s.apiKeys.workspaceId, session.workspaceId), isNull(s.apiKeys.revokedAt))).orderBy(desc(s.apiKeys.createdAt)),
  ]);
  const mcpUrl = appUrl("/api/mcp");
  const apiUrl = appUrl("/api/v1");
  const provider = llmProvider();

  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Integrations" sub="Where answers come from, where work is delivered, and how your own agents and tools reach Citewise." />
      {sp.newKey && (
        <div className="mb-4">
          <Notice tone="warn">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>
                New API key, shown once: <code className="font-mono text-[12px] break-all">{sp.newKey}</code>
              </span>
              <CopyButton text={sp.newKey} size="sm" label="Copy key" />
            </div>
          </Notice>
        </div>
      )}

      <div className="grid xl:grid-cols-2 gap-4 items-start">
        <Panel title="Answer engines" meta="Configured on the server" pad={false}>
          <table className="data-table">
            <tbody>
              {REAL_PLATFORMS.map((p) => (
                <tr key={p.id}>
                  <td>
                    {p.label} {p.addon && <Tag>Add-on</Tag>}
                    <div className="text-[12px] text-ink-3">{p.method}</div>
                  </td>
                  <td className="whitespace-nowrap">{platformConfigured(p.id) ? <Status tone="green">Connected</Status> : <span className="text-[12px] text-ink-3 font-mono">{p.requires}</span>}</td>
                </tr>
              ))}
              <tr>
                <td>
                  Analysis model
                  <div className="text-[12px] text-ink-3">Labels stance, writes research, drafts and Ask replies. Separate from the engines measured.</div>
                </td>
                <td className="whitespace-nowrap">{provider ? <Status tone="green">{llmModelName()}</Status> : <span className="text-[12px] text-ink-3 font-mono">OPENAI_API_KEY</span>}</td>
              </tr>
            </tbody>
          </table>
          <p className="px-4 py-3 border-t border-line text-[12px] text-ink-3">Engines are used only through official APIs or a licensed data vendor. Google AI Overviews, AI Mode and Copilot have no first-party answer API.</p>
        </Panel>

        <Panel title="GitHub" meta={gh ? `${gh.owner}/${gh.repo}` : "Pull requests for pages and changes"} actions={gh && <Status tone={gh.status === "connected" ? "green" : gh.status === "error" ? "red" : "gray"}>{gh.status === "connected" ? "Connected" : gh.status === "error" ? "Check failed" : "Not checked"}</Status>}>
          <form action={A.saveGithubAction.bind(null, projectId)} className="grid gap-2">
            <div className="grid grid-cols-2 gap-2">
              <input name="repository" required defaultValue={gh ? `${gh.owner}/${gh.repo}` : ""} placeholder="owner/website" className={inputClass} aria-label="Repository" />
              <input name="baseBranch" defaultValue={gh?.baseBranch ?? "main"} placeholder="main" className={inputClass} aria-label="Base branch" />
              <input name="contentRoot" defaultValue={gh?.contentRoot ?? "content/blog"} placeholder="content/blog" className={inputClass} aria-label="Content folder" />
              <select name="format" defaultValue={gh?.format ?? "md"} className={selectClass} aria-label="Article format">
                <option value="md">Markdown (.md)</option>
                <option value="mdx">MDX (.mdx)</option>
              </select>
            </div>
            <input name="publicRoutePattern" defaultValue={gh?.publicRoutePattern ?? ""} placeholder="https://yourcompany.com/blog/{slug}" className={inputClass} aria-label="Public route" />
            <input name="token" type="password" placeholder={gh?.token ? "Token saved; leave empty to keep it" : "Fine-grained token with contents and pull request write"} className={inputClass} aria-label="GitHub token" />
            {gh?.statusMessage && <p className="text-[12px] text-neg">{gh.statusMessage}</p>}
            <div className="flex justify-between items-center gap-2">
              <span className="text-[12px] text-ink-3">Every change goes to a new branch and a pull request. Nothing is pushed to {gh?.baseBranch ?? "main"}.</span>
              <SubmitButton pendingText="Checking">{gh ? "Save and check" : "Connect"}</SubmitButton>
            </div>
          </form>
          {gh && (
            <form action={A.removeGithubAction.bind(null, projectId)} className="mt-2">
              <SubmitButton size="sm" variant="ghost" confirm="Disconnect this repository?">
                Disconnect
              </SubmitButton>
            </form>
          )}
        </Panel>

        <Panel title="Notifications" meta="Slack, or any https endpoint" pad={false}>
          {hooks.length > 0 && (
            <ul className="divide-y divide-line border-b border-line">
              {hooks.map((h) => (
                <li key={h.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[13px]">
                      {h.name} <Tag>{h.kind === "slack" ? "Slack" : "Signed webhook"}</Tag> {!h.enabled && <Tag>Off</Tag>}
                    </p>
                    <p className="text-[12px] text-ink-3 truncate">
                      {h.url.replace(/(hooks\.slack\.com\/services\/[^/]+\/)[^/]+\/.+/, "$1…")} · {h.lastDeliveredAt ? `last ${h.lastStatus} ${fmtAgo(h.lastDeliveredAt)}` : "no deliveries yet"}
                    </p>
                    {h.kind === "custom" && (
                      <p className="text-[12px] text-ink-3 mt-0.5">
                        Signing secret: <code className="font-mono">{h.signingSecret.slice(0, 12)}…</code> <CopyButton text={h.signingSecret} size="sm" variant="ghost" label="Copy" />
                      </p>
                    )}
                  </div>
                  <div className="flex gap-1">
                    <form action={A.webhookAction.bind(null, projectId, h.id, "test")}>
                      <SubmitButton size="sm" variant="ghost">Test</SubmitButton>
                    </form>
                    <form action={A.webhookAction.bind(null, projectId, h.id, "toggle")}>
                      <SubmitButton size="sm" variant="ghost">{h.enabled ? "Turn off" : "Turn on"}</SubmitButton>
                    </form>
                    <form action={A.webhookAction.bind(null, projectId, h.id, "delete")}>
                      <SubmitButton size="sm" variant="ghost" confirm={`Delete ${h.name}?`}>
                        Delete
                      </SubmitButton>
                    </form>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <form action={A.addWebhookAction.bind(null, projectId)} className="p-4 grid gap-2">
            <div className="grid grid-cols-[140px_1fr] gap-2">
              <select name="kind" className={selectClass} aria-label="Type">
                <option value="slack">Slack</option>
                <option value="custom">Webhook</option>
              </select>
              <input name="url" required placeholder="https://hooks.slack.com/services/…" className={inputClass} aria-label="URL" />
            </div>
            <input name="name" placeholder="Name (optional)" className={inputClass} />
            <fieldset className="flex flex-wrap gap-x-4 gap-y-1">
              <legend className="sr-only">Categories</legend>
              {CATS.map((c) => (
                <label key={c.id} className="text-[12px] text-ink-2 inline-flex items-center gap-1.5">
                  <input type="checkbox" name="categories" value={c.id} defaultChecked={c.id !== "status_update"} className="accent-[#23664c]" />
                  {c.label}
                </label>
              ))}
            </fieldset>
            <div className="flex justify-between items-center gap-2">
              <span className="text-[12px] text-ink-3">Webhooks are signed: x-citewise-signature is v1= HMAC-SHA256 of &quot;timestamp.body&quot;.</span>
              <SubmitButton>Add</SubmitButton>
            </div>
          </form>
        </Panel>

        <Panel title="API and agents" meta="REST API and MCP server">
          <div className="grid gap-4 text-[13px]">
            <div className="grid gap-1">
              <p className="text-[12px] text-ink-3">REST API base URL</p>
              <div className="flex items-center gap-2">
                <code className="font-mono text-[12px] bg-raised px-2 h-7 inline-flex items-center rounded-[6px] truncate">{apiUrl}</code>
                <CopyButton text={apiUrl} size="sm" variant="ghost" />
              </div>
            </div>
            <div className="grid gap-1">
              <p className="text-[12px] text-ink-3">Claude Code</p>
              <div className="flex items-center gap-2">
                <code className="font-mono text-[12px] bg-raised px-2 h-7 inline-flex items-center rounded-[6px] truncate">claude mcp add --transport http citewise {mcpUrl} --header &quot;Authorization: Bearer sk_…&quot;</code>
                <CopyButton text={`claude mcp add --transport http citewise ${mcpUrl} --header "Authorization: Bearer YOUR_KEY"`} size="sm" variant="ghost" />
              </div>
            </div>
            <div className="grid gap-1">
              <p className="text-[12px] text-ink-3">Cursor and other MCP clients (.cursor/mcp.json)</p>
              <pre className="font-mono text-[11px] leading-[16px] bg-raised p-2 rounded-[6px] overflow-x-auto">{JSON.stringify({ mcpServers: { citewise: { url: mcpUrl, headers: { Authorization: "Bearer YOUR_KEY" } } } }, null, 2)}</pre>
            </div>
            <div className="border-t border-line pt-3">
              <p className="font-medium">API keys</p>
              <ul className="mt-2 grid gap-1">
                {keys.map((k) => (
                  <li key={k.id} className="flex items-center justify-between gap-2 text-[12px]">
                    <span>
                      {k.name} <span className="font-mono text-ink-3">{k.prefix}…</span> <span className="text-ink-3">· used {fmtAgo(k.lastUsedAt)}</span>
                    </span>
                    <form action={A.revokeApiKeyAction.bind(null, projectId, k.id)}>
                      <SubmitButton size="sm" variant="ghost" confirm={`Revoke ${k.name}? Agents using it stop working.`}>
                        Revoke
                      </SubmitButton>
                    </form>
                  </li>
                ))}
              </ul>
              <form action={A.createApiKeyAction.bind(null, projectId)} className="mt-2 flex gap-2">
                <input name="name" placeholder="Key name, e.g. Claude Code" className={inputClass} />
                <SubmitButton>Create key</SubmitButton>
              </form>
              <p className="mt-1 text-[12px] text-ink-3">A key acts as you, in this workspace. It is shown once; only a hash is stored.</p>
            </div>
          </div>
        </Panel>
      </div>
    </>
  );
}
