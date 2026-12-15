import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { approve, deny, lookup, Onboarding } from "@/lib/agent-connect";
import { Logo } from "@/components/logo";
import { SubmitButton } from "@/components/client";

export const metadata = { title: "Approve an agent", robots: { index: false, follow: false } };

async function approveAction(code: string, fd: FormData) {
  "use server";
  const sess = await getSession();
  if (!sess) redirect(`/signin?next=/connect/${code}`);
  const prompts = String(fd.get("prompts") ?? "").split("\n").map((x) => x.trim()).filter((x) => x.length >= 8);
  const pid = await approve(code, { userId: sess.userId, workspaceId: sess.workspaceId }, { prompts });
  redirect(`/p/${pid}?ok=${encodeURIComponent("Agent connected. Its key was handed over and appears under Developer.")}`);
}

async function denyAction(code: string) {
  "use server";
  if (!(await getSession())) redirect(`/signin?next=/connect/${code}`);
  await deny(code);
  redirect(`/connect/${code}`);
}

// What an agent proposed, for a person to check before it gets a key.
export default async function Connect({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const sess = await getSession();
  if (!sess) redirect(`/signin?next=${encodeURIComponent(`/connect/${code}`)}`);
  const row = await lookup(code);
  const o = row ? Onboarding.safeParse(row.onboarding) : null;
  const prompts = o?.success ? (o.data.prompts ?? []).map((p) => (typeof p === "string" ? p : p.text)) : [];
  const comps = o?.success ? (o.data.competitors ?? []).map((c) => (typeof c === "string" ? c : c.name)) : [];

  return (
    <main className="min-h-dvh grid place-items-center px-6 py-12">
      <div className="w-full max-w-[560px] grid gap-6">
        <Logo />
        {!row || !o?.success ? (
          <p className="text-[14px]">This link is not valid. Ask the agent to start again.</p>
        ) : row.status !== "pending" ? (
          <p className="text-[14px]">{row.status === "expired" ? "This request expired. Ask the agent to start again." : row.status === "denied" ? "You declined this request." : "This request was already approved."}</p>
        ) : (
          <>
            <div>
              <h1 className="text-[22px] leading-[28px] font-medium">An agent wants to set up Vayl</h1>
              <p className="text-[13px] text-ink-2 mt-1">
                Code <span className="font-mono">{row.userCode}</span>. Check that it matches what your agent shows. Approving creates this project in your workspace and gives the agent an API key, which you can revoke under Developer.
              </p>
            </div>
            <dl className="grid grid-cols-[120px_1fr] gap-x-4 gap-y-2 text-[13px]">
              <dt className="text-ink-3">Site</dt>
              <dd>{o.data.site}</dd>
              <dt className="text-ink-3">Brand</dt>
              <dd>{o.data.brandName ?? "From the site"}</dd>
              {o.data.description && (
                <>
                  <dt className="text-ink-3">Description</dt>
                  <dd>{o.data.description}</dd>
                </>
              )}
              <dt className="text-ink-3">Competitors</dt>
              <dd>{comps.join(", ") || "None given"}</dd>
            </dl>
            <form action={approveAction.bind(null, code)} className="grid gap-3">
              <label className="grid gap-1.5">
                <span className="text-[12px] font-medium text-ink-2">Prompts to track, one per line</span>
                <textarea name="prompts" rows={Math.min(14, Math.max(4, prompts.length + 1))} defaultValue={prompts.join("\n")} className="w-full rounded-[3px] border border-line-strong bg-card px-2.5 py-2 text-[13px] leading-[20px]" />
              </label>
              <div className="flex justify-end gap-2">
                <SubmitButton variant="ghost" formAction={denyAction.bind(null, code)}>
                  Decline
                </SubmitButton>
                <SubmitButton variant="primary" pendingText="Setting up">
                  Approve and create the project
                </SubmitButton>
              </div>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
