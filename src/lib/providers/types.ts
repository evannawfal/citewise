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
  // Whether to use the queue; yes unless the provider says otherwise
  queueEnabled?(): boolean;
  pollDelayMs?(opts: CollectOptions): number;
  maxWaitMs?(opts: CollectOptions): number;
  // Submit a new task when one outlasts maxWaitMs, instead of giving up
  replaceStale?: boolean;
}

// Errors the worker should not retry (bad key, unsupported request).
export class PermanentProviderError extends Error {}

// The vendor refused the account, not the question: a bad key, no balance or
// a suspended account. Every other call to that vendor would fail the same way.
export class VendorAccountError extends PermanentProviderError {}

// A queued task that ended without an answer. Polling it again cannot help,
// but a new task might.
export class TaskFailedError extends Error {}

// Worth trying again, but not for a while: the vendor refuses the same request
// when it comes back too soon.
export class RetryLaterError extends Error {}
