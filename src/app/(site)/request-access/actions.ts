"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { requestAccess } from "@/lib/access";
import { clientIp, rateLimit } from "@/lib/api/http";

const Input = z.object({
  name: z.string().trim().min(1, "Enter your name.").max(120, "Keep the name under 120 characters."),
  email: z.email("Enter a valid work email.").max(200, "Enter a valid work email."),
  website: z
    .string()
    .trim()
    .max(200, "Enter the address of your home page.")
    .regex(/^(https?:\/\/)?[^\s/.]+(\.[^\s/.]+)+(\/\S*)?$/i, "Enter your website, for example yourcompany.com."),
  note: z.string().trim().max(1000, "Keep the note under 1,000 characters."),
});

export type AccessState = { sent?: string; errors?: Record<string, string>; values?: Record<string, string> } | null;

export async function requestAccessAction(_: AccessState, fd: FormData): Promise<AccessState> {
  const values = Object.fromEntries(["name", "email", "website", "note"].map((k) => [k, String(fd.get(k) ?? "").trim()]));
  const parsed = Input.safeParse(values);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const i of parsed.error.issues) errors[String(i.path[0])] ??= i.message;
    return { errors, values };
  }
  const limit = await rateLimit(`access:${clientIp(await headers())}`, "public", 600);
  if (!limit.ok) return { errors: { form: "Too many requests from this connection. Try again in ten minutes." }, values };
  try {
    await requestAccess(parsed.data);
  } catch (e) {
    console.error("[access] request not saved:", (e as Error).message);
    return { errors: { form: "Your request was not saved. Try again in a minute." }, values };
  }
  return { sent: parsed.data.email };
}
