import Stripe from "stripe";
import { eq } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { PlanConfig } from "@/db/schema";
import * as credits from "@/lib/credits";
import { quote, TOPUP_PACKS, CADENCE_LABEL } from "@/lib/plans";
import { appUrl } from "@/lib/notify";

// Billing runs on Stripe Checkout and the customer portal. Prices are not
// set up in the Stripe dashboard: each checkout carries the quoted monthly
// price for the plan chosen (prompts, cadence, engines, credits), the same
// way the pricing calculator builds it. Without STRIPE_SECRET_KEY billing is
// off and the plan only sets limits.

export const billingConfigured = () => !!process.env.STRIPE_SECRET_KEY;

let client: Stripe | undefined;
const stripe = () => (client ??= new Stripe(process.env.STRIPE_SECRET_KEY!));

export class PlanInactiveError extends Error {
  constructor(public cause_: string) {
    super(cause_ === "trial_ended" ? "The free trial has ended. Choose a plan to keep working; your data is kept and readable." : "The plan has ended. Resume it to keep working; your data is kept and readable.");
  }
}

export type PlanState = {
  status: "trialing" | "active" | "lapsed";
  trialEndsAt: Date | null;
  accessUntil: Date | null;
  lapseCause: "trial_ended" | "plan_ended" | "payment_failed" | null;
  plan: PlanConfig;
  enforced: boolean;
};

export async function planState(workspaceId: string): Promise<PlanState> {
  const db = await getDb();
  const [w] = await db.select().from(s.workspaces).where(eq(s.workspaces.id, workspaceId));
  const now = Date.now();
  let status = w.billingStatus;
  let lapseCause = w.lapseCause ?? null;
  if (status === "trialing" && w.trialEndsAt && w.trialEndsAt.getTime() < now) {
    status = "lapsed";
    lapseCause = "trial_ended";
  }
  if (status === "lapsed" && w.accessUntil && w.accessUntil.getTime() > now) status = "active";
  return { status, trialEndsAt: w.trialEndsAt, accessUntil: w.accessUntil, lapseCause, plan: w.plan, enforced: billingConfigured() };
}

// Writes that spend money (scans, research, drafts) need a live plan once
// billing is on. Reads always work, so a lapsed workspace keeps its history.
export async function requireActivePlan(workspaceId: string) {
  const st = await planState(workspaceId);
  if (st.enforced && st.status === "lapsed") throw new PlanInactiveError(st.lapseCause ?? "plan_ended");
}

async function customerFor(workspaceId: string, email: string) {
  const db = await getDb();
  const [w] = await db.select().from(s.workspaces).where(eq(s.workspaces.id, workspaceId));
  if (w.stripeCustomerId) return w.stripeCustomerId;
  const c = await stripe().customers.create({ email, name: w.name, metadata: { workspaceId } });
  await db.update(s.workspaces).set({ stripeCustomerId: c.id }).where(eq(s.workspaces.id, workspaceId));
  return c.id;
}

export async function startCheckout(workspaceId: string, email: string, plan: PlanConfig, returnPath: string) {
  const db = await getDb();
  const [w] = await db.select().from(s.workspaces).where(eq(s.workspaces.id, workspaceId));
  const q = quote({ promptCap: plan.promptCap, cadence: plan.cadence, platformCount: 6, credits: plan.monthlyCredits, claude: plan.claudeAddon });
  const customer = await customerFor(workspaceId, email);
  // A first-time workspace gets the rest of its trial; returning ones pay now
  const trialDays = w.trialEndsAt && !w.stripeSubscriptionId ? Math.max(0, Math.ceil((w.trialEndsAt.getTime() - Date.now()) / 86_400_000)) : 0;
  const session = await stripe().checkout.sessions.create({
    mode: "subscription",
    customer,
    client_reference_id: workspaceId,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: (q.monthly + q.claudeMonthly) * 100,
          recurring: { interval: "month" },
          product_data: { name: `Citewise: ${plan.promptCap} prompts, ${CADENCE_LABEL[plan.cadence].toLowerCase()}, ${plan.monthlyCredits.toLocaleString()} credits${plan.claudeAddon ? ", Claude add-on" : ""}` },
        },
      },
    ],
    subscription_data: { ...(trialDays > 0 ? { trial_period_days: trialDays } : {}), metadata: { workspaceId, plan: JSON.stringify(plan) } },
    metadata: { workspaceId, kind: "plan", plan: JSON.stringify(plan) },
    success_url: appUrl(`${returnPath}?ok=${encodeURIComponent("Plan updated")}`),
    cancel_url: appUrl(returnPath),
  });
  return session.url!;
}

export async function startTopup(workspaceId: string, email: string, pack: number, returnPath: string) {
  const p = TOPUP_PACKS.find((x) => x.credits === pack);
  if (!p) throw new Error("Unknown credit pack");
  const customer = await customerFor(workspaceId, email);
  const session = await stripe().checkout.sessions.create({
    mode: "payment",
    customer,
    client_reference_id: workspaceId,
    line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: p.usd * 100, product_data: { name: `${p.credits.toLocaleString()} work credits (never expire)` } } }],
    metadata: { workspaceId, kind: "topup", credits: String(p.credits) },
    success_url: appUrl(`${returnPath}?ok=${encodeURIComponent(`${p.credits.toLocaleString()} credits added`)}`),
    cancel_url: appUrl(returnPath),
  });
  return session.url!;
}

export async function portalUrl(workspaceId: string, returnPath: string) {
  const db = await getDb();
  const [w] = await db.select().from(s.workspaces).where(eq(s.workspaces.id, workspaceId));
  if (!w.stripeCustomerId) throw new Error("This workspace has no billing account yet. Choose a plan first.");
  const p = await stripe().billingPortal.sessions.create({ customer: w.stripeCustomerId, return_url: appUrl(returnPath) });
  return p.url;
}

const STATUS: Record<string, "trialing" | "active" | "lapsed"> = { trialing: "trialing", active: "active", past_due: "active", incomplete: "lapsed", incomplete_expired: "lapsed", canceled: "lapsed", unpaid: "lapsed", paused: "lapsed" };

async function applySubscription(sub: Stripe.Subscription) {
  const db = await getDb();
  const workspaceId = sub.metadata.workspaceId;
  if (!workspaceId) return;
  const status = STATUS[sub.status] ?? "lapsed";
  const periodEnd = sub.items.data[0]?.current_period_end;
  const plan = sub.metadata.plan ? (JSON.parse(sub.metadata.plan) as PlanConfig) : null;
  await db
    .update(s.workspaces)
    .set({
      billingStatus: status,
      stripeSubscriptionId: sub.id,
      lapseCause: status === "lapsed" ? (sub.status === "unpaid" ? "payment_failed" : "plan_ended") : null,
      accessUntil: periodEnd ? new Date(periodEnd * 1000) : null,
      ...(plan ? { plan } : {}),
    })
    .where(eq(s.workspaces.id, workspaceId));
}

// Stripe webhooks. Every handler is idempotent: Stripe retries deliveries.
export async function handleWebhook(rawBody: string, signature: string | null) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !signature) throw new Error("Webhook signing secret or signature missing");
  const event = stripe().webhooks.constructEvent(rawBody, signature, secret);
  const db = await getDb();
  switch (event.type) {
    case "checkout.session.completed": {
      const cs = event.data.object;
      const workspaceId = cs.metadata?.workspaceId;
      if (!workspaceId) break;
      if (cs.metadata?.kind === "topup" && cs.payment_status === "paid") {
        const existing = await db.select({ id: s.creditLedger.id }).from(s.creditLedger).where(eq(s.creditLedger.refId, cs.id));
        if (!existing.length) {
          const n = Number(cs.metadata.credits);
          await db.insert(s.creditLedger).values({ id: `crd_${cs.id.slice(-14)}`, workspaceId, delta: n, kind: "topup", bucket: "purchased", description: `Bought ${n.toLocaleString()} credits`, refId: cs.id, operation: "topup" });
        }
      }
      if (cs.mode === "subscription" && typeof cs.subscription === "string") await applySubscription(await stripe().subscriptions.retrieve(cs.subscription));
      break;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      await applySubscription(event.data.object);
      break;
    case "invoice.paid": {
      const inv = event.data.object;
      // A paid renewal starts a new credit cycle
      if (inv.billing_reason === "subscription_cycle") {
        const [w] = await db.select().from(s.workspaces).where(eq(s.workspaces.stripeCustomerId, String(inv.customer)));
        if (w) await credits.resetAllowance(w.id, w.plan.monthlyCredits);
      }
      break;
    }
    case "invoice.payment_failed": {
      const inv = event.data.object;
      const [w] = await db.select().from(s.workspaces).where(eq(s.workspaces.stripeCustomerId, String(inv.customer)));
      if (w) {
        const { notify } = await import("@/lib/notify");
        await notify({ workspaceId: w.id, category: "error", eventType: "billing.payment_failed", title: "A payment failed", message: "Update the card in billing to keep scans and drafts running.", href: "/workspace/billing" });
      }
      break;
    }
  }
  return event.type;
}
