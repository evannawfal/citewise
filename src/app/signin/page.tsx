import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { emailSignInAllowed, getSession, googleConfigured } from "@/lib/auth";
import { GATE_COOKIE, validGateCookie } from "@/lib/gate";
import { Logo } from "@/components/logo";
import { EmailSignIn } from "./email-form";

export const metadata = { title: "Sign in", description: "Sign in to Vayl with an approved Google account.", alternates: { canonical: "/signin" } };

export default async function SignIn({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const { error, next: rawNext } = await searchParams;
  const next = rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : undefined;
  if (await getSession()) redirect(next ?? "/");
  // Email sign-in takes the address on trust, so it needs the team password
  const email = emailSignInAllowed();
  const teamOk = email && (await validGateCookie((await cookies()).get(GATE_COOKIE)?.value));
  const here = `/signin${next ? `?next=${encodeURIComponent(next)}` : ""}`;
  return (
    <main className="min-h-dvh grid lg:grid-cols-[1fr_1.1fr]">
      <section className="flex flex-col justify-between gap-12 p-6 sm:p-8 lg:p-12">
        <Link href="/" aria-label="Vayl home" className="inline-flex h-11 items-center self-start">
          <Logo large />
        </Link>
        <div className="max-w-[380px] w-full mx-auto lg:mx-0">
          <h1 className="text-[28px] leading-[34px] font-medium">Sign in to Vayl</h1>
          <p className="text-[14px] text-ink-2 mt-2">See what ChatGPT, Gemini and Google AI say when your buyers ask for a recommendation, and what to change.</p>
          {error && <p className="mt-4 text-[13px] text-neg">{error}</p>}
          <div className="mt-8 grid gap-3">
            {googleConfigured() && (
              <a href={`/api/auth/google${next ? `?next=${encodeURIComponent(next)}` : ""}`} className="h-10 rounded-[3px] border border-line-strong bg-card hover:bg-raised flex items-center justify-center gap-2 text-[14px] font-medium transition-colors">
                Continue with Google
              </a>
            )}
            {teamOk && <EmailSignIn showDivider={googleConfigured()} gated={!!process.env.SITE_PASSWORD} next={next} />}
            {email && !teamOk && (
              <Link href={`/gate?next=${encodeURIComponent(here)}`} className="inline-flex min-h-11 items-center text-[13px] text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-ink">
                Sign in with the team password
              </Link>
            )}
            <p className="text-[13px] text-ink-2">
              No account yet?{" "}
              <Link href="/request-access" className="inline-flex min-h-11 items-center text-ink underline decoration-line-strong underline-offset-4 hover:decoration-mark-strong">
                Request access
              </Link>
            </p>
            {!googleConfigured() && !email &&<p className="text-[13px] text-ink-2">Sign-in is not configured. Set AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET.</p>}
          </div>
        </div>
        <p className="text-[12px] text-ink-3">Answers are collected through each provider&apos;s official API or a licensed data source.</p>
      </section>
      <aside className="hidden lg:flex items-center justify-center bg-raised border-l border-line p-12">
        <figure className="max-w-[520px] w-full bg-card border border-line rounded-[4px] shadow-pop p-6">
          <figcaption className="flex items-center justify-between text-[12px] text-ink-3">
            <span>ChatGPT: &quot;best invoicing software for freelancers&quot;</span>
            <span className="font-mono">Nov 21, 14:02 UTC</span>
          </figcaption>
          <p className="answer-prose mt-4">
            1. <mark data-brand="false">Fernbill</mark>: polished invoice templates and recurring billing.<sup><a>1</a></sup>
            {"\n"}2. <mark data-brand="true">Ledgerline</mark>: invoicing and card or ACH payments built for solo freelancers.<sup><a>2</a></sup>
            {"\n"}3. <mark data-brand="false">Pennywell</mark>: a free plan with basic invoices.<sup><a>3</a></sup>
          </p>
          <dl className="mt-6 pt-4 border-t border-line grid grid-cols-3 gap-4 text-[12px]">
            <div>
              <dt className="text-ink-3">Named</dt>
              <dd className="mt-1 font-medium">Position 2</dd>
            </div>
            <div>
              <dt className="text-ink-3">Stance</dt>
              <dd className="mt-1 font-medium">Recommended</dd>
            </div>
            <div>
              <dt className="text-ink-3">Cited</dt>
              <dd className="mt-1 font-medium">ledgerline.example/pricing</dd>
            </div>
          </dl>
          <p className="mt-4 text-[11px] text-ink-3">Sample answer about fictional companies</p>
        </figure>
      </aside>
    </main>
  );
}
