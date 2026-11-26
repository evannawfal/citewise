import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { acceptInvite, lookupInvite } from "@/lib/team";
import { Logo } from "@/components/logo";
import { SubmitButton } from "@/components/client";

export const metadata = { title: "Join a workspace", robots: { index: false, follow: false } };

async function join(token: string) {
  "use server";
  const sess = await getSession();
  if (!sess) redirect(`/signin?next=/invite/${token}`);
  let err: string | null = null;
  try {
    await acceptInvite(token, { userId: sess.userId, email: sess.email });
  } catch (e) {
    err = (e as Error).message;
  }
  redirect(err ? `/invite/${token}?error=${encodeURIComponent(err)}` : "/");
}

export default async function Invite({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ error?: string }> }) {
  const { token } = await params;
  const { error } = await searchParams;
  const sess = await getSession();
  if (!sess) redirect(`/signin?next=${encodeURIComponent(`/invite/${token}`)}`);
  const inv = await lookupInvite(token);
  return (
    <main className="min-h-dvh grid place-items-center px-6">
      <div className="w-full max-w-[400px] grid gap-5">
        <Logo />
        {!inv ? (
          <p className="text-[14px]">This invite has expired or was revoked. Ask for a new link.</p>
        ) : (
          <form action={join.bind(null, token)} className="grid gap-4">
            <div>
              <h1 className="text-[20px] leading-[26px] font-medium">Join {inv.ws.name}</h1>
              <p className="text-[13px] text-ink-2 mt-1">
                You will join as {inv.inv.role === "admin" ? "an admin" : "a member"}, signed in as {sess.email}. You keep access to your other workspaces.
              </p>
            </div>
            {error && <p className="text-[13px] text-neg">{error}</p>}
            <SubmitButton variant="primary" pendingText="Joining">
              Join workspace
            </SubmitButton>
          </form>
        )}
      </div>
    </main>
  );
}
