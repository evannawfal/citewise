DROP TABLE "ask_messages" CASCADE;--> statement-breakpoint
ALTER TABLE "llm_usage" ADD COLUMN "thread_id" text;