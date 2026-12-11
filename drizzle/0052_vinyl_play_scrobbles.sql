-- Which scrobbles make up a vinyl play beyond its album rule (ADR 0082). 'attached' adds a
-- scrobble Last.fm filed under another album or none; 'excluded' takes out one the album
-- rule pulled in. `scrobbles` is never edited, and is deliberately not a foreign key: the
-- snapshot columns let a play show a scrobble that has left the archive.
CREATE TABLE "vinyl_play_scrobbles" (
	"play_id" uuid NOT NULL,
	"scrobble_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"played_at" timestamp with time zone NOT NULL,
	"track_name" text NOT NULL,
	"artist_name" text NOT NULL,
	"album_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vinyl_play_scrobbles_play_id_scrobble_id_pk" PRIMARY KEY("play_id","scrobble_id"),
	CONSTRAINT "vinyl_play_scrobbles_kind_check" CHECK ("vinyl_play_scrobbles"."kind" IN ('attached', 'excluded'))
);
--> statement-breakpoint
ALTER TABLE "vinyl_play_scrobbles" ADD CONSTRAINT "vinyl_play_scrobbles_play_id_vinyl_plays_id_fk" FOREIGN KEY ("play_id") REFERENCES "public"."vinyl_plays"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "vinyl_play_scrobbles_attached_once_idx" ON "vinyl_play_scrobbles" USING btree ("scrobble_id") WHERE "vinyl_play_scrobbles"."kind" = 'attached';
--> statement-breakpoint
CREATE INDEX "vinyl_play_scrobbles_scrobble_idx" ON "vinyl_play_scrobbles" USING btree ("scrobble_id");
