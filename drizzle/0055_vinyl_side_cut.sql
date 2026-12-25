-- What a cut did to a queued track, so undoing the start that cut it can put it back (ADR 0094).
ALTER TABLE "vinyl_side_queue" ADD COLUMN "cut_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "vinyl_side_queue" ADD COLUMN "uncut_duration_s" integer;
