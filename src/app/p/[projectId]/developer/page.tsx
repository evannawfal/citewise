import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { OPS } from "@/lib/api/ops";
import { appUrl } from "@/lib/notify";
import { Notice, PageHeader, Panel, Pre, Tag, fmtAgo, inputClass } from "@/components/ui";
import { CopyButton, SubmitButton } from "@/components/client";
import { Playground } from "@/components/playground";
import { Flash } from "@/components/flash";
import { createKey, revokeKey } from "../actions-workspace";

export const metadata = { title: "Developer" };

// A starting input for each operation, from its schema's defaults
function example(input: z.ZodObject<z.ZodRawShape>): Record<string, unknown> {
  const js = z.toJSONSchema(input, { io: "input", unrepresentable: "any" }) as { properties?: Record<string, { default?: unknown }>; required?: string[] };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(js.properties ?? {})) {
    if (v.default !== undefined) out[k] = v.default;
    else if (js.required?.includes(k)) out[k] = "";
  }
  return out;
}

export default async function Developer({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  const { session, project } = await requireProject(projectId);
  const db = await getDb();
  const keys = await db.select().from(s.apiKeys).where(and(eq(s.apiKeys.workspaceId, session.workspaceId), isNull(s.apiKeys.revokedAt))).orderBy(desc(s.apiKeys.createdAt));
  const mcp = appUrl("/api/mcp");
  const api = appUrl("/api/v1");
  const guide = `Citewise tracks how AI assistants (ChatGPT, Gemini, Google AI Overviews and others) answer buyer questions about ${project.name} (${project.domain}), and turns the gaps into ranked work.
- MCP server: ${mcp}. REST: ${api}. OpenAPI: ${appUrl("/api/v1/openapi.json")}.
- Start with get_analytics_overview, then list_actions for the plan. Every rate has num and den; failed calls are excluded, not absences.
- To do a plan item: get_action (it includes agentPrompt), do the work, then complete_action with the URL. Citewise checks it.
- To write a page yourself: claim_opportunity, get_opportunity_brief, write it, create_content. Nothing is published without a person.
- Tools that spend credits say so in their description. Ask before spending more than 50.`;
  const playgroundOps = OPS.filter((o) => !o.public && !o.sessionOnly).map((o) => ({ name: o.name, method: o.method, path: o.path, description: o.description, write: !!o.write, cost: o.cost, example: example(o.input) }));
  const named = (k: (typeof keys)[number]) => (k.kind === "oauth" ? "Connector" : k.kind === "agent_connect" ? "Agent connect" : "Key");

  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Developer" sub={`Run Citewise from your own agent: Claude, ChatGPT, Claude Code, Cursor or any MCP client. ${OPS.length} operations, the same over REST and MCP.`} />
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
        <Panel title="Connect an agent">
          <div className="grid gap-4 text-[13px]">
            <div className="grid gap-1">
              <p className="font-medium">Claude and ChatGPT</p>
              <p className="text-ink-2">Add a custom connector with this URL and sign in. No key needed; the connection appears below and can be revoked.</p>
              <div className="flex items-center gap-2 min-w-0">
                <code className="font-mono text-[12px] bg-raised px-2 h-7 inline-flex items-center rounded-[4px] min-w-0 truncate">{mcp}</code>
                <CopyButton text={mcp} size="sm" variant="ghost" />
              </div>
            </div>
            <div className="grid gap-1">
              <p className="font-medium">Claude Code</p>
              <Pre>{`claude mcp add --transport http citewise ${mcp}`}</Pre>
              <p className="text-[12px] text-ink-3">Signs in through the browser. Or add --header &quot;Authorization: Bearer sk_...&quot; with a key.</p>
            </div>
            <div className="grid gap-1">
              <p className="font-medium">Cursor and other MCP clients</p>
              <Pre>{JSON.stringify({ mcpServers: { citewise: { url: mcp, headers: { Authorization: "Bearer YOUR_KEY", "X-Citewise-Project": projectId } } } }, null, 2)}</Pre>
            </div>
            <div className="grid gap-1">
              <p className="font-medium">An agent without an account</p>
              <p className="text-ink-2">
                It calls <code className="font-mono text-[12px]">POST /v1/agent-connect</code> with a proposed setup, shows you a link and code, and receives a key once you approve.
              </p>
            </div>
          </div>
        </Panel>

        <Panel title="Keys and connections" pad={false}>
          <ul className="divide-y divide-line">
            {keys.map((k) => (
              <li key={k.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-[13px]">
                <span className="min-w-0">
                  {k.name} <Tag>{named(k)}</Tag>
                  <span className="block text-[12px] text-ink-3">
                    <span className="font-mono">{k.prefix}</span>, used {fmtAgo(k.lastUsedAt)}
                  </span>
                </span>
                <form action={revokeKey.bind(null, projectId, k.id)}>
                  <SubmitButton size="sm" variant="ghost" confirm={`Revoke ${k.name}? Anything using it stops working.`}>
                    Revoke
                  </SubmitButton>
                </form>
              </li>
            ))}
            {!keys.length && <li className="px-4 py-4 text-[13px] text-ink-2">No keys or connections yet.</li>}
          </ul>
          <form action={createKey.bind(null, projectId)} className="p-4 border-t border-line flex gap-2">
            <input name="name" placeholder="Key name, for example Claude Code" className={inputClass} />
            <SubmitButton>Create key</SubmitButton>
          </form>
          <p className="px-4 pb-4 text-[12px] text-ink-3">A key acts as you in this workspace and is shown once. Only its hash is stored.</p>
        </Panel>

        <Panel title="Operating guide" meta="Paste into AGENTS.md, CLAUDE.md or a system prompt" className="xl:col-span-2" actions={<CopyButton text={guide} size="sm" label="Copy guide" />}>
          <Pre>{guide}</Pre>
          <p className="mt-2 text-[12px] text-ink-3">
            REST base URL {api}. Send <code className="font-mono">X-Citewise-Project</code> to pick a project, <code className="font-mono">Idempotency-Key</code> on writes you may retry. Errors have a stable code and a requestId; 402 means credits or the plan, 429 means slow down.
          </p>
        </Panel>

        <Panel title="Playground" meta="Runs as you, on this project" className="xl:col-span-2">
          <Playground ops={playgroundOps} projectId={projectId} apiBase={api} />
        </Panel>
      </div>
    </>
  );
}
