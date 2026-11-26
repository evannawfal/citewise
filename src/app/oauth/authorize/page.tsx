import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { issueCode, OAuthError, validateAuthorize } from "@/lib/oauth";
import { getDb, schema as s } from "@/db";
import { eq } from "drizzle-orm";
import { Logo } from "@/components/logo";
import { SubmitButton } from "@/components/client";

export const metadata = { title: "Allow access", robots: { index: false, follow: false } };

type Q = { client_id?: string; redirect_uri?: string; response_type?: string; code_challenge?: string; code_challenge_method?: string; state?: string; scope?: string };

async function decide(q: Q, allow: boolean) {
  "use server";
  const sess = await getSession();
  if (!sess) redirect("/signin");
  const c = await validateAuthorize(q);
  const u = new URL(q.redirect_uri!);
  if (q.state) u.searchParams.set("state", q.state);
  if (!allow) {
    u.searchParams.set("error", "access_denied");
    redirect(u.toString());
  }
  const code = await issueCode({ clientId: c.id, userId: sess.userId, workspaceId: sess.workspaceId, redirectUri: q.redirect_uri!, codeChallenge: q.code_challenge!, scope: q.scope ?? null });
  u.searchParams.set("code", code);
  redirect(u.toString());
}

// The consent screen MCP clients (Claude, ChatGPT) send people to.
export default async function Authorize({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const sess = await getSession();
  if (!sess) redirect(`/signin?next=${encodeURIComponent(`/oauth/authorize?${new URLSearchParams(q as Record<string, string>)}`)}`);
  let client: Awaited<ReturnType<typeof validateAuthorize>> | null = null;
  let error: string | null = null;
  try {
    client = await validateAuthorize(q);
  } catch (e) {
    error = e instanceof OAuthError ? e.message : "This request is not valid.";
  }
  const db = await getDb();
  const [ws] = await db.select().from(s.workspaces).where(eq(s.workspaces.id, sess.workspaceId));

  return (
    <main className="min-h-dvh grid place-items-center px-6">
      <div className="w-full max-w-[420px] grid gap-5">
        <Logo />
        {error || !client ? (
          <p className="text-[14px] text-neg">{error}</p>
        ) : (
          <>
            <div>
              <h1 className="text-[20px] leading-[26px] font-medium">Allow {client.name} to use Citewise?</h1>
              <p className="text-[13px] text-ink-2 mt-1">
                It will act as {sess.email} in {ws.name}: read your visibility data and plan, and do work you ask for, including work that spends credits. Revoke it any time under Developer.
              </p>
            </div>
            <p className="text-[12px] text-ink-3">Returns to {new URL(q.redirect_uri!).host}</p>
            <form action={decide.bind(null, q, true)} className="flex justify-end gap-2">
              <SubmitButton variant="ghost" formAction={decide.bind(null, q, false)}>
                Deny
              </SubmitButton>
              <SubmitButton variant="primary">Allow</SubmitButton>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
