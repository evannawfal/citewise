import { and, desc, eq } from "drizzle-orm";
import { requireProject } from "@/lib/auth";
import { getDb, schema as s } from "@/db";
import { llmAvailable } from "@/lib/llm";
import { CREDIT_COSTS } from "@/lib/plans";
import { PageHeader } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { Composer } from "@/components/widgets";
import { Flash } from "@/components/flash";
import { chatSend } from "../actions-chat";
import { ThreadList } from "./threads";

export const metadata = { title: "Chat" };

export default async function Chat({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { projectId } = await params;
  const sp = await searchParams;
  const { session } = await requireProject(projectId);
  const db = await getDb();
  const [brand] = await db.select().from(s.brands).where(eq(s.brands.projectId, projectId));
  const comps = await db.select({ name: s.competitors.name }).from(s.competitors).where(and(eq(s.competitors.projectId, projectId), eq(s.competitors.status, "tracked"))).orderBy(desc(s.competitors.seenCount)).limit(1);
  const rival = comps[0]?.name ?? "the leader";
  const starters = [
    `How visible is ${brand.name} in AI answers, and what should we do first?`,
    `Why does ${rival} win the questions where ${brand.name} is missing?`,
    "Which sources do the engines cite most for our topics? Chart the top ten.",
    "Draft the top new page on the plan and tell me what it will cost first.",
    `Find threads where people ask for a recommendation in our category and draft two replies.`,
    "Set up a weekly workflow that measures visibility and sends me a digest.",
  ];
  const send = chatSend.bind(null, projectId, null);
  const ok = llmAvailable();

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[240px_minmax(0,1fr)] gap-6">
      <aside className="hidden lg:block">
        <ThreadList workspaceId={session.workspaceId} projectId={projectId} />
      </aside>
      <div className="max-w-[820px] w-full">
        <Flash sp={sp} />
        <PageHeader
          title="Chat"
          sub={`Ask about your AI visibility or have Citewise do the work: drafts, fixes, outreach, workflows. It reads your data with the same tools as the API. ${CREDIT_COSTS.ask_message} credit per message, ${CREDIT_COSTS.ask_tool} per tool it runs, ${CREDIT_COSTS.search_lookup} per web search or lookup.`}
        />
        <form action={send} className="grid gap-2">
          <Composer name="text" disabled={!ok} placeholder={ok ? "Ask a question or describe the work" : "Chat needs an analysis model: set OPENAI_API_KEY or ANTHROPIC_API_KEY"} rows={4} />
          <div className="flex items-center justify-between gap-3">
            <span className="text-[12px] text-ink-3">Ctrl+Enter to send. Replies keep running if you leave this page.</span>
            <SubmitButton variant="primary" disabled={!ok} pendingText="Starting">
              Send
            </SubmitButton>
          </div>
        </form>
        <div className="mt-8">
          <p className="text-[12px] text-ink-3 mb-2">Start from one of these</p>
          <ul className="grid sm:grid-cols-2 gap-2">
            {starters.map((q) => (
              <li key={q}>
                <form action={send}>
                  <input type="hidden" name="text" value={q} />
                  <button disabled={!ok} className="w-full text-left text-[13px] leading-[19px] px-3 py-2.5 rounded-[7px] border border-line bg-card hover:bg-raised transition-colors duration-150 disabled:opacity-60">
                    {q}
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </div>
        <p className="mt-8 text-[12px] text-ink-3">You can also talk to Citewise from Slack, Discord, Telegram, WhatsApp or email. Link them under Notifications.</p>
      </div>
    </div>
  );
}
