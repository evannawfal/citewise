import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { cx, fmtAgo } from "@/components/ui";

const SOURCE: Record<string, string> = { slack: "Slack", discord: "Discord", telegram: "Telegram", whatsapp: "WhatsApp", email: "Email", action: "Plan item", workflow: "Workflow", api: "API" };

// The workspace's conversations, newest first. Threads started from Slack,
// email or a workflow show where they came from.
export async function ThreadList({ workspaceId, projectId, current }: { workspaceId: string; projectId: string; current?: string }) {
  const db = await getDb();
  const threads = await db.select().from(s.chatThreads).where(eq(s.chatThreads.workspaceId, workspaceId)).orderBy(desc(s.chatThreads.updatedAt)).limit(60);
  return (
    <nav aria-label="Conversations" className="grid gap-px content-start">
      <Link href={`/p/${projectId}/chat`} className={cx("h-8 px-2 rounded-[7px] text-[13px] inline-flex items-center", !current ? "bg-card font-medium shadow-[inset_0_0_0_1px_rgb(23_23_23/0.08)]" : "text-ink-2 hover:bg-raised")}>
        New conversation
      </Link>
      {threads.map((t) => (
        <Link key={t.id} href={`/p/${projectId}/chat/${t.id}`} className={cx("px-2 py-1.5 rounded-[7px] grid gap-0.5", t.id === current ? "bg-card shadow-[inset_0_0_0_1px_rgb(23_23_23/0.08)]" : "hover:bg-raised")}>
          <span className={cx("text-[13px] truncate", t.id === current ? "font-medium" : "text-ink-2")}>{t.title}</span>
          <span className="text-[11px] text-ink-3 truncate">
            {t.status === "running" ? "Working" : t.status === "failed" ? "Failed" : fmtAgo(t.updatedAt)}
            {SOURCE[t.source] ? `, from ${SOURCE[t.source]}` : ""}
          </span>
        </Link>
      ))}
    </nav>
  );
}
