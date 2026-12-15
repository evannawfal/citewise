-- Drafts and plan history stored the product's own work under an old label
UPDATE "content_revisions" SET "source" = 'vayl' WHERE "source" = 'jam';--> statement-breakpoint
UPDATE "action_events" SET "actor" = 'vayl' WHERE "actor" = 'jam';
