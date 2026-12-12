-- A compilation side scrobbles each track under its own artist and the album under «Various Artists» (ADR 0089).
ALTER TABLE "vinyl_side_queue" ADD COLUMN "album_artist" text;
