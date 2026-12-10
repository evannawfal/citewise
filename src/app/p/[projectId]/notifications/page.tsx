import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { CATEGORIES, rulesFor } from "@/lib/notify";
import { CHANNELS, channelConfigured } from "@/lib/channels";
import { Notice, PageHeader, Panel, cx, fmtAgo, fmtDate, inputClass } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { Flash } from "@/components/flash";
import { linkChannel, markAllRead, saveRule, unlinkChannel, weeklySummary } from "../actions-notifications";

export const metadata = { title: "Notifications" };

const CH_LABEL: Record<string, string> = { chat: "In app", email: "Email", slack: "Slack", discord: "Discord", telegram: "Telegram", whatsapp: "WhatsApp" };

export default async function Notifications({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  const { session } = await requireProject(projectId);
  const db = await getDb();
  const [rules, conns, feed, [summaryFlow]] = await Promise.all([
    rulesFor(session.workspaceId, session.userId),
    db.select().from(s.channelConnections).where(and(eq(s.channelConnections.workspaceId, session.workspaceId), eq(s.channelConnections.userId, session.userId))),
    db.select().from(s.notifications).where(eq(s.notifications.workspaceId, session.workspaceId)).orderBy(desc(s.notifications.createdAt)).limit(40),
    db.select().from(s.workflows).where(and(eq(s.workflows.projectId, projectId), eq(s.workflows.recipe, "weekly_digest"))).limit(1),
  ]);
  const summaryOn = summaryFlow?.status === "active";
  const insightEmail = rules.find((x) => x.category === "insight")?.channels.includes("email") ?? false;
  const linked = (c: string) => conns.find((x) => x.channel === c && x.status === "linked");
  const pendingCode = sp.link && sp.code ? CHANNELS.find((c) => c.id === sp.link) : null;
  const available = ["chat", "email", ...CHANNELS.filter((c) => c.id !== "email" && linked(c.id)).map((c) => c.id)];

  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Notifications" sub="What reaches you, where, and when. Each category has its own channels; batching groups updates into one digest, and quiet hours hold messages until they end. Errors are never batched." />
      {pendingCode && (
        <div className="mb-4">
          <Notice tone="warn">
            {pendingCode.how.replace("CODE", sp.code!)}. The code works for one hour. <span className="font-mono">{sp.code}</span>
          </Notice>
        </div>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_380px] gap-4 items-start">
        <div className="grid gap-4">
          <Panel
            title="Weekly summary"
            meta="Visibility change, rank and who leads, every Monday morning"
            actions={
              <form action={weeklySummary.bind(null, projectId, !summaryOn)}>
                <SubmitButton size="sm" variant={summaryOn ? "ghost" : undefined}>
                  {summaryOn ? "Turn off" : "Turn on"}
                </SubmitButton>
              </form>
            }
          >
            <p className="text-[13px] text-ink-2">
              {summaryOn ? (
                <>
                  On. {summaryFlow.nextRunAt ? `Next summary ${fmtDate(summaryFlow.nextRunAt, true)}. ` : ""}
                  {insightEmail ? "It reaches you by email." : "Email is off for Insights below, so it only shows in the app."} It goes to everyone in the workspace through the channels they picked for Insights.{" "}
                  <Link href={`/p/${projectId}/workflows/${summaryFlow.id}`} className="underline underline-offset-2">
                    See the workflow
                  </Link>
                </>
              ) : (
                <>A short message you can forward: how visibility moved against the previous 7 days, where you rank and who leads, with the number of answers behind each figure. Turning it on also adds email to your Insights channels.{!channelConfigured("email") && " Email is not set up on this server yet, so it will show in the app only."}</>
              )}
            </p>
          </Panel>
          {CATEGORIES.map((cat) => {
            const r = rules.find((x) => x.category === cat.id)!;
            return (
              <Panel key={cat.id} title={cat.label} meta={cat.hint}>
                <form action={saveRule.bind(null, projectId, cat.id)} className="grid gap-3">
                  <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                    <label className="text-[13px] inline-flex items-center gap-1.5 font-medium">
                      <input type="checkbox" name="isActive" defaultChecked={r.isActive} className="accent-[#1b1b18]" /> On
                    </label>
                    {available.map((ch) => (
                      <label key={ch} className="text-[13px] inline-flex items-center gap-1.5">
                        <input type="checkbox" name="channels" value={ch} defaultChecked={r.channels.includes(ch as never)} className="accent-[#1b1b18]" />
                        {CH_LABEL[ch]}
                      </label>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[13px]">
                    <label className="inline-flex items-center gap-1.5">
                      <input type="checkbox" name="batching" defaultChecked={r.batchingEnabled} disabled={cat.id === "error"} className="accent-[#1b1b18]" /> Batch into one message every
                    </label>
                    <input name="window" type="number" min={5} max={1440} defaultValue={r.batchWindowMinutes} className={inputClass + " w-[80px]"} aria-label="Minutes" />
                    <span className="text-ink-2">minutes</span>
                    <span className="w-px h-4 bg-line" />
                    <span className="text-ink-2">Quiet from</span>
                    <input name="quietStart" type="time" defaultValue={r.quietHoursStart ?? ""} className={inputClass + " w-[110px]"} aria-label="Quiet hours start" />
                    <span className="text-ink-2">to</span>
                    <input name="quietEnd" type="time" defaultValue={r.quietHoursEnd ?? ""} className={inputClass + " w-[110px]"} aria-label="Quiet hours end" />
                    <input name="tz" defaultValue={r.quietHoursTimezone} className={inputClass + " w-[180px]"} aria-label="Timezone" />
                    <SubmitButton size="sm" className="ml-auto">
                      Save
                    </SubmitButton>
                  </div>
                </form>
              </Panel>
            );
          })}
        </div>

        <div className="grid gap-4">
          <Panel title="Messaging apps" meta="Notifications, and talking to the agent" pad={false}>
            <ul className="divide-y divide-line">
              {CHANNELS.map((c) => {
                const l = linked(c.id);
                const ready = channelConfigured(c.id);
                return (
                  <li key={c.id} className="px-4 py-3 grid gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-medium">{c.label}</span>
                      {l ? (
                        <form action={unlinkChannel.bind(null, projectId, l.id)}>
                          <SubmitButton size="sm" variant="ghost">
                            Disconnect
                          </SubmitButton>
                        </form>
                      ) : (
                        <form action={linkChannel.bind(null, projectId, c.id)}>
                          <SubmitButton size="sm" disabled={!ready} title={!ready ? `Needs ${c.env.join(", ")}` : undefined}>
                            Connect
                          </SubmitButton>
                        </form>
                      )}
                    </div>
                    <p className="text-[12px] text-ink-3">{l ? `Linked${l.label ? ` as ${l.label}` : ""}.` : ready ? c.how.replace(" CODE", "") : `Needs ${c.env.join(", ")} on the server.`}</p>
                  </li>
                );
              })}
            </ul>
            <p className="px-4 py-3 border-t border-line text-[12px] text-ink-3">
              These are your own channels. Posts to a shared Slack channel and signed webhooks belong to the workspace and pick their categories under <Link href={`/p/${projectId}/integrations`} className="underline underline-offset-2">Integrations</Link>. iMessage needs a third-party relay and is not built in.
            </p>
          </Panel>

          <Panel title="Recent" pad={false} actions={<form action={markAllRead.bind(null, projectId)}><SubmitButton size="sm" variant="ghost">Mark all read</SubmitButton></form>}>
            <ul className="divide-y divide-line max-h-[60dvh] overflow-y-auto">
              {feed.map((n) => (
                <li key={n.id} className={cx("px-4 py-2.5", !n.readAt && "bg-[#fafaf7]")}>
                  <div className="flex items-baseline justify-between gap-2">
                    {n.href ? (
                      <Link href={n.href} className={cx("text-[13px] hover:underline underline-offset-4", !n.readAt && "font-medium")}>
                        {n.title}
                      </Link>
                    ) : (
                      <span className={cx("text-[13px]", !n.readAt && "font-medium")}>{n.title}</span>
                    )}
                    <span className="text-[11px] text-ink-3 shrink-0">{fmtAgo(n.createdAt)}</span>
                  </div>
                  <p className="text-[12px] text-ink-2 line-clamp-2 whitespace-pre-line">{n.message}</p>
                </li>
              ))}
              {!feed.length && <li className="px-4 py-6 text-[13px] text-ink-2">Nothing yet.</li>}
            </ul>
          </Panel>
        </div>
      </div>
    </>
  );
}
