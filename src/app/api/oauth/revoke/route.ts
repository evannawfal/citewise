import { NextResponse, type NextRequest } from "next/server";
import { revoke } from "@/lib/oauth";

// RFC 7009: always 200, whether or not the token existed.
export async function POST(req: NextRequest) {
  const form = new URLSearchParams(await req.text());
  await revoke(form.get("token") ?? "");
  return new NextResponse(null, { status: 200 });
}
