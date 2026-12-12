import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Money, type MoneyInput } from '@mizan/shared';
import { and, eq, sql } from 'drizzle-orm';
import { currentDb, runInTransaction } from '../../db/context';
import { OrgService } from '../m01-org';
import { GlService } from '../m18-gl';
import { costAdjustments, itemCosts, stockBalances, stockMovements } from './db/schema';

export type StockMovementType = 'receive' | 'issue';

export interface StockBalance {
  id: string;
  tenantId: string;
  legalEntityId: string;
  locationId: string;
  itemId: string;
  qtyOnHand: string;
}

export interface ItemCost {
  id: string;
  tenantId: string;
  legalEntityId: string;
  itemId: string;
  qtyOnHand: string;
  totalValue: string;
}

export interface StockMovement {
  id: string;
  tenantId: string;
  legalEntityId: string;
  locationId: string;
  itemId: string;
  type: StockMovementType;
  qty: string;
  unitCost: string;
  value: string;
  sourceType: string;
  sourceId: string;
  movementDate: string;
}

export interface CostAdjustment {
  id: string;
  tenantId: string;
  legalEntityId: string;
  itemId: string;
  amount: string;
  onHandShare: string;
  soldShare: string;
  sourceType: string;
  sourceId: string;
}

export interface ReceiveStockInput {
  tenantId: string;
  legalEntityId: string;
  locationId: string;
  itemId: string;
  qty: MoneyInput;
  unitCost: MoneyInput;
  sourceType: string;
  sourceId: string;
  /** YYYY-MM-DD */
  movementDate: string;
}

export interface IssueStockInput {
  tenantId: string;
  legalEntityId: string;
  locationId: string;
  itemId: string;
  qty: MoneyInput;
  sourceType: string;
  sourceId: string;
  /** YYYY-MM-DD */
  movementDate: string;
}

export interface AdjustCostInput {
  tenantId: string;
  legalEntityId: string;
  itemId: string;
  amount: MoneyInput;
  /** The quantity (out of the original receipt) still on hand vs. already sold — see splitCostAdjustment. */
  onHandQty: MoneyInput;
  soldQty: MoneyInput;
  sourceType: string;
  sourceId: string;
  /** YYYY-MM-DD */
  postingDate: string;
}

export interface ReconciliationResult {
  movesMatchBalances: boolean;
  balanceMismatches: Array<{ locationId: string; itemId: string; netFromMoves: string; stockBalance: string }>;
  valuationMatchesGl: boolean;
  totalValuation: Money;
  glInventoryBalance: Money;
}

/**
 * M16's public service — the single writer of stock movements and their
 * derived balances (CLAUDE.md rule #2). Three invariants from spec M16:
 * (1) every quantity change is a posted StockMovement, balances are only
 * ever derived from it; (2) valuation is a moving weighted average PER
 * ITEM AT THE LEGAL-ENTITY LEVEL (D-04), quantities are per location; (3)
 * total stock valuation must equal the GL's account 1301 balance.
 */
@Injectable()
export class InventoryService {
  constructor(
    private readonly gl: GlService,
    private readonly org: OrgService,
  ) {}

  // -------------------------------------------------------------- locking

  /**
   * Ensure-then-lock: a FOR UPDATE select locks nothing if no row exists
   * yet, so an idempotent zero-balance row is created first (safe to race
   * — ON CONFLICT DO NOTHING), then locked. Every caller that touches both
   * stockBalances and itemCosts MUST lock stockBalances first (this fixed,
   * global order is what actually prevents a two-table deadlock).
   */
  private async lockStockBalance(
    tenantId: string,
    legalEntityId: string,
    locationId: string,
    itemId: string,
  ): Promise<StockBalance> {
    await currentDb()
      .insert(stockBalances)
      .values({ id: randomUUID(), tenantId, legalEntityId, locationId, itemId, qtyOnHand: '0' })
      .onConflictDoNothing({ target: [stockBalances.locationId, stockBalances.itemId] });
    const [row] = await currentDb()
      .select()
      .from(stockBalances)
      .where(and(eq(stockBalances.locationId, locationId), eq(stockBalances.itemId, itemId)))
      .for('update');
    return row as StockBalance;
  }

  private async lockItemCost(tenantId: string, legalEntityId: string, itemId: string): Promise<ItemCost> {
    await currentDb()
      .insert(itemCosts)
      .values({ id: randomUUID(), tenantId, legalEntityId, itemId, qtyOnHand: '0', totalValue: '0' })
      .onConflictDoNothing({ target: [itemCosts.legalEntityId, itemCosts.itemId] });
    const [row] = await currentDb()
      .select()
      .from(itemCosts)
      .where(and(eq(itemCosts.legalEntityId, legalEntityId), eq(itemCosts.itemId, itemId)))
      .for('update');
    return row as ItemCost;
  }

  // -------------------------------------------------------------- queries

  async getStockBalance(locationId: string, itemId: string): Promise<Money> {
    const [row] = await currentDb()
      .select()
      .from(stockBalances)
      .where(and(eq(stockBalances.locationId, locationId), eq(stockBalances.itemId, itemId)));
    return row ? Money.of((row as StockBalance).qtyOnHand) : Money.zero();
  }

  async getItemCost(legalEntityId: string, itemId: string): Promise<{ qtyOnHand: Money; totalValue: Money; averageCost: Money }> {
    const [row] = await currentDb()
      .select()
      .from(itemCosts)
      .where(and(eq(itemCosts.legalEntityId, legalEntityId), eq(itemCosts.itemId, itemId)));
    if (!row) {
      return { qtyOnHand: Money.zero(), totalValue: Money.zero(), averageCost: Money.zero() };
    }
    const cost = row as ItemCost;
    const qtyOnHand = Money.of(cost.qtyOnHand);
    const totalValue = Money.of(cost.totalValue);
    const averageCost = qtyOnHand.isZero() ? Money.zero() : totalValue.divide(qtyOnHand.toString());
    return { qtyOnHand, totalValue, averageCost };
  }

  private async getMovementBySource(legalEntityId: string, sourceType: string, sourceId: string): Promise<StockMovement | null> {
    const [row] = await currentDb()
      .select()
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.legalEntityId, legalEntityId),
          eq(stockMovements.sourceType, sourceType),
          eq(stockMovements.sourceId, sourceId),
        ),
      );
    return (row as StockMovement) ?? null;
  }

  private async getCostAdjustmentBySource(legalEntityId: string, sourceType: string, sourceId: string): Promise<CostAdjustment | null> {
    const [row] = await currentDb()
      .select()
      .from(costAdjustments)
      .where(
        and(
          eq(costAdjustments.legalEntityId, legalEntityId),
          eq(costAdjustments.sourceType, sourceType),
          eq(costAdjustments.sourceId, sourceId),
        ),
      );
    return (row as CostAdjustment) ?? null;
  }

  // --------------------------------------------------------------- moves

  /**
   * Receives `qty` of `itemId` into `locationId` at `unitCost`, raising
   * both the location's balance and the entity's moving-average cost, and
   * posts the matching GL event — all inside ONE transaction.
   */
  async receiveStock(input: ReceiveStockInput): Promise<StockMovement> {
    return runInTransaction(async () => {
      const balance = await this.lockStockBalance(input.tenantId, input.legalEntityId, input.locationId, input.itemId);
      const cost = await this.lockItemCost(input.tenantId, input.legalEntityId, input.itemId);

      const qty = Money.of(input.qty);
      if (!qty.isPositive()) {
        throw new Error('receiveStock: qty must be positive.');
      }
      const unitCost = Money.of(input.unitCost);
      const value = qty.multiply(unitCost.toString()).round(4);

      const [inserted] = await currentDb()
        .insert(stockMovements)
        .values({
          id: randomUUID(),
          tenantId: input.tenantId,
          legalEntityId: input.legalEntityId,
          locationId: input.locationId,
          itemId: input.itemId,
          type: 'receive',
          qty: qty.toFixed(6),
          unitCost: unitCost.toFixed(6),
          value: value.toFixed(4),
          sourceType: input.sourceType,
          sourceId: input.sourceId,
          movementDate: input.movementDate,
        })
        .onConflictDoNothing({ target: [stockMovements.legalEntityId, stockMovements.sourceType, stockMovements.sourceId] })
        .returning();

      // Idempotent resubmit — the first call already applied the balance
      // mutation and GL posting, so this one must do nothing further.
      if (!inserted) {
        const existing = await this.getMovementBySource(input.legalEntityId, input.sourceType, input.sourceId);
        if (!existing) {
          throw new Error(`receiveStock "${input.sourceType}/${input.sourceId}" conflicted but no existing movement was found.`);
        }
        return existing;
      }

      await currentDb()
        .update(stockBalances)
        .set({ qtyOnHand: Money.of(balance.qtyOnHand).add(qty).toFixed(6) })
        .where(eq(stockBalances.id, balance.id));
      await currentDb()
        .update(itemCosts)
        .set({
          qtyOnHand: Money.of(cost.qtyOnHand).add(qty).toFixed(6),
          totalValue: Money.of(cost.totalValue).add(value).toFixed(4),
        })
        .where(eq(itemCosts.id, cost.id));

      await this.gl.post({
        tenantId: input.tenantId,
        legalEntityId: input.legalEntityId,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        event: 'purchase.grn.posted',
        postingDate: input.movementDate,
        payload: { value: value.toFixed(4) },
      });

      return inserted as StockMovement;
    });
  }

  /**
   * Issues `qty` of `itemId` from `locationId` at the entity's CURRENT
   * moving-average cost, lowering both the location's balance and the
   * entity's average-cost pool, and posts the matching GL event — all
   * inside ONE transaction. Rejects a resulting negative location balance
   * unless the location allows it.
   */
  async issueStock(input: IssueStockInput): Promise<StockMovement> {
    return runInTransaction(async () => {
      const balance = await this.lockStockBalance(input.tenantId, input.legalEntityId, input.locationId, input.itemId);
      const cost = await this.lockItemCost(input.tenantId, input.legalEntityId, input.itemId);

      const qty = Money.of(input.qty);
      if (!qty.isPositive()) {
        throw new Error('issueStock: qty must be positive.');
      }

      const entityQtyOnHand = Money.of(cost.qtyOnHand);
      if (entityQtyOnHand.isZero()) {
        throw new Error(`issueStock: item ${input.itemId} has no cost basis in this legal entity to issue from.`);
      }
      const average = Money.of(cost.totalValue).divide(entityQtyOnHand.toString());
      const issueValue = average.multiply(qty.toString()).round(4);

      const newLocationQty = Money.of(balance.qtyOnHand).subtract(qty);
      if (newLocationQty.isNegative()) {
        const location = await this.org.getLocationById(input.locationId);
        if (!location || !location.allowNegative) {
          throw new Error(
            `issueStock: issuing ${qty.toFixed(6)} of item ${input.itemId} from location ${input.locationId} would leave ` +
              `a negative balance (${newLocationQty.toFixed(6)}), and this location does not allow negative stock.`,
          );
        }
      }

      const [inserted] = await currentDb()
        .insert(stockMovements)
        .values({
          id: randomUUID(),
          tenantId: input.tenantId,
          legalEntityId: input.legalEntityId,
          locationId: input.locationId,
          itemId: input.itemId,
          type: 'issue',
          qty: qty.toFixed(6),
          unitCost: average.toFixed(6),
          value: issueValue.toFixed(4),
          sourceType: input.sourceType,
          sourceId: input.sourceId,
          movementDate: input.movementDate,
        })
        .onConflictDoNothing({ target: [stockMovements.legalEntityId, stockMovements.sourceType, stockMovements.sourceId] })
        .returning();

      if (!inserted) {
        const existing = await this.getMovementBySource(input.legalEntityId, input.sourceType, input.sourceId);
        if (!existing) {
          throw new Error(`issueStock "${input.sourceType}/${input.sourceId}" conflicted but no existing movement was found.`);
        }
        return existing;
      }

      await currentDb()
        .update(stockBalances)
        .set({ qtyOnHand: newLocationQty.toFixed(6) })
        .where(eq(stockBalances.id, balance.id));
      await currentDb()
        .update(itemCosts)
        .set({
          qtyOnHand: entityQtyOnHand.subtract(qty).toFixed(6),
          totalValue: Money.of(cost.totalValue).subtract(issueValue).toFixed(4),
        })
        .where(eq(itemCosts.id, cost.id));

      await this.gl.post({
        tenantId: input.tenantId,
        legalEntityId: input.legalEntityId,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        event: 'sales.delivery.posted',
        postingDate: input.movementDate,
        payload: { cost: issueValue.toFixed(4) },
      });

      return inserted as StockMovement;
    });
  }

  // ------------------------------------------------------- cost adjustment

  /**
   * Pure proportional-by-quantity split of a cost adjustment `amount`
   * between the quantity still on hand and the quantity already sold out
   * of the same original receipt. `sold_share` is computed as the
   * remainder (amount − on_hand_share) rather than its own
   * division, so the two shares always sum to exactly `amount` with no
   * rounding drift.
   */
  splitCostAdjustment(
    amount: MoneyInput,
    onHandQty: MoneyInput,
    soldQty: MoneyInput,
  ): { on_hand_share: Money; sold_share: Money } {
    const total = Money.of(amount);
    const onHand = Money.of(onHandQty);
    const sold = Money.of(soldQty);
    const totalQty = onHand.add(sold);
    if (totalQty.isZero()) {
      throw new Error('splitCostAdjustment: on-hand + sold quantity is zero — nothing to split against.');
    }
    const onHandShare = total.multiply(onHand.toString()).divide(totalQty.toString()).round(4);
    const soldShare = total.subtract(onHandShare);
    return { on_hand_share: onHandShare, sold_share: soldShare };
  }

  /**
   * Applies a cost adjustment (e.g. landed cost arriving after the goods
   * were already partly sold) to the entity's average-cost pool WITHOUT
   * touching quantity, splitting it between on-hand and already-sold
   * shares by `splitCostAdjustment`, and posts it via the EXISTING
   * purchase.landed_cost.posted GL rule (no posting_rules.yaml change
   * needed — it already has exactly this shape).
   */
  async adjustCost(input: AdjustCostInput): Promise<CostAdjustment> {
    return runInTransaction(async () => {
      const cost = await this.lockItemCost(input.tenantId, input.legalEntityId, input.itemId);

      const amount = Money.of(input.amount);
      const { on_hand_share, sold_share } = this.splitCostAdjustment(amount, input.onHandQty, input.soldQty);

      const [inserted] = await currentDb()
        .insert(costAdjustments)
        .values({
          id: randomUUID(),
          tenantId: input.tenantId,
          legalEntityId: input.legalEntityId,
          itemId: input.itemId,
          amount: amount.toFixed(4),
          onHandShare: on_hand_share.toFixed(4),
          soldShare: sold_share.toFixed(4),
          sourceType: input.sourceType,
          sourceId: input.sourceId,
        })
        .onConflictDoNothing({ target: [costAdjustments.legalEntityId, costAdjustments.sourceType, costAdjustments.sourceId] })
        .returning();

      if (!inserted) {
        const existing = await this.getCostAdjustmentBySource(input.legalEntityId, input.sourceType, input.sourceId);
        if (!existing) {
          throw new Error(`adjustCost "${input.sourceType}/${input.sourceId}" conflicted but no existing adjustment was found.`);
        }
        return existing;
      }

      await currentDb()
        .update(itemCosts)
        .set({ totalValue: Money.of(cost.totalValue).add(on_hand_share).toFixed(4) })
        .where(eq(itemCosts.id, cost.id));

      await this.gl.post({
        tenantId: input.tenantId,
        legalEntityId: input.legalEntityId,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        event: 'purchase.landed_cost.posted',
        postingDate: input.postingDate,
        payload: { on_hand_share: on_hand_share.toFixed(4), sold_share: sold_share.toFixed(4), total: amount.toFixed(4) },
      });

      return inserted as CostAdjustment;
    });
  }

  // --------------------------------------------------------- reconciliation

  /**
   * Spec M16 invariant: sum of moves = balances, and total valuation = the
   * GL's account 1301 balance. A mismatch is a critical defect.
   */
  async checkReconciliation(legalEntityId: string, inventoryAccountCode = '1301'): Promise<ReconciliationResult> {
    const movesByKey = await currentDb()
      .select({
        locationId: stockMovements.locationId,
        itemId: stockMovements.itemId,
        netQty: sql<string>`coalesce(sum(case when ${stockMovements.type} = 'receive' then ${stockMovements.qty} else -${stockMovements.qty} end), 0)`,
      })
      .from(stockMovements)
      .where(eq(stockMovements.legalEntityId, legalEntityId))
      .groupBy(stockMovements.locationId, stockMovements.itemId);

    const balanceRows = (await currentDb()
      .select()
      .from(stockBalances)
      .where(eq(stockBalances.legalEntityId, legalEntityId))) as StockBalance[];
    const balanceByKey = new Map(balanceRows.map((row) => [`${row.locationId}:${row.itemId}`, row.qtyOnHand]));

    const balanceMismatches: ReconciliationResult['balanceMismatches'] = [];
    for (const move of movesByKey) {
      const key = `${move.locationId}:${move.itemId}`;
      const balanceQty = balanceByKey.get(key) ?? '0';
      if (!Money.of(move.netQty).equals(balanceQty)) {
        balanceMismatches.push({ locationId: move.locationId, itemId: move.itemId, netFromMoves: move.netQty, stockBalance: balanceQty });
      }
    }

    const valuationRows = (await currentDb()
      .select()
      .from(itemCosts)
      .where(eq(itemCosts.legalEntityId, legalEntityId))) as ItemCost[];
    let totalValuation = Money.zero();
    for (const row of valuationRows) {
      totalValuation = totalValuation.add(row.totalValue);
    }

    const glInventoryBalance = await this.gl.getAccountBalance(legalEntityId, inventoryAccountCode);

    return {
      movesMatchBalances: balanceMismatches.length === 0,
      balanceMismatches,
      valuationMatchesGl: totalValuation.equals(glInventoryBalance),
      totalValuation,
      glInventoryBalance,
    };
  }
}
