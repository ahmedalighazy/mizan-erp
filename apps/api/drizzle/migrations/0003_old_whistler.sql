CREATE SCHEMA "m18_gl";
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "m18_gl"."accounts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"legal_entity_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text,
	"type" text NOT NULL,
	"parent_code" text,
	"is_control" boolean DEFAULT false NOT NULL,
	"currency_mode" text DEFAULT 'any' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "m18_gl"."journal_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"legal_entity_id" uuid NOT NULL,
	"branch_id" uuid,
	"source_type" text NOT NULL,
	"source_id" text NOT NULL,
	"event" text NOT NULL,
	"posting_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "m18_gl"."journal_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"journal_entry_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"side" text NOT NULL,
	"amount" numeric(19, 4) NOT NULL,
	"line_number" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "m18_gl"."periods" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"legal_entity_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"period_number" integer NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "m18_gl"."journal_lines" ADD CONSTRAINT "journal_lines_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "m18_gl"."journal_entries"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "m18_gl"."journal_lines" ADD CONSTRAINT "journal_lines_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "m18_gl"."accounts"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "accounts_entity_code_unique" ON "m18_gl"."accounts" USING btree ("legal_entity_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "journal_entries_idempotency_unique" ON "m18_gl"."journal_entries" USING btree ("legal_entity_id","source_type","source_id","event");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "journal_lines_entry_line_unique" ON "m18_gl"."journal_lines" USING btree ("journal_entry_id","line_number");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "periods_entity_year_period_unique" ON "m18_gl"."periods" USING btree ("legal_entity_id","year","period_number");