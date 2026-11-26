import { NextResponse, type NextRequest } from "next/server";
import { OAuthError, register } from "@/lib/oauth";

// RFC 7591 dynamic client registration for MCP clients.
export async function POST(req: NextRequest) {
  try {
    return NextResponse.json(await register(await req.json()), { status: 201 });
  } catch (e) {
    const err = e instanceof OAuthError ? e : new OAuthError("invalid_client_metadata", "Send JSON with client_name and redirect_uris");
    return NextResponse.json({ error: err.error, error_description: err.message }, { status: 400 });
  }
}
