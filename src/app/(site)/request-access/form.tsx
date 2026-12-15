"use client";

import { useActionState } from "react";
import { requestAccessAction } from "./actions";

const field =
  "mt-2 w-full rounded-[2px] border border-line-strong bg-card px-3 text-[16px] text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none focus:ring-2 focus:ring-mark-strong/50 aria-[invalid=true]:border-neg";

const FIELDS = [
  { name: "name", label: "Name", type: "text", autoComplete: "name", placeholder: undefined },
  { name: "email", label: "Work email", type: "email", autoComplete: "email", placeholder: "you@yourcompany.com" },
  { name: "website", label: "Company website", type: "text", autoComplete: "url", placeholder: "yourcompany.com" },
];

export function RequestForm() {
  const [state, action, pending] = useActionState(requestAccessAction, null);
  if (state?.sent) {
    return (
      <div role="status">
        <h2 className="text-[28px] font-medium leading-[34px] tracking-[-0.025em]">Request received</h2>
        <p className="mt-3 max-w-[44ch] text-[17px] leading-[26px] text-ink-2">
          We will review it. Once it is approved, sign in with Google using <span className="break-all text-ink">{state.sent}</span>.
        </p>
      </div>
    );
  }
  return (
    <form action={action} noValidate className="grid gap-6">
      {FIELDS.map((f) => {
        const err = state?.errors?.[f.name];
        return (
          <div key={f.name}>
            <label htmlFor={f.name} className="text-[15px] font-medium">
              {f.label}
            </label>
            <input
              id={f.name}
              name={f.name}
              type={f.type}
              required
              autoComplete={f.autoComplete}
              placeholder={f.placeholder}
              defaultValue={state?.values?.[f.name]}
              aria-invalid={!!err}
              aria-describedby={err ? `${f.name}-error` : undefined}
              className={`${field} h-12`}
            />
            {err && (
              <p id={`${f.name}-error`} className="mt-2 text-[14px] text-neg">
                {err}
              </p>
            )}
          </div>
        );
      })}
      <div>
        <label htmlFor="note" className="text-[15px] font-medium">
          What do you want to find out? <span className="font-normal text-ink-3">Optional</span>
        </label>
        <textarea id="note" name="note" rows={4} maxLength={1000} defaultValue={state?.values?.note} className={`${field} py-3 leading-[24px]`} />
      </div>
      {state?.errors?.form && (
        <p role="alert" className="text-[15px] text-neg">
          {state.errors.form}
        </p>
      )}
      <button disabled={pending} className="h-12 rounded-[2px] bg-accent px-6 text-[16px] text-on-accent transition-colors duration-150 hover:bg-accent-ink disabled:opacity-60 sm:justify-self-start">
        {pending ? "Sending" : "Request access"}
      </button>
    </form>
  );
}
