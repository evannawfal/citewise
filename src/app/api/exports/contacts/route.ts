import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { exportCsv } from "@/lib/outreach/contacts";

export async function GET() {
  const sess = await getSession();
  if (!sess) return new NextResponse("Sign in", { status: 401 });
  return new NextResponse(await exportCsv(sess.workspaceId), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="contacts-${new Date().toISOString().slice(0, 10)}.csv"` } });
}
