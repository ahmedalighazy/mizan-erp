CREATE SCHEMA "sample_a";
--> statement-breakpoint
CREATE SCHEMA "sample_b";
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sample_a"."items" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sample_b"."widgets" (
	"id" serial PRIMARY KEY NOT NULL,
	"label" text NOT NULL
);
