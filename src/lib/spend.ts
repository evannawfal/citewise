import { and, eq, gte, sql } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { platformInfo } from "@/lib/platforms";

const PURPOSE_LABEL: Record<string, string> = {
  answer_labels: "Labelling answers",
  article_plan: "Article outlines",
  article_draft: "Article drafts",
  article_critique: "Article reviews",
  article_revision: "Article revisions",
  plan_refinement: "Research",
  setup_suggestion: "Onboarding suggestions",
  prompt_suggestions: "Prompt suggestions",
  ask_reply: "Ask",
  outreach_pitch: "Pitch drafts",
  community_reply: "Reply drafts",
  change_spec: "Change specifications",
  file_pick: "Code changes",
  file_edit: "Code changes",
};

// Provider spend for a project over the last N days, from logged usage.
export async function projectSpend(projectId: string, days = 30) {
  const db = await getDb();
  const since = new Date(Date.now() - days * 86_400_000);
  const collect = await db
    .select({ platform: s.answers.platform, usd: sql<number>`coalesce(sum(${s.answers.costUsd}),0)`, n: sql<number>`count(*)::int` })
    .from(s.answers)
    .where(and(eq(s.answers.projectId, projectId), gte(s.answers.observedAt, since)))
    .groupBy(s.answers.platform);
  const rows = await db
    .select({ purpose: s.llmUsage.purpose, usd: sql<number>`coalesce(sum(${s.llmUsage.costUsd}),0)`, n: sql<number>`count(*)::int` })
    .from(s.llmUsage)
    .where(and(eq(s.llmUsage.projectId, projectId), gte(s.llmUsage.createdAt, since)))
    .groupBy(s.llmUsage.purpose);
  const byLabel = new Map<string, { usd: number; calls: number }>();
  for (const r of rows) {
    const label = PURPOSE_LABEL[r.purpose] ?? r.purpose;
    const cur = byLabel.get(label) ?? { usd: 0, calls: 0 };
    byLabel.set(label, { usd: cur.usd + Number(r.usd), calls: cur.calls + Number(r.n) });
  }
  const lines = [...collect.map((c) => ({ label: `${platformInfo(c.platform).label} answers`, usd: Number(c.usd), calls: Number(c.n) })), ...[...byLabel.entries()].map(([label, v]) => ({ label, ...v }))].sort((a, b) => b.usd - a.usd);
  return { days, lines, total: lines.reduce((t, l) => t + l.usd, 0) };
}
