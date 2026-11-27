import { eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { dailyCapacity } from "@/lib/outreach/campaigns";
import { googleConnectConfigured } from "@/lib/google";
import { Empty, Field, PageHeader, Panel, Status, inputClass, selectClass, textareaClass } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { Flash } from "@/components/flash";
import { inboxRemove, inboxSettings } from "../../actions-outreach";
import { OutreachTabs } from "../tabs";

export const metadata = { title: "Sending inboxes" };

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default async function Inboxes({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  const { session } = await requireProject(projectId);
  const db = await getDb();
  const boxes = await db.select().from(s.inboxes).where(eq(s.inboxes.workspaceId, session.workspaceId));
  const returnTo = `/p/${projectId}/outreach/inboxes`;

  return (
    <>
      <Flash sp={sp} />
      <PageHeader
        title="Sending inboxes"
        sub="Gmail or Google Workspace accounts that send campaign email. New inboxes start low and send more each day; sends happen only inside each inbox's window and days, a few minutes apart."
        actions={
          googleConnectConfigured() ? (
            <a href={`/api/google/connect?purpose=gmail&returnTo=${encodeURIComponent(returnTo)}`} className="h-8 px-3 inline-flex items-center rounded-[6px] bg-accent text-white hover:bg-accent-ink text-[13px] font-medium">
              Connect Gmail
            </a>
          ) : undefined
        }
      />
      <OutreachTabs projectId={projectId} current="inboxes" />
      {!googleConnectConfigured() && (
        <p className="mb-4 text-[13px] text-ink-2">Connecting Gmail needs a Google OAuth client: set AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET, with the Gmail API enabled.</p>
      )}
      {!boxes.length ? (
        <Panel>
          <Empty title="No inboxes connected" body="Connect a Gmail or Workspace account. Citewise only sends what you approve, and reads replies to stop follow-ups." />
        </Panel>
      ) : (
        <div className="grid xl:grid-cols-2 gap-4 items-start">
          {boxes.map((b) => (
            <Panel key={b.id} title={b.email} meta={b.provider === "workspace" ? "Google Workspace" : "Gmail"} actions={<Status tone={b.status === "active" ? "green" : b.status === "error" ? "red" : "gray"}>{b.status === "active" ? "Sending" : b.status === "error" ? "Error" : "Paused"}</Status>}>
              <p className="text-[13px] text-ink-2 mb-3">
                Can send <span className="font-mono tnum text-ink">{dailyCapacity(b)}</span> today (cap {b.dailyCap}; ramps up while warming).
              </p>
              <form action={inboxSettings.bind(null, projectId, b.id)} className="grid gap-3">
                <div className="grid grid-cols-2 gap-3">
                  <Field label="From name">
                    <input name="fromName" defaultValue={b.fromName ?? ""} className={inputClass} />
                  </Field>
                  <Field label="Send as">
                    <select name="sendAs" defaultValue={b.sendAs ?? ""} className={selectClass}>
                      <option value="">{b.email}</option>
                      {b.aliases
                        .filter((a) => a !== b.email)
                        .map((a) => (
                          <option key={a} value={a}>
                            {a}
                          </option>
                        ))}
                    </select>
                  </Field>
                  <Field label="Daily cap">
                    <input name="dailyCap" type="number" min={1} max={500} defaultValue={b.dailyCap} className={inputClass} />
                  </Field>
                  <Field label="Timezone">
                    <input name="timezone" defaultValue={b.timezone} className={inputClass} />
                  </Field>
                  <Field label="Window starts">
                    <input name="windowStart" type="time" defaultValue={b.windowStart} className={inputClass} />
                  </Field>
                  <Field label="Window ends">
                    <input name="windowEnd" type="time" defaultValue={b.windowEnd} className={inputClass} />
                  </Field>
                </div>
                <fieldset className="flex flex-wrap gap-3">
                  <legend className="text-[12px] font-medium text-ink-2 mb-1 w-full">Days</legend>
                  {DAYS.map((d, i) => (
                    <label key={d} className="text-[13px] inline-flex items-center gap-1.5">
                      <input type="checkbox" name="days" value={i} defaultChecked={b.sendDays.includes(i)} className="accent-[#1b1b18]" />
                      {d}
                    </label>
                  ))}
                </fieldset>
                <Field label="Signature">
                  <textarea name="signature" rows={3} defaultValue={b.signature ?? ""} className={textareaClass} />
                </Field>
                <div className="flex items-center justify-between gap-2">
                  <select name="status" defaultValue={b.status} className={selectClass + " max-w-[140px]"} aria-label="Status">
                    <option value="active">Sending</option>
                    <option value="paused">Paused</option>
                  </select>
                  <SubmitButton>Save</SubmitButton>
                </div>
              </form>
              <form action={inboxRemove.bind(null, projectId, b.id)} className="mt-3 pt-3 border-t border-line flex justify-end">
                <SubmitButton size="sm" variant="ghost" confirm={`Remove ${b.email}? Scheduled sends from it will fail.`}>
                  Remove inbox
                </SubmitButton>
              </form>
            </Panel>
          ))}
        </div>
      )}
    </>
  );
}
