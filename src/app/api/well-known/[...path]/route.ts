import { NextResponse } from "next/server";
import { authorizationServerMetadata, protectedResourceMetadata } from "@/lib/oauth";

// /.well-known/* is rewritten here (next.config.ts).
export async function GET(_req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  if (path[0] === "oauth-protected-resource") return NextResponse.json(protectedResourceMetadata());
  if (path[0] === "oauth-authorization-server" || path[0] === "openid-configuration") return NextResponse.json(authorizationServerMetadata());
  return new NextResponse("Not found", { status: 404 });
}
