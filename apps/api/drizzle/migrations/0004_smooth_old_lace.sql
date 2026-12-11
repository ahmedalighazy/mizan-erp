CREATE TABLE IF NOT EXISTS "m18_gl"."entry_number_counters" (
	"legal_entity_id" uuid NOT NULL,
	"fiscal_year" integer NOT NULL,
	"last_number" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "entry_number_counters_legal_entity_id_fiscal_year_pk" PRIMARY KEY("legal_entity_id","fiscal_year")
);
--> statement-breakpoint
ALTER TABLE "m18_gl"."accounts" ADD COLUMN "is_postable" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "m18_gl"."journal_entries" ADD COLUMN "fiscal_year" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "m18_gl"."journal_entries" ADD COLUMN "entry_number" integer;--> statement-breakpoint
ALTER TABLE "m18_gl"."journal_entries" ADD COLUMN "lines_hash" text NOT NULL;--> statement-breakpoint
ALTER TABLE "m18_gl"."journal_entries" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "m18_gl"."journal_entries" ADD COLUMN "created_by" text;--> statement-breakpoint
ALTER TABLE "m18_gl"."journal_entries" ADD COLUMN "reversal_of_entry_id" uuid;--> statement-breakpoint
ALTER TABLE "m18_gl"."journal_lines" ADD COLUMN "currency" text NOT NULL;--> statement-breakpoint
ALTER TABLE "m18_gl"."journal_lines" ADD COLUMN "amount_in_currency" numeric(19, 4) NOT NULL;--> statement-breakpoint
ALTER TABLE "m18_gl"."journal_lines" ADD COLUMN "fx_rate" numeric(19, 8) NOT NULL;--> statement-breakpoint
ALTER TABLE "m18_gl"."journal_lines" ADD COLUMN "branch_id" uuid;--> statement-breakpoint
ALTER TABLE "m18_gl"."journal_lines" ADD COLUMN "cost_center_id" uuid;--> statement-breakpoint
ALTER TABLE "m18_gl"."journal_lines" ADD COLUMN "party_type" text;--> statement-breakpoint
ALTER TABLE "m18_gl"."journal_lines" ADD COLUMN "party_id" uuid;--> statement-breakpoint
ALTER TABLE "m18_gl"."journal_lines" ADD COLUMN "shipment_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "journal_entries_entry_number_unique" ON "m18_gl"."journal_entries" USING btree ("legal_entity_id","fiscal_year","entry_number");--> statement-breakpoint
ALTER TABLE "m18_gl"."journal_lines" ADD CONSTRAINT "journal_lines_side_check" CHECK ("journal_lines"."side" in ('debit', 'credit'));--> statement-breakpoint
ALTER TABLE "m18_gl"."journal_lines" ADD CONSTRAINT "journal_lines_amount_positive" CHECK ("journal_lines"."amount" > 0);--> statement-breakpoint
ALTER TABLE "m18_gl"."journal_lines" ADD CONSTRAINT "journal_lines_amount_in_currency_positive" CHECK ("journal_lines"."amount_in_currency" > 0);