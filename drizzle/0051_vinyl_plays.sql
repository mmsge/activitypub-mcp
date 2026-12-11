-- One row per play of a record on the turntable (ADR 0079). A side table next to
-- `scrobbles`, which stays a faithful mirror of Last.fm (ADR 0030).
CREATE TABLE "vinyl_plays" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"artist_name" text NOT NULL,
	"album_name" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"source" text NOT NULL,
	"side" text,
	"tekaren_record_copy_id" integer,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vinyl_plays_source_check" CHECK ("vinyl_plays"."source" IN ('scrobble_match', 'nfc', 'manual')),
	CONSTRAINT "vinyl_plays_ended_after_started" CHECK ("vinyl_plays"."ended_at" IS NULL OR "vinyl_plays"."ended_at" >= "vinyl_plays"."started_at")
);
--> statement-breakpoint
CREATE INDEX "vinyl_plays_started_idx" ON "vinyl_plays" USING btree ("started_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "vinyl_plays_dedupe_idx" ON "vinyl_plays" USING btree ("artist_name","album_name","started_at");
