import { eq } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { id } from "@/lib/ids";
import { RECIPES, nextRunAt } from "@/lib/workflows";

// Sample outreach, social and workflow data for the sample workspace, so
// those screens show something without any keys. Every name is invented
// (.example domains) and the project is labelled sample data everywhere.

const DAY = 86_400_000;

export async function seedDemoExtras(projectId: string, workspaceId: string) {
  const db = await getDb();
  const now = Date.now();

  // Social: threads in the category, some of them cited by the sample answers
  const posts: (typeof s.socialPosts.$inferInsert)[] = [
    { platform: "reddit", community: "r/freelance", title: "Which invoicing app do you use for international clients?", text: "Switching from spreadsheets. Most of my clients pay in EUR and I keep losing money on conversion. Fernbill or Harborpay? Anything else worth a look?", intent: "asking_for_recommendation", relevance: 0.95, citedByAi: 6, mentionsCompetitors: ["Fernbill", "Harborpay"], engagement: { score: 214, comments: 87 }, ageDays: 2 },
    { platform: "reddit", community: "r/smallbusiness", title: "Late payments are killing my cash flow", text: "Three clients are 60+ days late. Does any invoicing tool actually chase them for you, or do I need to do it by hand?", intent: "asking_for_recommendation", relevance: 0.9, citedByAi: 3, mentionsCompetitors: [], engagement: { score: 96, comments: 41 }, ageDays: 4 },
    { platform: "hackernews", community: "Hacker News", title: "Ask HN: What do you use for invoicing as a contractor?", text: "Looking for something with an API and ACH. Quillstack seems built for agencies.", intent: "asking_for_recommendation", relevance: 0.85, citedByAi: 0, mentionsCompetitors: ["Quillstack"], engagement: { score: 132, comments: 118 }, ageDays: 6 },
    { platform: "reddit", community: "r/graphic_design", title: "Ledgerline vs Pennywell for a solo designer?", text: "Pennywell is free but I keep hitting the invoice limit. Is Ledgerline worth paying for?", intent: "comparison", relevance: 0.92, citedByAi: 2, mentionsBrand: true, mentionsCompetitors: ["Pennywell"], engagement: { score: 41, comments: 23 }, ageDays: 1 },
    { platform: "youtube", community: "YouTube", title: "I tried 5 invoicing apps as a freelancer (honest review)", text: "Comparing Fernbill, Tidemark, Pennywell, Harborpay and Quillstack on fees, templates and reminders.", intent: "discussion", relevance: 0.8, citedByAi: 1, mentionsCompetitors: ["Fernbill", "Tidemark", "Pennywell", "Harborpay", "Quillstack"], engagement: { views: 48200, likes: 1900 }, ageDays: 9 },
    { platform: "reddit", community: "r/freelance", title: "Quarterly taxes as a new freelancer, what do you track?", text: "Not asking about apps, just what categories you keep.", intent: "discussion", relevance: 0.5, citedByAi: 0, mentionsCompetitors: [], engagement: { score: 58, comments: 30 }, ageDays: 3 },
  ].map((p, i) => {
    const { ageDays, ...rest } = p as typeof p & { ageDays: number };
    return { id: id("soc"), projectId, externalId: `sample${i}`, url: rest.platform === "reddit" ? `https://www.reddit.com/r/freelance/comments/sample${i}/` : rest.platform === "hackernews" ? `https://news.ycombinator.com/item?id=${4000000 + i}` : `https://www.youtube.com/watch?v=sample${i}`, author: `sample_user_${i}`, publishedAt: new Date(now - ageDays * DAY), matchedTerms: ["Ledgerline"], sentiment: "neutral" as const, ...rest } as typeof s.socialPosts.$inferInsert;
  });
  const [mon] = await db.insert(s.socialMonitors).values({ id: id("mon"), projectId, name: "Brand and competitors", terms: ["Ledgerline", "Fernbill", "Harborpay", "invoicing app"], platforms: ["reddit", "hackernews", "youtube"], lastRunAt: new Date(now - 2 * 3_600_000) }).returning();
  await db.insert(s.socialPosts).values(posts.map((p) => ({ ...p, monitorId: mon.id })));

  // Outreach: sample contacts and a campaign with drafts waiting for review
  const people = [
    { firstName: "Maya", lastName: "Okafor", company: "The Freelance Brief", domain: "thefreelancebrief.example", title: "Editor", emailStatus: "valid" as const },
    { firstName: "Tom", lastName: "Reyes", company: "Small Studio", domain: "smallstudio.example", title: "Content lead", emailStatus: "valid" as const },
    { firstName: "Ines", lastName: "Varga", company: "Worktools", domain: "worktools.example", title: "Reviews editor", emailStatus: "catch_all" as const },
  ];
  const contactIds: string[] = [];
  for (const p of people) {
    const cid = id("con");
    contactIds.push(cid);
    await db.insert(s.contacts).values({ id: cid, workspaceId, email: `${p.firstName.toLowerCase()}@${p.domain}`, ...p, tags: ["sample"], source: "lead_search", verifiedAt: new Date(now - DAY) }).onConflictDoNothing();
  }
  const cmpId = id("cmp");
  await db.insert(s.campaigns).values({ id: cmpId, projectId, name: "Best invoicing apps roundups", goal: "Get Ledgerline considered for the 2026 roundups of invoicing apps for freelancers", followUpDays: 5, status: "draft" });
  await db.insert(s.outreachMessages).values(
    people.map((p, i) => ({
      id: id("out"),
      campaignId: cmpId,
      contactId: contactIds[i],
      status: "draft" as const,
      subject: `${p.company}'s invoicing roundup`,
      body: `Hi ${p.firstName},\n\nYour roundup of invoicing apps for freelancers comes up when people ask ChatGPT which tool to pick, so it shapes a lot of decisions.\n\nLedgerline might be worth a look for the next update: card and ACH payments are built in, and late-payment reminders go out on their own. Happy to set up an account so you can try it.\n\nThanks,\nSam`,
    })),
  );

  // Workflows: the progression loop with a baseline run and a later one
  const r = RECIPES.find((x) => x.id === "geo_loop")!;
  const steps = r.steps();
  const wfId = id("wfl");
  await db.insert(s.workflows).values({ id: wfId, projectId, name: r.name, description: r.description, recipe: r.id, steps, schedule: r.schedule, timezone: "America/Vancouver", approvalMode: "first_run", nextRunAt: nextRunAt(r.schedule, "America/Vancouver"), lastRunAt: new Date(now - DAY), runCount: 2 });
  const summaries = (vis: number, num: number, den: number, delta: string) => [
    "Used the latest scan",
    `Visibility ${vis.toFixed(1)}% (${num}/${den})${delta}`,
    "Plan refreshed: 40 actions",
    "Drafting 2 pages",
    "Preparing 2 changes",
    "Sent 5 lines",
  ];
  const run = (ago: number, vis: number, num: number, den: number, delta: string) => ({
    id: id("wfr"),
    workflowId: wfId,
    projectId,
    trigger: "schedule" as const,
    status: "succeeded" as const,
    stepIndex: steps.length,
    results: steps.map((st, i) => ({ stepId: st.id, status: "succeeded" as const, summary: summaries(vis, num, den, delta)[i], ...(st.type === "measure" ? { output: { visibility: vis, visibilityNum: num, visibilityDen: den } } : {}), startedAt: new Date(now - ago).toISOString(), finishedAt: new Date(now - ago + 600_000).toISOString() })),
    startedAt: new Date(now - ago),
    finishedAt: new Date(now - ago + 1_800_000),
    createdAt: new Date(now - ago),
  });
  await db.insert(s.workflowRuns).values([run(8 * DAY, 41.2, 105, 255, ", baseline set"), run(DAY, 45.2, 123, 272, ", +4 pts since baseline")]);

  // A slideshow
  await db.insert(s.slideshows).values({
    id: id("sld"),
    projectId,
    topic: "How to get paid on time as a freelancer",
    hook: "Clients pay late because you let them",
    slides: [
      { heading: "Put the due date in the subject line", body: "Invoice 1042, due March 14. It sounds blunt and it works." },
      { heading: "Net 14, not net 30", body: "Shorter terms are normal for freelancers. Most clients never ask." },
      { heading: "Take cards and ACH", body: "Every extra step between the invoice and the payment adds days." },
      { heading: "Remind on day 1, 7 and 14", body: "Polite, short, automatic. Ledgerline sends these for you." },
    ],
    caption: "Four habits that cut late payments. Which one do you skip?",
    hashtags: ["#freelance", "#invoicing", "#smallbusiness"],
  });

  await db.update(s.projects).set({ focus: null }).where(eq(s.projects.id, projectId));
}
