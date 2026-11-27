"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { useRouter } from "next/navigation";
import { Check, Loader2 } from "lucide-react";

const cx = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(" ");

const variants = {
  primary: "bg-accent text-white hover:bg-accent-ink",
  secondary: "bg-card text-ink border border-line-strong hover:bg-raised shadow-[0_1px_0_rgba(27,27,24,0.04)]",
  ghost: "text-ink-2 hover:bg-raised hover:text-ink",
  danger: "bg-card text-neg border border-line-strong hover:bg-neg-soft",
};

export function SubmitButton({
  children,
  pendingText,
  variant = "secondary",
  size = "md",
  className,
  disabled,
  title,
  name,
  value,
  confirm,
  formAction,
}: {
  formAction?: (fd: FormData) => void | Promise<void>;
  children: ReactNode;
  pendingText?: string;
  variant?: keyof typeof variants;
  size?: "sm" | "md";
  className?: string;
  disabled?: boolean;
  title?: string;
  name?: string;
  value?: string;
  confirm?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      name={name}
      value={value}
      title={title}
      formAction={formAction}
      disabled={disabled || pending}
      aria-busy={pending}
      onClick={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-[6px] font-medium whitespace-nowrap transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.98] disabled:opacity-60 disabled:pointer-events-none",
        size === "sm" ? "h-7 px-2.5 text-[12px]" : "h-8 px-3 text-[13px]",
        variants[variant],
        className,
      )}
    >
      {pending && <Loader2 className="size-3.5 animate-spin" strokeWidth={1.5} aria-hidden />}
      {pending && pendingText ? pendingText : children}
    </button>
  );
}

export function CopyButton({ text, label = "Copy", size = "md", variant = "secondary" }: { text: string; label?: string; size?: "sm" | "md"; variant?: keyof typeof variants }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1600);
      }}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-[6px] font-medium whitespace-nowrap transition-[background-color,color,transform] duration-150 active:scale-[0.98]",
        size === "sm" ? "h-7 px-2.5 text-[12px]" : "h-8 px-3 text-[13px]",
        variants[variant],
      )}
    >
      {done && <Check className="size-3.5" strokeWidth={1.5} aria-hidden />}
      {done ? "Copied" : label}
    </button>
  );
}

// Refresh server data while background work (a scan, research, a draft) runs.
export function AutoRefresh({ active, everyMs = 4000 }: { active: boolean; everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => router.refresh(), everyMs);
    return () => clearInterval(t);
  }, [active, everyMs, router]);
  return null;
}

export function ConfirmForm({ action, children, message, className }: { action: (fd: FormData) => void | Promise<void>; children: ReactNode; message: string; className?: string }) {
  return (
    <form
      action={action}
      className={className}
      onSubmit={(e) => {
        if (!window.confirm(message)) e.preventDefault();
      }}
    >
      {children}
    </form>
  );
}
