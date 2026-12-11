import { describe, expect, it } from 'vitest';
import { Money } from './money';

describe('Money', () => {
  it('0.1 + 0.2 equals 0.3 exactly (no float drift)', () => {
    const sum = Money.of('0.1').add('0.2');
    expect(sum.equals('0.3')).toBe(true);
    expect(sum.toString()).toBe('0.3');
    expect(sum.toFixed(2)).toBe('0.30');
  });

  it('is immutable: operations return a new Money, original unchanged', () => {
    const a = Money.of('10');
    const b = a.add('5');
    expect(a.toString()).toBe('10');
    expect(b.toString()).toBe('15');
  });

  it('rounds to 2 decimals half-up', () => {
    expect(Money.of('1.005').round(2).toFixed(2)).toBe('1.01');
    expect(Money.of('1.004').round(2).toFixed(2)).toBe('1.00');
    expect(Money.of('2.675').round(2).toFixed(2)).toBe('2.68');
  });

  it('rounds negative values half-up (away from zero, as in accounting)', () => {
    expect(Money.of('-1.005').round(2).toFixed(2)).toBe('-1.01');
  });

  it('supports the landed-cost split from FLOW-10 (960,000 + 96,000) x 14%', () => {
    const base = Money.of('960000').add('96000');
    const vat = base.multiply('0.14');
    expect(vat.toString()).toBe('147840');
  });

  it('compares and detects sign', () => {
    expect(Money.of('5').compareTo('3')).toBeGreaterThan(0);
    expect(Money.of('-1').isNegative()).toBe(true);
    expect(Money.zero().isZero()).toBe(true);
  });

  it('rejects division by zero', () => {
    expect(() => Money.of('10').divide(0)).toThrow(/division by zero/);
  });

  it('accepts a safe-integer number', () => {
    expect(Money.of(100).toString()).toBe('100');
    expect(Money.of(0).toString()).toBe('0');
    expect(Money.of(Number.MAX_SAFE_INTEGER).toString()).toBe(String(Number.MAX_SAFE_INTEGER));
  });

  it('rejects a non-integer number — decimals must be passed as a string', () => {
    expect(() => Money.of(0.1)).toThrow(/safe integer/);
    expect(() => Money.of(1.5)).toThrow(/safe integer/);
  });

  it('rejects a number outside the safe-integer range', () => {
    expect(() => Money.of(Number.MAX_SAFE_INTEGER + 2)).toThrow(/safe integer/);
  });

  it('rejects non-finite numbers', () => {
    expect(() => Money.of(Number.NaN)).toThrow();
    expect(() => Money.of(Number.POSITIVE_INFINITY)).toThrow();
  });
});
