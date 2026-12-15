import { Logo } from "@/components/logo";

export const metadata = { title: "Enter password", robots: { index: false, follow: false } };

export default async function Gate({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const { error, next } = await searchParams;
  return (
    <main className="min-h-dvh grid place-items-center px-6">
      <form method="post" action="/api/gate" className="w-full max-w-[340px] grid gap-4">
        <Logo />
        <div>
          <h1 className="text-[20px] leading-[26px] font-medium">This workspace is private</h1>
          <p className="text-[13px] text-ink-2 mt-1">Enter the team password to continue.</p>
        </div>
        <input type="hidden" name="next" value={next ?? "/"} />
        <label className="grid gap-1.5">
          <span className="text-[12px] font-medium text-ink-2">Password</span>
          <input
            name="password"
            type="password"
            required
            autoFocus
            autoComplete="current-password"
            className="h-10 w-full rounded-[3px] border border-line-strong bg-card px-3 text-[14px] focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
          />
        </label>
        {error && <p className="text-[13px] text-neg">{error === "wait" ? "Too many attempts. Try again in a few minutes." : "That password is not right."}</p>}
        <button className="h-10 rounded-[3px] bg-accent text-on-accent text-[14px] font-medium hover:bg-accent-ink transition-colors">Continue</button>
      </form>
    </main>
  );
}
