import fc from 'fast-check';
import Quantity from '../../../../openMarket/domain/money/Quantity';
import InvalidMoneyError from '../../../../openMarket/domain/money/InvalidMoneyError';
import {describeProperty} from '../../support/propertyConfig';
import {exactMinorText, milli} from '../../support/arbitraries';

/**
 * Quantity is an integer number of milli-units. One unit is 1000.
 * `fromDecimal` parses decimal text. It does not multiply a float.
 */
describeProperty('Quantity properties', () => {
  it('adds milli-units with no float drift', () => {
    fc.assert(fc.property(milli(), milli(), (left, right) => {
      const sum = Quantity.fromDecimal(exactMinorText(left, 1000))
        .plus(Quantity.fromDecimal(exactMinorText(right, 1000)));
      return sum.milli === left + right && sum.equals(Quantity.ofMilli(left + right));
    }), {examples: [[100, 200], [0, 0], [-350, 350]]});
  });

  it('addition is commutative', () => {
    fc.assert(fc.property(milli(), milli(), (left, right) => {
      const a = Quantity.ofMilli(left);
      const b = Quantity.ofMilli(right);
      return a.plus(b).equals(b.plus(a));
    }));
  });

  it('addition is associative', () => {
    fc.assert(fc.property(milli(), milli(), milli(), (left, middle, right) => {
      const a = Quantity.ofMilli(left);
      const b = Quantity.ofMilli(middle);
      const c = Quantity.ofMilli(right);
      return a.plus(b).plus(c).equals(a.plus(b.plus(c)));
    }));
  });

  it('zero is the identity and ofMilli keeps the integer', () => {
    fc.assert(fc.property(milli(), value => {
      const quantity = Quantity.ofMilli(value);
      return quantity.milli === value
        && quantity.plus(Quantity.ofMilli(0)).equals(quantity)
        && quantity.equals(Quantity.ofMilli(value));
    }));
  });

  it('parses an exact milli-unit text back to those milli-units', () => {
    fc.assert(fc.property(milli(), value => {
      return Quantity.fromDecimal(exactMinorText(value, 1000)).milli === value;
    }));
  });

  it('displays units that parse back to the same milli-units', () => {
    fc.assert(fc.property(milli(), value => {
      return Quantity.fromDecimal(Quantity.ofMilli(value).units).milli === value;
    }));
  });

  it('rejects a milli-unit amount that is not an integer', () => {
    const notAnInteger = fc.oneof(
      fc.double({noInteger: true, noNaN: true, noDefaultInfinity: true, min: -1e6, max: 1e6}),
      fc.constant(NaN),
      fc.constant(Infinity),
      fc.constant(-Infinity)
    );
    fc.assert(fc.property(notAnInteger, value => {
      try {
        Quantity.ofMilli(value);
        return false;
      } catch (error) {
        return error instanceof InvalidMoneyError;
      }
    }));
  });
});
