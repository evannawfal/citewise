import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { ChatAttachment } from "@/db/schema";
import { id } from "@/lib/ids";
import { CREDIT_COSTS } from "@/lib/plans";
import type { FunctionSpec } from "./model";

// The agent's tools: every API operation (the same definitions the REST API
// and MCP server use), plus a few that only make sense in a chat: drawing a
// chart, writing a file, reading a web page.

export type ToolCtx = { workspaceId: string; userId: string; role: string; projectId: string | null; threadId: string };
export type ToolOutput = { text: string; attachments?: ChatAttachment[] };
export type ChatTool = FunctionSpec & { cost: number; readOnly: boolean; run: (ctx: ToolCtx, input: Record<string, unknown>) => Promise<ToolOutput> };

// Not offered in chat: key management, billing, agent onboarding, webhook
// and destination setup belong in settings, where a person sees what they
// do; the claim-and-submit protocol is for outside agents writing pages.
// Keeping the list near 100 also keeps every step's prompt smaller.
const HIDDEN = new Set([
  "create_api_key", "list_api_keys", "revoke_api_key", "start_agent_connect", "get_agent_connect", "complete_action_with_token",
  "get_billing", "get_pricing", "create_webhook", "delete_webhook", "update_webhook", "list_webhooks",
  "claim_opportunity", "release_opportunity_claim", "report_opportunity_agent_failure", "get_opportunity_brief", "create_content",
  "list_content_publications", "list_content_deliveries", "get_content_revision", "add_content_revision",
  "list_notification_rules", "update_notification_rule", "remove_destination", "configure_destination_github", "configure_destination_webflow",
  "unpin_competitors", "cancel_prompt_suggestion", "edit_prompts_bulk",
]);
const LOOKUPS = new Set(["find_person", "search_leads", "search_social", "search_creators"]);

function schemaOf(z_: z.ZodObject<z.ZodRawShape>) {
  const js = z.toJSONSchema(z_, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  delete js.$schema;
  return js;
}

const ChartIn = z.object({
  title: z.string(),
  chartType: z.enum(["bar", "line"]),
  xKey: z.string().describe("Field holding the x-axis label of each row"),
  series: z.array(z.string()).min(1).max(6).describe("Numeric fields to plot"),
  data: z.array(z.record(z.string(), z.union([z.string(), z.number()]))).min(1).max(200),
});
const FileIn = z.object({
  name: z.string().describe("File name with extension: .csv, .md, .json, .html or .txt"),
  content: z.string().max(400_000),
});
const PageIn = z.object({ url: z.string().url() });

const MIME: Record<string, string> = { csv: "text/csv", md: "text/markdown", json: "application/json", html: "text/html", txt: "text/plain" };

const EXTRA: ChatTool[] = [
  {
    name: "make_chart",
    description: "Show a bar or line chart in the chat. Use it when a comparison or trend is easier to read as a picture than as a table. Pass the real numbers you got from other tools; never invent data.",
    parameters: schemaOf(ChartIn),
    cost: 0,
    readOnly: true,
    run: async (_ctx, input) => {
      const c = ChartIn.parse(input);
      return { text: `Chart "${c.title}" shown with ${c.data.length} rows.`, attachments: [{ kind: "chart", title: c.title, chartType: c.chartType, xKey: c.xKey, series: c.series, data: c.data }] };
    },
  },
  {
    name: "create_file",
    description: "Save a file the person can download from the chat: a CSV spreadsheet, a Markdown or HTML document, or JSON. Use it for exports, reports and lists longer than a screen.",
    parameters: schemaOf(FileIn),
    cost: 0,
    readOnly: true,
    run: async (ctx, input) => {
      const f = FileIn.parse(input);
      const ext = f.name.split(".").pop()?.toLowerCase() ?? "txt";
      const mime = MIME[ext] ?? "text/plain";
      const db = await getDb();
      const fid = id("fil");
      await db.insert(s.chatFiles).values({ id: fid, workspaceId: ctx.workspaceId, threadId: ctx.threadId, name: f.name, mime, content: f.content });
      return { text: `Saved ${f.name} (${f.content.length.toLocaleString()} characters).`, attachments: [{ kind: "file", fileId: fid, name: f.name, mime }] };
    },
  },
  {
    name: "read_web_page",
    description: "Open a public web page and read its title, headings and text. Follows robots.txt; some sites block it.",
    parameters: schemaOf(PageIn),
    cost: CREDIT_COSTS.ask_tool,
    readOnly: true,
    run: async (_ctx, input) => {
      const { url } = PageIn.parse(input);
      const { fetchPage } = await import("@/lib/research/fetchpage");
      const p = await fetchPage(url);
      if ("blocked" in p) return { text: `Could not read ${url}: ${p.reason}` };
      return { text: `Title: ${p.title}\nHeadings: ${p.headings.slice(0, 30).join(" | ")}\nSchema types: ${p.schemaTypes.join(", ") || "none"}\n\n${p.text.slice(0, 8000)}` };
    },
  },
];

export async function chatTools(): Promise<ChatTool[]> {
  const { OPS } = await import("@/lib/api/ops");
  const fromOps: ChatTool[] = OPS.filter((o) => !HIDDEN.has(o.name) && !o.public).map((op) => ({
    name: op.name,
    description: `${op.description}${op.write ? "" : " (read only)"}`,
    parameters: schemaOf(op.input),
    cost: LOOKUPS.has(op.name) ? CREDIT_COSTS.search_lookup : CREDIT_COSTS.ask_tool,
    readOnly: !op.write,
    run: async (ctx, input) => {
      const parsed = op.input.parse(input);
      const result = await op.run({ auth: { workspaceId: ctx.workspaceId, userId: ctx.userId, role: ctx.role }, projectHeader: ctx.projectId }, parsed);
      return { text: JSON.stringify(result, null, 1) };
    },
  }));
  return [...fromOps, ...EXTRA];
}

export async function projectName(projectId: string | null) {
  if (!projectId) return null;
  const db = await getDb();
  const [p] = await db.select().from(s.projects).where(eq(s.projects.id, projectId));
  return p ?? null;
}
