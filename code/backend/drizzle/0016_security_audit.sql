ALTER TABLE "audit_events" ADD COLUMN "ip_address" text;
--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "user_agent" text;
--> statement-breakpoint
CREATE INDEX "audit_created_idx" ON "audit_events" USING btree ("created_at");
