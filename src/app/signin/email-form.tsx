"use client";

import { useActionState } from "react";
import { signInWithEmail } from "../actions";
import { SubmitButton } from "@/components/client";

export function EmailSignIn({ showDivider, gated = false, next }: { showDivider: boolean; gated?: boolean; next?: string }) {
  const [state, action] = useActionState(signInWithEmail, null);
  return (
    <form action={action} className="grid gap-3">
      {next && <input type="hidden" name="next" value={next} />}
      {showDivider && <p className="text-center text-[12px] text-ink-3">{gated ? "or with your team email" : "or, on a development server"}</p>}
      <label className="grid gap-1.5">
        <span className="text-[12px] font-medium text-ink-2">Work email</span>
        <input
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@company.com"
          className="h-10 w-full rounded-[3px] border border-line-strong bg-card px-3 text-[14px] placeholder:text-ink-3 focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
        />
      </label>
      {state?.error && <p className="text-[13px] text-neg">{state.error}</p>}
      <SubmitButton variant="primary" className="h-10 text-[14px]" pendingText="Signing in">
        Continue with email
      </SubmitButton>
      <p className="text-[12px] text-ink-3">
        {gated ? "Your email labels your work for the team. The team password protects this workspace." : "Development sign-in: no password, no email is sent. In production it needs ALLOW_EMAIL_SIGNIN=1 and a site password."}
      </p>
    </form>
  );
}
