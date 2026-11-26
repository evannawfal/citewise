import { NextResponse, type NextRequest } from "next/server";
import { handleWebhook } from "@/lib/billing";

// Stripe webhook: subscription state, renewals (credit resets) and top-ups.
export async function POST(req: NextRequest) {
  const raw = await req.text();
  try {
    const type = await handleWebhook(raw, req.headers.get("stripe-signature"));
    return NextResponse.json({ received: true, type });
  } catch (e) {
    console.warn("[billing] webhook rejected:", (e as Error).message);
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
