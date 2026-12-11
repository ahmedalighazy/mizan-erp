import { describe, expect, it } from 'vitest';
import { Money } from './money';
import { NUMERIC_PRECISION, roundForDocumentTotal } from './precision';

describe('numeric precision convention', () => {
  it('defines the three scales the schema convention requires', () => {
    expect(NUMERIC_PRECISION.money).toEqual({ precision: 19, scale: 4 });
    expect(NUMERIC_PRECISION.quantity).toEqual({ precision: 19, scale: 6 });
    expect(NUMERIC_PRECISION.fxRate).toEqual({ precision: 19, scale: 8 });
  });

  it('roundForDocumentTotal rounds to 2 decimals half-up, and only there', () => {
    expect(roundForDocumentTotal(Money.of('10.005')).toFixed(2)).toBe('10.01');
    expect(roundForDocumentTotal(Money.of('10.004')).toFixed(2)).toBe('10.00');
  });

  it('does not mutate the original (ledger) value — only the returned copy is rounded', () => {
    const ledgerAmount = Money.of('10.123456');
    const total = roundForDocumentTotal(ledgerAmount);
    expect(ledgerAmount.toString()).toBe('10.123456');
    expect(total.toFixed(2)).toBe('10.12');
  });
});
