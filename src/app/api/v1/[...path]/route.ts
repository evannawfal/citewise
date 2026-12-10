import type { NextRequest } from "next/server";
import { authenticateApiKey } from "@/lib/auth";
import { OPS, matchOp, toApiError } from "@/lib/api/ops";
import { apiError, clientIp, idemFinish, idemGet, idemStart, json, rateLimit } from "@/lib/api/http";
import { randomHex } from "@/lib/ids";
import { requireActivePlan } from "@/lib/billing";
import { openApiSpec } from "@/lib/api/openapi";

async function handle(req: NextRequest, ctxp: { params: Promise<{ path: string[] }> }) {
  const requestId = req.headers.get("x-request-id") ?? `req_${randomHex(8)}`;
  const { path } = await ctxp.params;
  const sub = "/" + path.join("/");

  if (req.method === "GET" && (sub === "/" || sub === "")) {
    return json({ routes: OPS.map((o) => ({ method: o.method, path: `/v1${o.path}`, description: o.description })), openapi: "/api/v1/openapi.json" }, 200, {}, requestId);
  }
  if (req.method === "GET" && sub === "/openapi.json") return json(openApiSpec(), 200, { "access-control-allow-origin": "*" }, requestId);

  const matched = matchOp(req.method, sub);
  if (!matched) {
    const allowed = OPS.filter((o) => matchOp(o.method, sub)?.op === o).map((o) => o.method);
    if (allowed.length) return apiError(405, "method_not_allowed", `Use ${allowed.join(", ")} on this path`, requestId, undefined, { allow: allowed.join(", ") });
    return apiError(404, "not_found", "No such route", requestId);
  }
  const { op, params } = matched;

  const auth = op.public ? { workspaceId: "", userId: "", keyId: `ip:${clientIp(req.headers)}`, role: "member" } : await authenticateApiKey(req.headers.get("authorization"));
  if (!auth) return apiError(401, "unauthorized", "Missing or invalid API key. Send Authorization: Bearer sk_...", requestId);
  if (op.sessionOnly) return apiError(403, "forbidden_for_api_key", "This needs a signed-in person. Do it in Settings, Developer.", requestId);

  const write = req.method !== "GET" && req.method !== "HEAD";
  const rl = await rateLimit(auth.keyId, op.public ? "public" : write);
  const rlHeaders = { "x-ratelimit-limit": String(rl.limit), "x-ratelimit-remaining": String(rl.remaining), "x-ratelimit-reset": String(rl.reset) };
  if (!rl.ok) return apiError(429, "rate_limited", "Too many requests", requestId, undefined, { ...rlHeaders, "retry-after": String(rl.retryAfter) });

  let body: Record<string, unknown> = {};
  if (write && req.method !== "DELETE") {
    const type = req.headers.get("content-type") ?? "";
    const text = await req.text();
    if (text) {
      if (!type.includes("application/json")) return apiError(415, "unsupported_media_type", "Send JSON", requestId);
      try {
        body = JSON.parse(text);
      } catch {
        return apiError(400, "malformed_json", "Body is not valid JSON", requestId);
      }
    }
  }
  const query = Object.fromEntries(req.nextUrl.searchParams.entries());
  const parsed = op.input.safeParse({ ...query, ...body, ...params });
  if (!parsed.success) return apiError(400, "invalid_request", "Invalid fields", requestId, parsed.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })), rlHeaders);

  const idemKey = write ? req.headers.get("idempotency-key") : null;
  const fingerprint = `${req.method} ${sub} ${JSON.stringify(body)}`;
  if (idemKey) {
    const scoped = `${auth.keyId}:${idemKey}`;
    const prev = (await idemStart(scoped, fingerprint)) ? null : await idemGet(scoped);
    if (prev) {
      if (prev.fingerprint !== fingerprint) return apiError(422, "idempotency_key_reused", "This Idempotency-Key was used for a different request", requestId);
      if (prev.inFlight) return apiError(409, "conflict", "The first request with this Idempotency-Key is still running", requestId);
      return json(prev.body, prev.status, { ...rlHeaders, "idempotent-replayed": "true" }, requestId);
    }
  }

  try {
    if (write && !op.public) await requireActivePlan(auth.workspaceId);
    const result = await op.run({ auth, projectHeader: req.headers.get("x-citewise-project") }, parsed.data);
    const status = req.method === "POST" && (/executions|research-requests|visibility-runs|plan-batches|plan-requests|suggestions/.test(sub) || sub.endsWith("runs")) ? 202 : 200;
    if (idemKey) await idemFinish(`${auth.keyId}:${idemKey}`, status, result);
    return json(result, status, rlHeaders, requestId);
  } catch (e) {
    const err = toApiError(e);
    if (idemKey) await idemFinish(`${auth.keyId}:${idemKey}`, err.status, null).catch(() => undefined);
    const extra = err.status === 402 ? { ...rlHeaders } : rlHeaders;
    return apiError(err.status, err.code, err.message, requestId, err.details, extra);
  }
}

export { handle as GET, handle as POST, handle as PATCH, handle as PUT, handle as DELETE };
