import { NextResponse, type NextRequest } from "next/server";
import { GATE_COOKIE, gateEnabled, gateExempt, validGateCookie } from "@/lib/gate";

export async function proxy(req: NextRequest) {
  if (!gateEnabled() || gateExempt(req.nextUrl.pathname)) return NextResponse.next();
  if (await validGateCookie(req.cookies.get(GATE_COOKIE)?.value)) return NextResponse.next();
  const url = req.nextUrl.clone();
  url.pathname = "/gate";
  url.search = `?next=${encodeURIComponent(req.nextUrl.pathname + req.nextUrl.search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
