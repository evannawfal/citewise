import type { PlatformId } from "@/db/schema";

export type ProviderCitation = { url: string; title?: string | null; start?: number | null; end?: number | null };

export type ProviderResult = {
  text: string;
  citations: ProviderCitation[];
  // null when the provider gives no signal either way
  searchPerformed: boolean | null;
  model: string;
  inputTokens?: number | null;
  outputTokens?: number | null;
  costUsd?: number | null;
  raw: unknown;
};

export type CollectOptions = {
  locale: string;
  market: string;
  model?: string;
  // Scans someone is waiting on can pay for a faster queue
  urgent?: boolean;
};

export interface ProviderAdapter {
  id: PlatformId;
  defaultModel(): string;
  collect(prompt: string, opts: CollectOptions): Promise<ProviderResult>;
  // Queue-based providers: submit returns a task id, and poll returns the
  // result once it is ready (null while the task is still running).
  submit?(prompt: string, opts: CollectOptions): Promise<{ taskId: string; costUsd: number | null }>;
  poll?(taskId: string): Promise<ProviderResult | null>;
  pollDelayMs?(opts: CollectOptions): number;
  maxWaitMs?(opts: CollectOptions): number;
}

// Errors the worker should not retry (bad key, unsupported request).
export class PermanentProviderError extends Error {}
