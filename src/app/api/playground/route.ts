import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { OPS, toApiError } from "@/lib/api/ops";
import { requireActivePlan } from "@/lib/billing";

// The in-app API playground: runs one operation as the signed-in person,
// so trying the API needs no key.
export async function POST(req: NextRequest) {
  const sess = await getSession();
  if (!sess) return NextResponse.json({ error: "Sign in" }, { status: 401 });
  const { name, input, projectId } = (await req.json()) as { name: string; input: Record<string, unknown>; projectId?: string };
  const op = OPS.find((o) => o.name === name);
  if (!op) return NextResponse.json({ error: "Unknown operation", code: "not_found" }, { status: 404 });
  const parsed = op.input.safeParse(input ?? {});
  if (!parsed.success) return NextResponse.json({ error: "Invalid fields", code: "invalid_request", details: parsed.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })) }, { status: 400 });
  const started = Date.now();
  try {
    if (op.write) await requireActivePlan(sess.workspaceId);
    const result = await op.run({ auth: { workspaceId: sess.workspaceId, userId: sess.userId, role: sess.role }, projectHeader: projectId ?? null }, parsed.data);
    return NextResponse.json({ status: 200, ms: Date.now() - started, body: result });
  } catch (e) {
    const err = toApiError(e);
    return NextResponse.json({ status: err.status, ms: Date.now() - started, body: { error: err.message, code: err.code, details: err.details } });
  }
}
