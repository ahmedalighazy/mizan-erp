import Decimal from 'decimal.js';

// Money never touches a JS float. Every value lives as a Decimal built from a
// string (or integer), and every arithmetic result stays a Decimal until it
// is written out as a string (for a `numeric` column) or a fixed-point string
// (for display). CLAUDE.md rule #2: "Money = numeric, never float."
Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export type MoneyInput = Money | string | number;

export class Money {
  private readonly value: Decimal;

  private constructor(value: Decimal) {
    this.value = value;
  }

  static of(input: MoneyInput): Money {
    if (input instanceof Money) return new Money(input.value);
    if (typeof input === 'number') {
      // A JS number can only exactly represent a limited range of integers;
      // anything else (0.1, 1e21, NaN, Infinity) risks the exact float
      // precision loss this class exists to avoid. Decimal values must come
      // in as a string (e.g. "12.50"), which Decimal.js parses exactly.
      if (!Number.isSafeInteger(input)) {
        throw new Error(
          `Money.of only accepts a safe integer as a number (got ${input}). ` +
            'Pass a string instead for any decimal or out-of-range value (e.g. "12.50").',
        );
      }
    }
    return new Money(new Decimal(input));
  }

  static zero(): Money {
    return new Money(new Decimal(0));
  }

  add(other: MoneyInput): Money {
    return new Money(this.value.plus(Money.of(other).value));
  }

  subtract(other: MoneyInput): Money {
    return new Money(this.value.minus(Money.of(other).value));
  }

  multiply(factor: string | number): Money {
    return new Money(this.value.times(factor));
  }

  divide(divisor: string | number): Money {
    if (new Decimal(divisor).isZero()) {
      throw new Error('Money.divide: division by zero');
    }
    return new Money(this.value.dividedBy(divisor));
  }

  negate(): Money {
    return new Money(this.value.negated());
  }

  isZero(): boolean {
    return this.value.isZero();
  }

  isNegative(): boolean {
    return this.value.isNegative();
  }

  isPositive(): boolean {
    return this.value.isPositive() && !this.value.isZero();
  }

  compareTo(other: MoneyInput): number {
    return this.value.comparedTo(Money.of(other).value);
  }

  equals(other: MoneyInput): boolean {
    return this.compareTo(other) === 0;
  }

  /** Round to `decimalPlaces` using half-up rounding (ties away from zero). */
  round(decimalPlaces: number): Money {
    return new Money(this.value.toDecimalPlaces(decimalPlaces, Decimal.ROUND_HALF_UP));
  }

  toFixed(decimalPlaces: number): string {
    return this.value.toFixed(decimalPlaces, Decimal.ROUND_HALF_UP);
  }

  /** Exact textual value, suitable for a PostgreSQL `numeric` column. */
  toString(): string {
    return this.value.toString();
  }

  /** For display only. Never feed the result back into money arithmetic. */
  toNumber(): number {
    return this.value.toNumber();
  }
}
