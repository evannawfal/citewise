import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateApiKey } from "@/lib/auth";
import { OPS, toApiError } from "@/lib/api/ops";
import { rateLimit } from "@/lib/api/http";
import { requireActivePlan } from "@/lib/billing";
import { appUrl } from "@/lib/notify";

// A Model Context Protocol server over streamable HTTP (JSON responses).
// Every REST operation is also an MCP tool, from the same definitions.

const PROTOCOL = "2025-06-18";

type RpcReq = { jsonrpc: "2.0"; id?: string | number | null; method: string; params?: Record<string, unknown> };

const rpc = (id: RpcReq["id"], result: unknown) => ({ jsonrpc: "2.0", id: id ?? null, result });
const rpcErr = (id: RpcReq["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

function withProject(js: Record<string, unknown>) {
  const props = (js.properties as Record<string, unknown>) ?? {};
  if ("projectId" in props) return js;
  return { ...js, properties: { ...props, projectId: { type: "string", description: "Project to act on. Defaults to the connection's project, then the newest." } } };
}

function toolSchema(schema: z.ZodObject<z.ZodRawShape>) {
  const js = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  delete js.$schema;
  return js;
}

async function handleOne(msg: RpcReq, auth: NonNullable<Awaited<ReturnType<typeof authenticateApiKey>>>, projectHeader: string | null) {
  switch (msg.method) {
    case "initialize":
      return rpc(msg.id, {
        protocolVersion: PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "citewise", version: "1.0.0" },
        instructions:
          "Citewise tracks how AI assistants answer buyer questions about a brand. Read get_analytics_overview first, then list_actions for the ranked plan. Every number has a numerator and denominator; failed calls are excluded, not counted as absences. Use get_action for agentPrompt instructions, then complete_action when the work is done.",
      });
    case "ping":
      return rpc(msg.id, {});
    case "tools/list":
      return rpc(msg.id, {
        tools: OPS.filter((op) => !op.sessionOnly && !op.public).map((op) => ({
          name: op.name,
          description: op.cost ? `Costs ${op.cost}. ${op.description}` : op.description,
          inputSchema: withProject(toolSchema(op.input)),
          annotations: {
            readOnlyHint: !op.write,
            // Spends credits, publishes, sends or deletes
            destructiveHint: !!op.write && (!!op.cost || op.method === "DELETE" || /publish|send|approve/.test(op.name)),
            idempotentHint: !op.write || op.method === "PUT" || op.method === "PATCH" || ["add_prompt", "pause_prompt", "start_action", "dismiss_action", "dismiss_opportunity"].includes(op.name),
            openWorldHint: false,
          },
        })),
      });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      const op = OPS.find((o) => o.name === name && !o.sessionOnly && !o.public);
      if (!op) return rpcErr(msg.id, -32602, `Unknown tool ${name}`);
      const args = { ...((msg.params?.arguments as Record<string, unknown>) ?? {}) };
      // A projectId argument wins over the connection's X-Citewise-Project
      const callProject = typeof args.projectId === "string" && !("projectId" in op.input.shape) ? (args.projectId as string) : projectHeader;
      if (!("projectId" in op.input.shape)) delete args.projectId;
      const rl = await rateLimit(auth.keyId, !!op.write);
      if (!rl.ok) return rpc(msg.id, { isError: true, content: [{ type: "text", text: `Rate limited; retry in ${rl.retryAfter}s` }] });
      const parsed = op.input.safeParse(args);
      if (!parsed.success) return rpc(msg.id, { isError: true, content: [{ type: "text", text: `Invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` }] });
      try {
        if (op.write) await requireActivePlan(auth.workspaceId);
        const result = await op.run({ auth, projectHeader: callProject }, parsed.data);
        return rpc(msg.id, { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: typeof result === "object" && result && !Array.isArray(result) ? result : { result } });
      } catch (e) {
        const err = toApiError(e);
        return rpc(msg.id, { isError: true, content: [{ type: "text", text: JSON.stringify({ error: err.message, code: err.code, details: err.details }) }] });
      }
    }
    default:
      if (msg.method.startsWith("notifications/")) return null;
      return rpcErr(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateApiKey(req.headers.get("authorization"));
  if (!auth)
    return NextResponse.json(rpcErr(null, -32001, "Sign in (OAuth) or send Authorization: Bearer sk_..."), {
      status: 401,
      headers: { "www-authenticate": `Bearer realm="citewise", resource_metadata="${appUrl("/.well-known/oauth-protected-resource")}"` },
    });
  let body: RpcReq | RpcReq[];
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(rpcErr(null, -32700, "Parse error"), { status: 400 });
  }
  const project = req.headers.get("x-citewise-project");
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handleOne(m, auth, project)))).filter(Boolean);
    return out.length ? NextResponse.json(out) : new NextResponse(null, { status: 202 });
  }
  const out = await handleOne(body, auth, project);
  if (!out) return new NextResponse(null, { status: 202 });
  return NextResponse.json(out, { headers: { "mcp-protocol-version": PROTOCOL } });
}

// Stateless: no server-initiated stream and no sessions to delete.
export async function GET() {
  return new NextResponse("Method not allowed", { status: 405, headers: { allow: "POST" } });
}

export async function DELETE() {
  return new NextResponse("Method not allowed", { status: 405, headers: { allow: "POST" } });
}
