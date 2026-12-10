import { NextResponse } from "next/server";
import { getDb } from "@/db";

// Used by the host's health check; touches the database so a broken
// connection shows up as unhealthy.
export async function GET() {
  try {
    await getDb();
    return NextResponse.json({ ok: true });
  } catch (e) {
    // The reason goes to the server log only: database errors can name the
    // host, user or database, and this route is public.
    console.error("[health] database check failed:", (e as Error).message);
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
