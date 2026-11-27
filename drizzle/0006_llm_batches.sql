CREATE TABLE "llm_batch_items" (
	"id" text PRIMARY KEY NOT NULL,
	"purpose" text NOT NULL,
	"project_id" text NOT NULL,
	"ref_id" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"batch_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "llm_batches" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"provider_batch_id" text NOT NULL,
	"purpose" text NOT NULL,
	"model" text NOT NULL,
	"status" text DEFAULT 'submitted' NOT NULL,
	"item_count" integer NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "llm_batch_items" ADD CONSTRAINT "llm_batch_items_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "llm_batch_items_open" ON "llm_batch_items" USING btree ("batch_id","purpose");