import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { campaignStats } from "@/lib/outreach/campaigns";
import { Field, PageHeader, Panel, Status, Tag, fmtDate, inputClass, textareaClass } from "@/components/ui";
import { AutoRefresh, SubmitButton } from "@/components/client";
import { Flash } from "@/components/flash";
import { campaignApprove, campaignStatus, campaignUpdate, messageEdit } from "../../../actions-outreach";
import { OutreachTabs } from "../../tabs";

export const metadata = { title: "Campaign" };

const LABEL: Record<string, string> = { drafting: "Writing", draft: "To approve", approved: "Approved", scheduled: "Scheduled", sent: "Sent", replied: "Replied", failed: "Failed", bounced: "Bounced", skipped: "Skipped" };
const TONE: Record<string, "green" | "red" | "amber" | "gray" | "accent" | "blue"> = { drafting: "gray", draft: "accent", approved: "amber", scheduled: "amber", sent: "blue", replied: "green", failed: "red", bounced: "red", skipped: "gray" };
const EMAIL_TONE: Record<string, "green" | "red" | "amber" | "gray"> = { valid: "green", invalid: "red", risky: "amber", catch_all: "amber", unknown: "gray" };

export default async function Campaign({ params, searchParams }: { params: Promise<{ projectId: string; campaignId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId, campaignId } = await params;
  const sp = await searchParams;
  const { session } = await requireProject(projectId);
  const db = await getDb();
  const [c] = await db.select().from(s.campaigns).where(and(eq(s.campaigns.id, campaignId), eq(s.campaigns.projectId, projectId)));
  if (!c) notFound();
  const [msgs, boxes, stats] = await Promise.all([
    db.select({ m: s.outreachMessages, c: s.contacts }).from(s.outreachMessages).innerJoin(s.contacts, eq(s.contacts.id, s.outreachMessages.contactId)).where(eq(s.outreachMessages.campaignId, campaignId)).orderBy(asc(s.outreachMessages.step), asc(s.outreachMessages.createdAt)),
    (await import("@/lib/outreach/campaigns")).inboxesFor(session.workspaceId, session),
    campaignStats(campaignId),
  ]);
  const filter = sp.status;
  const shown = msgs.filter((x) => !filter || x.m.status === filter);
  const drafting = msgs.some((x) => x.m.status === "drafting");
  const box = (id: string | null) => boxes.find((b) => b.id === id);

  return (
    <>
      <Flash sp={sp} />
      <AutoRefresh active={drafting} everyMs={4000} />
      <PageHeader
        title={c.name}
        sub={c.goal}
        actions={
          <>
            {c.status === "active" && (
              <form action={campaignStatus.bind(null, projectId, c.id, "paused")}>
                <SubmitButton>Pause sending</SubmitButton>
              </form>
            )}
            {c.status === "paused" && (
              <form action={campaignStatus.bind(null, projectId, c.id, "active")}>
                <SubmitButton>Resume sending</SubmitButton>
              </form>
            )}
            {(stats.draft ?? 0) > 0 && (
              <form action={campaignApprove.bind(null, projectId, c.id)}>
                <SubmitButton variant="primary" pendingText="Verifying and scheduling" confirm={`Approve all ${stats.draft} drafts? They will be sent inside each inbox's sending window.`}>
                  Approve all {stats.draft}
                </SubmitButton>
              </form>
            )}
          </>
        }
      />
      <OutreachTabs projectId={projectId} current="campaigns" />

      <div className="flex flex-wrap gap-1 mb-4" role="group" aria-label="Status">
        {[null, ...Object.keys(LABEL)].map((k) => {
          const n = k ? (stats[k] ?? 0) : msgs.length;
          if (k && !n) return null;
          return (
            <Link key={k ?? "all"} href={`/p/${projectId}/outreach/campaigns/${c.id}${k ? `?status=${k}` : ""}`} className={`h-7 px-2.5 rounded-[5px] text-[12px] inline-flex items-center gap-1.5 border ${(filter ?? null) === k ? "bg-card border-line-strong font-medium" : "border-transparent text-ink-2 hover:bg-raised"}`}>
              {k ? LABEL[k] : "All"} <span className="font-mono text-ink-3 tnum">{n}</span>
            </Link>
          );
        })}
        <Link href={`/p/${projectId}/outreach/contacts?campaign=${c.id}`} className="ml-auto text-[12px] text-ink-2 hover:text-ink underline underline-offset-2 self-center">
          Add recipients from contacts
        </Link>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_360px] gap-4 items-start">
        <div className="grid grid-cols-1 gap-3 min-w-0">
          {shown.length === 0 && (
            <Panel>
              <p className="text-[13px] text-ink-2">No messages{filter ? ` marked ${LABEL[filter].toLowerCase()}` : ""}. Add recipients from Contacts; each gets a draft written for them.</p>
            </Panel>
          )}
          {shown.map(({ m, c: ct }) => (
            <section key={m.id} className="bg-card border border-line rounded-[8px]">
              <header className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 min-h-11 border-b border-line">
                <span className="text-[13px] min-w-0 truncate">
                  <span className="font-medium">{[ct.firstName, ct.lastName].filter(Boolean).join(" ") || ct.email}</span>
                  <span className="text-ink-3">
                    {" "}
                    {ct.email}
                    {ct.company ? `, ${ct.company}` : ""}
                  </span>
                </span>
                <span className="flex items-center gap-3">
                  {m.step > 1 && <Tag>Follow-up</Tag>}
                  <Status tone={EMAIL_TONE[ct.emailStatus]}>{ct.emailStatus === "catch_all" ? "Catch-all" : ct.emailStatus[0].toUpperCase() + ct.emailStatus.slice(1)}</Status>
                  <Status tone={TONE[m.status]}>{LABEL[m.status]}</Status>
                </span>
              </header>
              {m.status === "drafting" ? (
                <p className="px-4 py-4 text-[13px] text-ink-3">Writing this email.</p>
              ) : ["draft", "approved", "failed"].includes(m.status) ? (
                <form action={messageEdit.bind(null, projectId, c.id, m.id)} className="p-4 grid gap-2">
                  <input name="subject" defaultValue={m.subject} className={inputClass} aria-label="Subject" />
                  <textarea name="body" defaultValue={m.body} rows={Math.min(14, m.body.split("\n").length + 2)} className={textareaClass} aria-label="Body" />
                  <div className="grid grid-cols-2 gap-2">
                    <input name="cc" defaultValue={m.cc ?? ""} placeholder="Cc" className={inputClass} />
                    <input name="bcc" defaultValue={m.bcc ?? ""} placeholder="Bcc" className={inputClass} />
                  </div>
                  {m.error && <p className="text-[12px] text-neg">{m.error}</p>}
                  <div className="flex justify-end gap-2">
                    <SubmitButton size="sm">Save</SubmitButton>
                    {m.status === "draft" && (
                      <SubmitButton size="sm" variant="primary" formAction={campaignApprove.bind(null, projectId, c.id)} name="ids" value={m.id}>
                        Approve
                      </SubmitButton>
                    )}
                  </div>
                </form>
              ) : (
                <div className="px-4 py-3 grid gap-1">
                  <p className="text-[13px] font-medium">{m.step > 1 ? `Re: ${m.subject}` : m.subject}</p>
                  <p className="text-[13px] text-ink-2 whitespace-pre-wrap line-clamp-4">{m.body}</p>
                  <p className="text-[12px] text-ink-3 mt-1">
                    {m.status === "scheduled" && m.scheduledAt ? `Sends ${fmtDate(m.scheduledAt, true)} from ${box(m.inboxId)?.sendAs ?? box(m.inboxId)?.email ?? "an inbox"}` : m.sentAt ? `Sent ${fmtDate(m.sentAt, true)} from ${box(m.inboxId)?.email ?? "an inbox"}` : (m.skipReason ?? "")}
                  </p>
                </div>
              )}
            </section>
          ))}
        </div>

        <Panel title="Settings">
          <form action={campaignUpdate.bind(null, projectId, c.id)} className="grid gap-3">
            <Field label="Goal">
              <textarea name="goal" rows={2} defaultValue={c.goal} className={textareaClass} />
            </Field>
            <Field label="Template">
              <input name="subject" defaultValue={c.subjectTemplate ?? ""} placeholder="Subject" className={inputClass} />
              <textarea name="body" rows={4} defaultValue={c.bodyTemplate ?? ""} className={textareaClass + " mt-2"} />
            </Field>
            <Field label="Writing sample">
              <textarea name="voice" rows={3} defaultValue={c.voiceSample ?? ""} className={textareaClass} />
            </Field>
            <Field label="Follow up after (days)">
              <input name="followUpDays" type="number" min={1} max={30} defaultValue={c.followUpDays ?? ""} className={inputClass} />
            </Field>
            <fieldset className="grid gap-1">
              <legend className="text-[12px] font-medium text-ink-2 mb-1">Send from</legend>
              {boxes.map((b) => (
                <label key={b.id} className={b.usable ? "flex items-center gap-2 text-[13px]" : "flex items-center gap-2 text-[13px] text-ink-3"} title={b.usable ? undefined : "Only the person who connected this inbox, or an admin, can change this"}>
                  <input type="checkbox" name="inboxIds" value={b.id} defaultChecked={c.inboxIds.includes(b.id)} disabled={!b.usable} className="accent-[#1b1b18]" />
                  {b.sendAs ?? b.email}
                </label>
              ))}
            </fieldset>
            <div className="flex justify-end">
              <SubmitButton>Save</SubmitButton>
            </div>
          </form>
          <form action={campaignStatus.bind(null, projectId, c.id, "done")} className="mt-3 pt-3 border-t border-line flex items-center justify-between gap-3">
            <p className="text-[12px] text-ink-3">Ending cancels unsent messages.</p>
            <SubmitButton size="sm" variant="ghost" confirm="End this campaign? Unsent messages are cancelled.">
              End campaign
            </SubmitButton>
          </form>
        </Panel>
      </div>
    </>
  );
}
