import fc from 'fast-check';
import Money from '../../../../openMarket/domain/money/Money';
import Quantity from '../../../../openMarket/domain/money/Quantity';
import InvalidMoneyError from '../../../../openMarket/domain/money/InvalidMoneyError';
import {describeProperty} from '../../support/propertyConfig';
import {
  LINE_PRICE_MAX_CENTS,
  LINE_QUANTITY_MAX_MILLI,
  cents,
  exactMinorText,
  linePriceCents,
  lineQuantityMilli
} from '../../support/arbitraries';

/**
 * Money is an integer number of cents. Totals add those cents.
 * `fromEuros` parses decimal text. It does not multiply a float.
 * `times` rounds half away from zero on `priceCents * qtyMilli / 1000`.
 * A negative price or quantity is the exact mirror of the positive line.
 * A non-negative line stays within half a cent of the exact product.
 */
describeProperty('Money properties', () => {
  it('adds cents with no float drift', () => {
    fc.assert(fc.property(cents(), cents(), (left, right) => {
      const sum = Money.fromEuros(exactMinorText(left, 100))
        .plus(Money.fromEuros(exactMinorText(right, 100)));
      return sum.cents === left + right && sum.equals(Money.ofCents(left + right));
    }), {examples: [[10, 20], [0, 0], [-10, 30]]});
  });

  it('addition is commutative', () => {
    fc.assert(fc.property(cents(), cents(), (left, right) => {
      const a = Money.ofCents(left);
      const b = Money.ofCents(right);
      return a.plus(b).equals(b.plus(a));
    }));
  });

  it('addition is associative', () => {
    fc.assert(fc.property(cents(), cents(), cents(), (left, middle, right) => {
      const a = Money.ofCents(left);
      const b = Money.ofCents(middle);
      const c = Money.ofCents(right);
      return a.plus(b).plus(c).equals(a.plus(b.plus(c)));
    }));
  });

  it('zero is the identity and ofCents keeps the integer', () => {
    fc.assert(fc.property(cents(), value => {
      const amount = Money.ofCents(value);
      return amount.cents === value
        && amount.plus(Money.ofCents(0)).equals(amount)
        && amount.equals(Money.ofCents(value));
    }));
  });

  it('parses an exact cent text back to those cents', () => {
    fc.assert(fc.property(cents(), value => {
      return Money.fromEuros(exactMinorText(value, 100)).cents === value;
    }));
  });

  it('displays euros that parse back to the same cents', () => {
    fc.assert(fc.property(cents(), value => {
      return Money.fromEuros(Money.ofCents(value).toEuros()).cents === value;
    }));
  });

  it('prices a line within half a cent of the exact product', () => {
    fc.assert(fc.property(linePriceCents(), lineQuantityMilli(), (price, qty) => {
      const line = Money.ofCents(price).times(Quantity.ofMilli(qty)).cents;
      return Math.abs(line * 1000 - price * qty) <= 500;
    }), {examples: [[1850, 350], [90, 3000], [0, 0], [1, 1]]});
  });

  it('rounds a line half-up', () => {
    fc.assert(fc.property(linePriceCents(), lineQuantityMilli(), (price, qty) => {
      const product = price * qty;
      const quotient = Math.floor(product / 1000);
      const remainder = product % 1000;
      const expected = remainder * 2 >= 1000 ? quotient + 1 : quotient;
      return Money.ofCents(price).times(Quantity.ofMilli(qty)).cents === expected;
    }));
  });

  // property: domain
  it('prices a negative line as the mirror of the positive line', () => {
    const price = fc.integer({min: -LINE_PRICE_MAX_CENTS, max: LINE_PRICE_MAX_CENTS});
    const qty = fc.integer({min: -LINE_QUANTITY_MAX_MILLI, max: LINE_QUANTITY_MAX_MILLI});
    fc.assert(fc.property(price, qty, (cents, milli) => {
      const positive = Money.ofCents(Math.abs(cents)).times(Quantity.ofMilli(Math.abs(milli))).cents;
      const signed = Money.ofCents(cents).times(Quantity.ofMilli(milli)).cents;
      const sameSign = (cents < 0) === (milli < 0);
      const expected = cents === 0 || milli === 0 ? 0 : (sameSign ? positive : -positive);
      return signed === expected && Math.abs(signed * 1000 - cents * milli) <= 500;
    }), {examples: [[1850, -350], [-1850, 350], [-1850, -350], [1850, 350]]});
  });

  it('rejects a cent amount that is not an integer', () => {
    const notAnIntegerCent = fc.oneof(
      fc.double({noInteger: true, noNaN: true, noDefaultInfinity: true, min: -1e6, max: 1e6}),
      fc.constant(NaN),
      fc.constant(Infinity),
      fc.constant(-Infinity)
    );
    fc.assert(fc.property(notAnIntegerCent, value => {
      try {
        Money.ofCents(value);
        return false;
      } catch (error) {
        return error instanceof InvalidMoneyError;
      }
    }));
  });
});
