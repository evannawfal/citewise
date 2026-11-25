import { NextResponse } from "next/server";
import { getDb } from "@/db";

// Used by the host's health check; touches the database so a broken
// connection shows up as unhealthy.
export async function GET() {
  try {
    await getDb();
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 503 });
  }
}
