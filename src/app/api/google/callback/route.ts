import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { exchangeCode, readState, saveConnection } from "@/lib/google";
import { appUrl } from "@/lib/notify";

export async function GET(req: NextRequest) {
  const st = readState(req.nextUrl.searchParams.get("state") ?? "");
  const sess = await getSession();
  if (!st || !sess || sess.userId !== st.userId) return NextResponse.redirect(appUrl("/?notice=" + encodeURIComponent("The Google connection expired. Try again.")));
  const back = (msg: string, tone: "ok" | "notice") => NextResponse.redirect(appUrl(`${st.returnTo}?${tone}=${encodeURIComponent(msg)}`));
  const err = req.nextUrl.searchParams.get("error");
  if (err) return back(`Google said: ${err}`, "notice");
  try {
    const tokens = await exchangeCode(req.nextUrl.searchParams.get("code") ?? "");
    const cid = await saveConnection(st, tokens);
    if (st.purpose === "gmail") {
      const { createInbox } = await import("@/lib/outreach/campaigns");
      await createInbox(st.workspaceId, cid);
      return back(`${tokens.email} connected as a sending inbox.`, "ok");
    }
    return NextResponse.redirect(appUrl(`${st.returnTo}?connection=${cid}`));
  } catch (e) {
    return back((e as Error).message, "notice");
  }
}
