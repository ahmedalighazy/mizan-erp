CREATE SCHEMA "m15_items";
--> statement-breakpoint
CREATE SCHEMA "m16_inventory";
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "m15_items"."items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text,
	"type" text NOT NULL,
	"base_uom" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "m16_inventory"."cost_adjustments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"legal_entity_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"amount" numeric(19, 4) NOT NULL,
	"on_hand_share" numeric(19, 4) NOT NULL,
	"sold_share" numeric(19, 4) NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "m16_inventory"."item_costs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"legal_entity_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"qty_on_hand" numeric(19, 6) DEFAULT '0' NOT NULL,
	"total_value" numeric(19, 4) DEFAULT '0' NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "m16_inventory"."stock_balances" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"legal_entity_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"qty_on_hand" numeric(19, 6) DEFAULT '0' NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "m16_inventory"."stock_movements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"legal_entity_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"type" text NOT NULL,
	"qty" numeric(19, 6) NOT NULL,
	"unit_cost" numeric(19, 6) NOT NULL,
	"value" numeric(19, 4) NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text NOT NULL,
	"movement_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_movements_qty_positive" CHECK ("stock_movements"."qty" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "items_tenant_code_unique" ON "m15_items"."items" USING btree ("tenant_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "cost_adjustments_idempotency_unique" ON "m16_inventory"."cost_adjustments" USING btree ("legal_entity_id","source_type","source_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "item_costs_entity_item_unique" ON "m16_inventory"."item_costs" USING btree ("legal_entity_id","item_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "stock_balances_location_item_unique" ON "m16_inventory"."stock_balances" USING btree ("location_id","item_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "stock_movements_idempotency_unique" ON "m16_inventory"."stock_movements" USING btree ("legal_entity_id","source_type","source_id");