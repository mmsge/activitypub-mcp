-- Records played on the turntable without being on the shelf (ADR 0095).
CREATE TABLE "vinyl_loose_records" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"artist" text,
	"year" integer,
	"cover_url" text,
	"format" text NOT NULL,
	"barcode" text,
	"tracks" jsonb NOT NULL,
	"add_body" jsonb NOT NULL,
	"record_copy_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "vinyl_loose_records_barcode_idx" ON "vinyl_loose_records" USING btree ("barcode");--> statement-breakpoint
ALTER TABLE "vinyl_plays" ADD COLUMN "loose_record_id" integer;--> statement-breakpoint
ALTER TABLE "vinyl_plays" ADD CONSTRAINT "vinyl_plays_loose_record_id_vinyl_loose_records_id_fk" FOREIGN KEY ("loose_record_id") REFERENCES "public"."vinyl_loose_records"("id") ON DELETE set null ON UPDATE no action;
