import { z } from "zod";
import { OPS } from "./ops";
import { appUrl } from "@/lib/notify";

// OpenAPI 3.1 generated from the same operation list the API and MCP use.
export function openApiSpec() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of OPS) {
    const params = [...op.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    const shape = op.input.shape as Record<string, z.ZodType>;
    const rest = Object.fromEntries(Object.entries(shape).filter(([k]) => !params.includes(k)));
    const restSchema = z.toJSONSchema(z.object(rest), { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
    delete restSchema.$schema;
    const inQuery = op.method === "GET" || op.method === "DELETE";
    const item: Record<string, unknown> = {
      operationId: op.name,
      summary: op.description.split(". ")[0],
      description: op.cost ? `Costs ${op.cost}. ${op.description}` : op.description,
      security: op.public ? [] : [{ bearer: [] }],
      parameters: [
        ...params.map((name) => ({ name, in: "path", required: true, schema: { type: "string" } })),
        ...(inQuery ? Object.keys(rest).map((name) => ({ name, in: "query", required: false, schema: (restSchema.properties as Record<string, unknown>)?.[name] ?? {} })) : []),
        { name: "X-Citewise-Project", in: "header", required: false, schema: { type: "string" } },
        ...(op.write ? [{ name: "Idempotency-Key", in: "header", required: false, schema: { type: "string" } }] : []),
      ],
      ...(!inQuery && Object.keys(rest).length ? { requestBody: { content: { "application/json": { schema: restSchema } } } } : {}),
      responses: { "200": { description: "OK" }, "400": { description: "invalid_request" }, "401": { description: "unauthorized" }, "402": { description: "insufficient_credits or plan_inactive" }, "404": { description: "not_found" }, "409": { description: "conflict" }, "429": { description: "rate_limited" } },
    };
    (paths[`/v1${op.path}`] ??= {})[op.method.toLowerCase()] = item;
  }
  return {
    openapi: "3.1.0",
    info: { title: "Citewise API", version: "1.0.0", description: "AI search visibility: tracking, research, the plan, content, outreach, social and workflows. Every operation is also an MCP tool at /api/mcp." },
    servers: [{ url: appUrl("/api") }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer", description: "sk_ followed by 64 hex characters, or an OAuth access token" } } },
    paths,
  };
}
