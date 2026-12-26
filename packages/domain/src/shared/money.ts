/**
 * Immutable Money value object stored internally as integer cents (bigint)
 * to guarantee exact arithmetic compatible with PostgreSQL DECIMAL(15,2).
 */
export class Money {
  private readonly cents: bigint;

  private constructor(cents: bigint) {
    this.cents = cents;
  }

  static zero(): Money {
    return new Money(0n);
  }

  static fromCents(cents: bigint | number): Money {
    if (typeof cents === 'number') {
      if (!Number.isInteger(cents)) {
        throw new Error(`Money.fromCents exige número inteiro, recebido: ${cents}`);
      }
      return new Money(BigInt(cents));
    }
    return new Money(cents);
  }

  static fromDecimal(value: string | number): Money {
    const raw = typeof value === 'number' ? value.toFixed(2) : value.trim();
    const match = /^(-?)(\d+)(?:\.(\d{1,}))?$/.exec(raw);
    if (!match) {
      throw new Error(`Valor monetário inválido: "${raw}"`);
    }
    const sign = match[1] === '-' ? -1n : 1n;
    const whole = BigInt(match[2] ?? '0');
    const fracRaw = match[3] ?? '';
    const fracPadded = (fracRaw + '00').slice(0, 2);
    let cents = whole * 100n + BigInt(fracPadded);

    // Round half-up if more than 2 decimals were supplied
    if (fracRaw.length > 2) {
      const thirdDigit = Number(fracRaw[2]);
      if (thirdDigit >= 5) {
        cents += 1n;
      }
    }
    return new Money(sign * cents);
  }

  get inCents(): bigint {
    return this.cents;
  }

  toDecimalString(): string {
    const abs = this.cents < 0n ? -this.cents : this.cents;
    const whole = abs / 100n;
    const frac = (abs % 100n).toString().padStart(2, '0');
    return `${this.cents < 0n ? '-' : ''}${whole}.${frac}`;
  }

  toNumber(): number {
    return Number(this.cents) / 100;
  }

  add(other: Money): Money {
    return new Money(this.cents + other.cents);
  }

  subtract(other: Money): Money {
    return new Money(this.cents - other.cents);
  }

  multiplyRatio(numerator: bigint | number, denominator: bigint | number): Money {
    const num = BigInt(numerator);
    const den = BigInt(denominator);
    if (den === 0n) {
      throw new Error('Divisão por zero em cálculo monetário.');
    }
    const product = this.cents * num;
    const absProduct = product < 0n ? -product : product;
    const absDen = den < 0n ? -den : den;
    let quotient = absProduct / absDen;
    const remainder = absProduct % absDen;
    // Half-up rounding
    if (remainder * 2n >= absDen) {
      quotient += 1n;
    }
    const negative = (product < 0n) !== (den < 0n);
    return new Money(negative ? -quotient : quotient);
  }

  divideBy(divisor: bigint | number): Money {
    return this.multiplyRatio(1n, divisor);
  }

  isNegative(): boolean {
    return this.cents < 0n;
  }

  isZero(): boolean {
    return this.cents === 0n;
  }

  isPositive(): boolean {
    return this.cents > 0n;
  }

  greaterThan(other: Money): boolean {
    return this.cents > other.cents;
  }

  greaterThanOrEqual(other: Money): boolean {
    return this.cents >= other.cents;
  }

  lessThan(other: Money): boolean {
    return this.cents < other.cents;
  }

  lessThanOrEqual(other: Money): boolean {
    return this.cents <= other.cents;
  }

  equals(other: Money): boolean {
    return this.cents === other.cents;
  }
}
