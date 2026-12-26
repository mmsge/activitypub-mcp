-- When a new stylus was fitted on the turntable (ADR 0098).
CREATE TABLE "vinyl_styli" (
	"id" serial PRIMARY KEY NOT NULL,
	"fitted_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "vinyl_styli_fitted_idx" ON "vinyl_styli" USING btree ("fitted_at");
