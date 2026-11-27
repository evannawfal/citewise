CREATE TABLE "other_mentions" (
	"id" text PRIMARY KEY NOT NULL,
	"answer_id" text NOT NULL,
	"project_id" text NOT NULL,
	"competitor_id" text NOT NULL,
	"name" text NOT NULL,
	"char_start" integer,
	"list_rank" integer,
	"analyzer_version" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brands" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "prompt_suggestions" ADD COLUMN "scope" text DEFAULT 'niche' NOT NULL;--> statement-breakpoint
ALTER TABLE "prompt_suggestions" ADD COLUMN "keyword" text;--> statement-breakpoint
ALTER TABLE "prompts" ADD COLUMN "scope" text DEFAULT 'niche' NOT NULL;--> statement-breakpoint
ALTER TABLE "prompts" ADD COLUMN "demand_keyword" text;--> statement-breakpoint
ALTER TABLE "prompts" ADD COLUMN "demand" integer;--> statement-breakpoint
ALTER TABLE "prompts" ADD COLUMN "demand_source" text;--> statement-breakpoint
ALTER TABLE "prompts" ADD COLUMN "demand_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "other_mentions" ADD CONSTRAINT "other_mentions_answer_id_answers_id_fk" FOREIGN KEY ("answer_id") REFERENCES "public"."answers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "other_mentions" ADD CONSTRAINT "other_mentions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "other_mentions" ADD CONSTRAINT "other_mentions_competitor_id_competitors_id_fk" FOREIGN KEY ("competitor_id") REFERENCES "public"."competitors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "other_mentions_answer" ON "other_mentions" USING btree ("answer_id");--> statement-breakpoint
CREATE INDEX "other_mentions_project" ON "other_mentions" USING btree ("project_id","competitor_id");