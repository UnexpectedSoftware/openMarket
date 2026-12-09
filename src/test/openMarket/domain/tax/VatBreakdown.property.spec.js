import fc from 'fast-check';
import VatBreakdown from '../../../../openMarket/domain/tax/VatBreakdown';
import {describeProperty} from '../../support/propertyConfig';
import {vatLines} from '../../support/arbitraries';

/**
 * Bases and quotas add up to the invoice total. The base is rounded half-up
 * once per rate, and grouping must not drop or double a cent.
 *
 * Amounts are non-negative. A negative gross rounds half toward positive
 * infinity, so it is not the mirror of the positive gross. That rule is
 * still open (docs/design/property-testing.md, decision 4). The observed
 * case is gross 24409132 cents at 21 percent: base 20172836, and base
 * -20172837 for the negated gross. Sign symmetry is not asserted here.
 */
describeProperty('VatBreakdown properties', () => {
  it('conserves cents for non-negative lines', () => {
    fc.assert(fc.property(vatLines(), lines => {
      const rows = VatBreakdown.fromLines(lines);
      const gross = rows.reduce((sum, row) => sum + row.gross.cents, 0);
      const input = lines.reduce((sum, line) => sum + line.amount.cents, 0);
      return gross === input && rows.every(row =>
        row.base.cents + row.quota.cents === row.gross.cents
        && row.base.cents >= 0
        && row.quota.cents >= 0
      );
    }));
  });
});
