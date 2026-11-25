import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateApiKey } from "@/lib/auth";
import { OPS, toApiError } from "@/lib/api/ops";
import { rateLimit } from "@/lib/api/http";

// A Model Context Protocol server over streamable HTTP (JSON responses).
// Every REST operation is also an MCP tool, from the same definitions.

const PROTOCOL = "2025-06-18";

type RpcReq = { jsonrpc: "2.0"; id?: string | number | null; method: string; params?: Record<string, unknown> };

const rpc = (id: RpcReq["id"], result: unknown) => ({ jsonrpc: "2.0", id: id ?? null, result });
const rpcErr = (id: RpcReq["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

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
        tools: OPS.map((op) => ({
          name: op.name,
          description: op.description,
          inputSchema: toolSchema(op.input),
          annotations: { readOnlyHint: !op.write, destructiveHint: op.method === "DELETE" },
        })),
      });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      const op = OPS.find((o) => o.name === name);
      if (!op) return rpcErr(msg.id, -32602, `Unknown tool ${name}`);
      const rl = rateLimit(auth.keyId, !!op.write);
      if (!rl.ok) return rpc(msg.id, { isError: true, content: [{ type: "text", text: `Rate limited; retry in ${rl.retryAfter}s` }] });
      const parsed = op.input.safeParse(msg.params?.arguments ?? {});
      if (!parsed.success) return rpc(msg.id, { isError: true, content: [{ type: "text", text: `Invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` }] });
      try {
        const result = await op.run({ auth, projectHeader }, parsed.data);
        return rpc(msg.id, { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: typeof result === "object" && result && !Array.isArray(result) ? result : { result } });
      } catch (e) {
        const err = toApiError(e);
        return rpc(msg.id, { isError: true, content: [{ type: "text", text: `${err.code}: ${err.message}` }] });
      }
    }
    default:
      if (msg.method.startsWith("notifications/")) return null;
      return rpcErr(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

export async function POST(req: NextRequest) {
  const auth = await authenticateApiKey(req.headers.get("authorization"));
  if (!auth) return NextResponse.json(rpcErr(null, -32001, "Missing or invalid API key. Send Authorization: Bearer sk_..."), { status: 401, headers: { "www-authenticate": 'Bearer realm="citewise"' } });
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

export async function GET() {
  // No server-initiated stream; clients use POST only.
  return new NextResponse("Method not allowed", { status: 405, headers: { allow: "POST" } });
}
