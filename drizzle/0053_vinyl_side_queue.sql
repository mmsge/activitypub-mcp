-- A vinyl side started from chat or the phone page (ADR 0086): the play is logged at once
-- with source 'chat' or 'phone', and its tracks wait here until each has played out, then
-- go to Last.fm stamped with the time they started.
ALTER TABLE "vinyl_plays" DROP CONSTRAINT "vinyl_plays_source_check";
--> statement-breakpoint
ALTER TABLE "vinyl_plays" ADD CONSTRAINT "vinyl_plays_source_check" CHECK ("vinyl_plays"."source" IN ('scrobble_match', 'nfc', 'manual', 'chat', 'phone'));
--> statement-breakpoint
CREATE TABLE "vinyl_side_queue" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"play_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"track_number" text,
	"artist_name" text NOT NULL,
	"track_name" text NOT NULL,
	"album_name" text,
	"started_at" timestamp with time zone NOT NULL,
	"duration_s" integer NOT NULL,
	"length_source" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"ignored_code" integer,
	"last_error" text,
	"now_playing_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vinyl_side_queue_status_check" CHECK ("vinyl_side_queue"."status" IN ('queued', 'sent', 'ignored', 'duplicate', 'dropped', 'failed')),
	CONSTRAINT "vinyl_side_queue_length_source_check" CHECK ("vinyl_side_queue"."length_source" IN ('tekaren', 'lastfm', 'fallback')),
	CONSTRAINT "vinyl_side_queue_duration_check" CHECK ("vinyl_side_queue"."duration_s" > 0)
);
--> statement-breakpoint
ALTER TABLE "vinyl_side_queue" ADD CONSTRAINT "vinyl_side_queue_play_id_vinyl_plays_id_fk" FOREIGN KEY ("play_id") REFERENCES "public"."vinyl_plays"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "vinyl_side_queue_play_position_idx" ON "vinyl_side_queue" USING btree ("play_id","position");
--> statement-breakpoint
CREATE INDEX "vinyl_side_queue_due_idx" ON "vinyl_side_queue" USING btree ("started_at") WHERE "vinyl_side_queue"."status" = 'queued';
