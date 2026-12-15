import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth";
import { decide, isAccessAdmin, listRequests } from "@/lib/access";
import { Logo } from "@/components/logo";
import { SubmitButton } from "@/components/client";
import { Empty, Notice, PageHeader, Panel, Status, fmtDate } from "@/components/ui";

export const metadata = { title: "Access requests", robots: { index: false, follow: false } };

async function decideAction(requestId: string, status: "approved" | "declined") {
  "use server";
  const sess = await requireSession();
  if (!isAccessAdmin(sess.email)) notFound();
  const r = await decide(requestId, sess.email, status);
  revalidatePath("/admin/access");
  const msg = !r.email ? "That request was already decided." : status === "declined" ? `Declined ${r.email}. They were not emailed.` : r.emailed ? `Approved ${r.email} and emailed them the sign-in link.` : `Approved ${r.email}. No email was sent, so tell them they can sign in with Google.`;
  redirect(`/admin/access?ok=${encodeURIComponent(msg)}`);
}

const TONE = { pending: "amber", approved: "green", declined: "gray" } as const;
const LABEL = { pending: "Waiting", approved: "Approved", declined: "Declined" } as const;

export default async function AccessRequests({ searchParams }: { searchParams: Promise<{ ok?: string }> }) {
  const sess = await requireSession();
  if (!isAccessAdmin(sess.email)) notFound();
  const { ok } = await searchParams;
  const rows = (await listRequests()).sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending"));
  const waiting = rows.filter((r) => r.status === "pending").length;
  return (
    <div className="min-h-dvh">
      <header className="h-14 px-4 sm:px-6 flex items-center justify-between border-b border-line bg-card">
        <Logo />
        <Link href="/" className="text-[13px] text-ink-2 hover:text-ink">
          Back to the app
        </Link>
      </header>
      <main className="px-4 sm:px-6 py-6 max-w-[1200px] mx-auto">
        <PageHeader title="Access requests" sub="Approving someone lets them sign in with Google. They get their own workspace and cannot see yours." />
        {ok && (
          <div className="mb-4" role="status">
            <Notice>{ok}</Notice>
          </div>
        )}
        <Panel title="Requests" meta={`${waiting} waiting`} pad={false}>
          {rows.length === 0 ? (
            <Empty title="No requests yet" body="People who fill in the form at /request-access appear here." />
          ) : (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Person</th>
                    <th>Website</th>
                    <th>Note</th>
                    <th>Asked</th>
                    <th>Status</th>
                    <th aria-label="Decision" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <p className="font-medium">{r.name}</p>
                        <p className="text-[12px] text-ink-3">{r.email}</p>
                      </td>
                      <td className="min-w-[160px] break-all">{r.website}</td>
                      <td className="text-ink-2 max-w-[36ch] whitespace-pre-wrap break-words">{r.note ?? ""}</td>
                      <td className="whitespace-nowrap text-ink-2">{fmtDate(r.createdAt)}</td>
                      <td>
                        <Status tone={TONE[r.status]}>{LABEL[r.status]}</Status>
                      </td>
                      <td>
                        <div className="flex justify-end gap-2">
                          {r.status === "pending" && (
                            <form action={decideAction.bind(null, r.id, "declined")}>
                              <SubmitButton size="sm" variant="ghost">
                                Decline
                              </SubmitButton>
                            </form>
                          )}
                          {r.status !== "approved" && (
                            <form action={decideAction.bind(null, r.id, "approved")}>
                              <SubmitButton size="sm" variant="primary" pendingText="Approving">
                                Approve
                              </SubmitButton>
                            </form>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </main>
    </div>
  );
}
