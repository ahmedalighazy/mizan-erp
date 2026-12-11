import { Money } from './money';

/**
 * Numeric column precision convention (CLAUDE.md: "Money = numeric, never
 * float"). Every Drizzle `numeric(precision, scale)` column in the schema
 * must use one of these three scales — never an ad hoc one.
 *
 * Quantities/unit costs and FX rates carry more decimal places than money
 * itself because they get multiplied or divided repeatedly before the
 * result becomes money (e.g. a landed-cost unit cost, or a receipt quantity
 * times an FX rate); rounding those early would drift the ledger over many
 * postings. Money is only rounded to 2 decimals, half-up, at the one place
 * CLAUDE.md allows it: a printed document or report TOTAL — never inside
 * the ledger itself. See `roundForDocumentTotal` below.
 */
export const NUMERIC_PRECISION = {
  /** Money stored in documents and the ledger (JournalLine, amounts owed, ...). */
  money: { precision: 19, scale: 4 } as const,
  /** Quantities and unit costs (StockMove, ItemCost, ...). */
  quantity: { precision: 19, scale: 6 } as const,
  /** FX rates (ExchangeRate, ...). */
  fxRate: { precision: 19, scale: 8 } as const,
} as const;

/**
 * The ONLY place a money amount should be rounded to 2 decimals (half-up):
 * a document's or report's printed TOTAL line. Never call this on a value
 * before posting it to the ledger — post the full numeric(19,4) precision
 * instead, so repeated postings don't accumulate rounding drift.
 */
export function roundForDocumentTotal(amount: Money): Money {
  return amount.round(2);
}
