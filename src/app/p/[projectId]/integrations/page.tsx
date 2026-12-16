import { and, eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { REAL_PLATFORMS, platformConfigured, platformInfo } from "@/lib/platforms";
import { resolveEngineModel } from "@/lib/engine-models";
import { llmModelName, llmProvider } from "@/lib/llm";
import { PageHeader, Panel, Status, Tag, fmtAgo, inputClass, selectClass } from "@/components/ui";
import { CopyButton, SubmitButton } from "@/components/client";
import { Flash } from "@/components/flash";
import * as A from "../actions";
import { destinationAdd, destinationPolicy, destinationRemove } from "../actions-content";
import Link from "next/link";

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
  const { project, session } = await requireProject(projectId);
  const db = await getDb();
  const [[gh], hooks, dests] = await Promise.all([
    db.select().from(s.destinations).where(and(eq(s.destinations.projectId, projectId), eq(s.destinations.platform, "github"))),
    db.select().from(s.webhooks).where(eq(s.webhooks.workspaceId, session.workspaceId)).orderBy(s.webhooks.createdAt),
    db.select().from(s.destinations).where(eq(s.destinations.projectId, projectId)).orderBy(s.destinations.createdAt),
  ]);
  const provider = llmProvider();

  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Integrations" sub="Where answers come from, where work is delivered, and how your own agents and tools reach Vayl." />

      <div className="grid xl:grid-cols-2 gap-4 items-start">
        <Panel title="Answer engines" meta="Connected on the server" pad={false}>
          <table className="data-table">
            <tbody>
              {REAL_PLATFORMS.map((p) => (
                <tr key={p.id}>
                  <td>
                    {p.label} {p.addon && <Tag>Add-on</Tag>}
                    <div className="text-[12px] text-ink-3">{platformInfo(p.id, resolveEngineModel(p.id, project.engineModels)).method}</div>
                  </td>
                  <td>{platformConfigured(p.id) ? <Status tone="green">Connected</Status> : <span className="text-[12px] text-ink-3 font-mono break-all">{p.requires}</span>}</td>
                </tr>
              ))}
              <tr>
                <td>
                  Analysis model
                  <div className="text-[12px] text-ink-3">Labels stance, writes research, drafts and Ask replies. Separate from the engines measured.</div>
                </td>
                <td>{provider ? <Status tone="green">{llmModelName()}</Status> : <span className="text-[12px] text-ink-3 font-mono">OPENAI_API_KEY</span>}</td>
              </tr>
            </tbody>
          </table>
          <p className="px-4 py-3 border-t border-line text-[12px] text-ink-3">
            Choose which engines and models this project scans in{" "}
            <Link href={`/p/${projectId}/settings`} className="underline underline-offset-2">
              Settings
            </Link>
            . Engines are used only through official APIs or a licensed data vendor. Google AI Overviews, AI Mode and Copilot have no first-party answer API.
          </p>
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

        <Panel title="Workspace notifications" meta="A shared Slack channel, or any https endpoint" pad={false}>
          {hooks.length > 0 && (
            <ul className="divide-y divide-line border-b border-line">
              {hooks.map((h) => (
                <li key={h.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[13px]">
                      {h.name} <Tag>{h.kind === "slack" ? "Slack channel" : "Signed webhook"}</Tag> {!h.enabled && <Tag>Off</Tag>}
                    </p>
                    <p className="text-[12px] text-ink-3 truncate">
                      {h.url.replace(/(hooks\.slack\.com\/services\/[^/]+\/)[^/]+\/.+/, "$1...")}, {h.lastDeliveredAt ? `last ${h.lastStatus} ${fmtAgo(h.lastDeliveredAt)}` : "no deliveries yet"}
                    </p>
                    {h.kind === "custom" && (
                      <p className="text-[12px] text-ink-3 mt-0.5">
                        Signing secret: <code className="font-mono">{h.signingSecret.slice(0, 12)}...</code> <CopyButton text={h.signingSecret} size="sm" variant="ghost" label="Copy" />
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
                <option value="slack">Slack channel</option>
                <option value="custom">Webhook</option>
              </select>
              <input name="url" required placeholder="https://hooks.slack.com/services/..." className={inputClass} aria-label="URL" />
            </div>
            <input name="name" placeholder="Name (optional)" className={inputClass} />
            <fieldset className="flex flex-wrap gap-x-4 gap-y-1">
              <legend className="sr-only">Categories</legend>
              {CATS.map((c) => (
                <label key={c.id} className="text-[12px] text-ink-2 inline-flex items-center gap-1.5">
                  <input type="checkbox" name="categories" value={c.id} defaultChecked={c.id !== "status_update"} className="accent-mark" />
                  {c.label}
                </label>
              ))}
            </fieldset>
            <div className="flex justify-between items-center gap-2">
              <span className="text-[12px] text-ink-3">Webhooks are signed: x-vayl-signature is v1= HMAC-SHA256 of {`"timestamp.body"`}.</span>
              <SubmitButton>Add</SubmitButton>
            </div>
          </form>
        </Panel>

        <Panel title="Publishing" meta="Where finished pages go" pad={false}>
          <ul className="divide-y divide-line">
            {dests.map((d) => (
              <li key={d.id} className="px-4 py-3 grid gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-medium">{d.displayName ?? (d.platform === "github" && d.owner ? `${d.owner}/${d.repo}` : d.platform)}</span>
                  <Status tone={d.status === "connected" ? "green" : d.status === "error" ? "red" : "gray"}>{d.status === "connected" ? "Connected" : d.status === "error" ? "Problem" : "Not checked"}</Status>
                </div>
                {d.statusMessage && <p className="text-[12px] text-neg">{d.statusMessage}</p>}
                <form action={destinationPolicy.bind(null, projectId, d.id)} className="flex flex-wrap items-center gap-3 text-[13px]">
                  <label className="inline-flex items-center gap-1.5">
                    <input type="checkbox" name="autoPublish" defaultChecked={d.autoPublish} className="accent-mark" /> Publish automatically
                  </label>
                  <select name="cadence" defaultValue={d.publishCadence ?? "weekly"} className={selectClass + " h-7 w-[110px] text-[12px]"} aria-label="Cadence">
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                  </select>
                  <SubmitButton size="sm" variant="ghost">
                    Save
                  </SubmitButton>
                  {d.platform !== "github" && (
                    <SubmitButton size="sm" variant="ghost" formAction={destinationRemove.bind(null, projectId, d.id)} confirm="Remove this destination?">
                      Remove
                    </SubmitButton>
                  )}
                </form>
              </li>
            ))}
            {!dests.length && <li className="px-4 py-4 text-[13px] text-ink-2">Connect GitHub above or Webflow below. Markdown download works without setup.</li>}
          </ul>
          <p className="px-4 py-2 border-t border-line text-[12px] text-ink-3">Automatic publishing ships the oldest reviewed draft with no blocking findings on that cadence. On GitHub it still opens a pull request; nothing merges on its own. Turning it on for one destination turns it off for the others.</p>
          <form action={destinationAdd.bind(null, projectId)} className="p-4 border-t border-line grid gap-2">
            <p className="text-[13px] font-medium">Add Webflow</p>
            <input name="token" type="password" required placeholder="Site API token with CMS write access" className={inputClass} aria-label="Webflow token" />
            <input name="collectionId" required placeholder="Blog collection ID" className={inputClass} aria-label="Collection ID" />
            <input name="publicRoutePattern" placeholder="https://yourcompany.com/blog/{slug}" className={inputClass} aria-label="Public route" />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-ink-3">Items are created as drafts; publish them in Webflow.</span>
              <SubmitButton pendingText="Checking">Connect Webflow</SubmitButton>
            </div>
          </form>
        </Panel>

        <Panel title="API, MCP and agents">
          <p className="text-[13px] text-ink-2">
            Keys, connected agents, setup for Claude, ChatGPT, Claude Code and Cursor, and the playground are under{" "}
            <Link href={`/p/${projectId}/developer`} className="underline underline-offset-2">
              Developer
            </Link>
            . Chat from Slack, Discord, Telegram or WhatsApp is set up under{" "}
            <Link href={`/p/${projectId}/notifications`} className="underline underline-offset-2">
              Notifications
            </Link>
            .
          </p>
        </Panel>
      </div>
    </>
  );
}
