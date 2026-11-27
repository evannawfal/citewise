import Link from "next/link";
import { asc, desc, eq, inArray } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { Empty, PageHeader, Panel, cx, fmtAgo, fmtDate } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { Flash } from "@/components/flash";
import { inboxSyncNow } from "../../actions-outreach";
import { OutreachTabs } from "../tabs";

export const metadata = { title: "Inbox" };

// Threads from campaign emails, with replies read from Gmail. Replying
// happens in Gmail; a reply here stops that person's follow-ups.
export default async function Inbox({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  const { session } = await requireProject(projectId);
  const db = await getDb();
  const boxes = await db.select().from(s.inboxes).where(eq(s.inboxes.workspaceId, session.workspaceId));
  const threads = boxes.length ? await db.select().from(s.inboxThreads).where(inArray(s.inboxThreads.inboxId, boxes.map((b) => b.id))).orderBy(desc(s.inboxThreads.lastMessageAt)).limit(200) : [];
  const shown = sp.filter === "replies" ? threads.filter((t) => t.hasReply) : threads;
  const current = shown.find((t) => t.id === sp.thread) ?? shown[0];
  const msgs = current ? await db.select().from(s.inboxMessages).where(eq(s.inboxMessages.threadId, current.id)).orderBy(asc(s.inboxMessages.sentAt)) : [];
  if (current?.unread) await db.update(s.inboxThreads).set({ unread: false }).where(eq(s.inboxThreads.id, current.id));
  const base = `/p/${projectId}/outreach/inbox`;

  return (
    <>
      <Flash sp={sp} />
      <PageHeader
        title="Inbox"
        sub="Campaign threads and the replies they got. Answer in Gmail; a reply here stops that person's follow-ups."
        actions={boxes.map((b) => (
          <form key={b.id} action={inboxSyncNow.bind(null, projectId, b.id)}>
            <SubmitButton size="sm" pendingText="Syncing">
              Sync {b.email}
            </SubmitButton>
          </form>
        ))}
      />
      <OutreachTabs projectId={projectId} current="inbox" />
      {!threads.length ? (
        <Panel>
          <Empty title="No threads yet" body={boxes.length ? "Threads appear here once campaign emails go out." : "Connect a Gmail inbox under Sending inboxes first."} />
        </Panel>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[340px_minmax(0,1fr)] gap-4 items-start">
          <Panel pad={false} title={sp.filter === "replies" ? "Replies" : "All threads"} actions={<Link href={sp.filter === "replies" ? base : `${base}?filter=replies`} className="text-[12px] text-ink-2 hover:text-ink">{sp.filter === "replies" ? "Show all" : "Only replies"}</Link>}>
            <ul className="divide-y divide-line max-h-[70dvh] overflow-y-auto">
              {shown.map((t) => (
                <li key={t.id}>
                  <Link href={`${base}?thread=${t.id}${sp.filter ? `&filter=${sp.filter}` : ""}`} className={cx("block px-4 py-2.5", t.id === current?.id ? "bg-raised" : "hover:bg-[#fafaf7]")}>
                    <span className={cx("block text-[13px] truncate", t.unread && t.hasReply ? "font-medium" : "")}>{t.subject}</span>
                    <span className="block text-[12px] text-ink-3">
                      {t.hasReply ? "Replied, " : ""}
                      {fmtAgo(t.lastMessageAt)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>
          {current && (
            <Panel title={current.subject} pad={false}>
              <ol className="divide-y divide-line">
                {msgs.map((m) => (
                  <li key={m.id} className="px-4 py-3">
                    <p className="text-[12px] text-ink-3">
                      <span className={m.direction === "in" ? "text-ink font-medium" : ""}>{m.fromAddr}</span>, {fmtDate(m.sentAt, true)}
                    </p>
                    <p className="mt-1.5 text-[14px] leading-[22px] whitespace-pre-wrap">{m.bodyText || m.snippet}</p>
                  </li>
                ))}
                {!msgs.length && <li className="px-4 py-6 text-[13px] text-ink-2">Messages load on the next sync.</li>}
              </ol>
            </Panel>
          )}
        </div>
      )}
    </>
  );
}
