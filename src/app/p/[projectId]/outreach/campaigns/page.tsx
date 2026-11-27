import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { campaignStats } from "@/lib/outreach/campaigns";
import { Empty, Field, PageHeader, Panel, Status, inputClass, selectClass, textareaClass } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { Flash } from "@/components/flash";
import { campaignCreate } from "../../actions-outreach";
import { OutreachTabs } from "../tabs";

export const metadata = { title: "Outreach" };

export default async function Campaigns({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  const { session } = await requireProject(projectId);
  const db = await getDb();
  const [cmps, boxes, pitches] = await Promise.all([
    db.select().from(s.campaigns).where(eq(s.campaigns.projectId, projectId)).orderBy(desc(s.campaigns.createdAt)),
    (await import("@/lib/outreach/campaigns")).inboxesFor(session.workspaceId, session),
    db.select({ id: s.actions.id, title: s.actions.title }).from(s.actions).where(and(eq(s.actions.projectId, projectId), eq(s.actions.kind, "outreach"), eq(s.actions.status, "suggested"))).orderBy(s.actions.rank).limit(30),
  ]);
  const stats = await Promise.all(cmps.map((c) => campaignStats(c.id)));
  const preset = pitches.find((p) => p.id === sp.action);

  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Outreach" sub="Email the people behind the lists, reviews and roundups AI cites. Every email is drafted for its recipient, checked against a verification gate, and waits for your approval. Sends are spread across your inboxes inside their working hours." />
      <OutreachTabs projectId={projectId} current="campaigns" drafts={stats.reduce((n, x) => n + (x.draft ?? 0), 0)} />
      <div className="grid grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_400px] gap-4 items-start">
        <Panel title="Campaigns" pad={false}>
          {cmps.length ? (
            <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Campaign</th>
                  <th>Status</th>
                  <th className="num">To approve</th>
                  <th className="num">Scheduled</th>
                  <th className="num">Sent</th>
                  <th className="num">Replies</th>
                </tr>
              </thead>
              <tbody>
                {cmps.map((c, i) => {
                  const st = stats[i];
                  const sent = (st.sent ?? 0) + (st.replied ?? 0);
                  return (
                    <tr key={c.id}>
                      <td>
                        <Link href={`/p/${projectId}/outreach/campaigns/${c.id}`} className="font-medium hover:underline underline-offset-4">
                          {c.name}
                        </Link>
                        <p className="text-[12px] text-ink-3 truncate max-w-[48ch]">{c.goal}</p>
                      </td>
                      <td>
                        <Status tone={c.status === "active" ? "green" : c.status === "paused" ? "amber" : "gray"}>{c.status === "draft" ? (st.drafting ? "Writing drafts" : "Not sent yet") : c.status === "active" ? "Sending" : c.status === "paused" ? "Paused" : "Ended"}</Status>
                      </td>
                      <td className="num">{st.draft ?? 0}</td>
                      <td className="num">{st.scheduled ?? 0}</td>
                      <td className="num">{sent}</td>
                      <td className="num">
                        {st.replied ?? 0}
                        {sent ? <span className="text-ink-3 font-mono text-[11px]"> {st.replied ?? 0}/{sent}</span> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          ) : (
            <Empty title="No campaigns yet" body="Create one on the right, or start from an outreach item on the plan." />
          )}
          <p className="px-4 py-3 border-t border-line text-[12px] text-ink-3">Sending is free; each personalized draft costs 2 credits.</p>
        </Panel>

        <Panel title="New campaign">
          <form action={campaignCreate.bind(null, projectId)} className="grid gap-3">
            <Field label="Name">
              <input name="name" required defaultValue={preset ? preset.title.slice(0, 60) : ""} className={inputClass} />
            </Field>
            <Field label="Plan item" hint="Ties results back to the plan: the item is marked sent when emails go out.">
              <select name="actionId" defaultValue={preset?.id ?? ""} className={selectClass}>
                <option value="">None</option>
                {pitches.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title.slice(0, 70)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Goal" hint="What you want the recipient to do. Each draft is written from this.">
              <textarea name="goal" required rows={2} className={textareaClass} placeholder="Get Ledgerline reviewed in their 2026 invoicing roundup" />
            </Field>
            <Field label="Template (optional)" hint="Use {{first_name}}, {{company}}, {{title}}. Leave empty to have each email written from the goal.">
              <input name="subject" placeholder="Subject" className={inputClass} />
              <textarea name="body" rows={4} className={textareaClass + " mt-2"} />
            </Field>
            <Field label="Your writing (optional)" hint="Paste two or three emails you wrote. Drafts copy your greeting, length and tone, not your content.">
              <textarea name="voice" rows={3} className={textareaClass} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Follow up after (days)">
                <input name="followUpDays" type="number" min={1} max={30} placeholder="None" className={inputClass} />
              </Field>
              <fieldset className="grid gap-1">
                <legend className="text-[12px] font-medium text-ink-2 mb-1">Send from</legend>
                {boxes.length ? (
                  boxes.map((b) => (
                    <label key={b.id} className="flex items-center gap-2 text-[13px]" title={b.usable ? undefined : "Only the person who connected this inbox, or an admin, can send from it"}>
                      <input type="checkbox" name="inboxIds" value={b.id} defaultChecked={b.usable} disabled={!b.usable} className="accent-[#1b1b18]" />
                      <span className={b.usable ? "truncate" : "truncate text-ink-3"}>{b.sendAs ?? b.email}</span>
                    </label>
                  ))
                ) : (
                  <Link href={`/p/${projectId}/outreach/inboxes`} className="text-[12px] underline underline-offset-2">
                    Connect an inbox
                  </Link>
                )}
              </fieldset>
            </div>
            <div className="flex justify-end">
              <SubmitButton variant="primary">Create campaign</SubmitButton>
            </div>
          </form>
        </Panel>
      </div>
    </>
  );
}
