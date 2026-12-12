import fc from 'fast-check';
import Money from '../../../../openMarket/domain/money/Money';
import VatBreakdown from '../../../../openMarket/domain/tax/VatBreakdown';
import VatRate from '../../../../openMarket/domain/tax/VatRate';
import {describeProperty} from '../../support/propertyConfig';
import {MINOR_LIMIT, signedVatLines, vatLines, vatRate} from '../../support/arbitraries';

/**
 * Bases and quotas add up to the gross. The base is rounded half away from
 * zero once per rate, so a negative gross is the mirror of the positive one.
 * Sale lines stay non-negative. Signed lines are a separate property.
 */
describeProperty('VatBreakdown properties', () => {
  // property: domain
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

  // property: domain
  it('keeps base plus quota equal to a negative gross', () => {
    const negative = fc.integer({min: -MINOR_LIMIT, max: -1});
    fc.assert(fc.property(negative, vatRate(), (cents, rate) => {
      const rows = VatBreakdown.fromLines([{amount: Money.ofCents(cents), vatRate: rate}]);
      return rows.length === 1
        && rows[0].base.cents + rows[0].quota.cents === rows[0].gross.cents
        && rows[0].gross.cents === cents;
    }));
  });

  // property: domain
  it('mirrors a negative gross onto the positive base and quota', () => {
    const gross = fc.integer({min: 0, max: MINOR_LIMIT});
    fc.assert(fc.property(gross, vatRate(), (cents, rate) => {
      const positive = VatBreakdown.fromLines([{amount: Money.ofCents(cents), vatRate: rate}])[0];
      const negative = VatBreakdown.fromLines([{amount: Money.ofCents(-cents), vatRate: rate}])[0];
      return positive.base.cents === -negative.base.cents
        && positive.quota.cents === -negative.quota.cents
        && positive.gross.cents === -negative.gross.cents
        && positive.base.cents + positive.quota.cents === positive.gross.cents
        && negative.base.cents + negative.quota.cents === negative.gross.cents;
    }), {examples: [[24409132, VatRate.of({percent: 21})], [1210, VatRate.of({percent: 21})]]});
  });

  // property: domain
  it('conserves cents for mixed-sign lines', () => {
    fc.assert(fc.property(signedVatLines(), lines => {
      const rows = VatBreakdown.fromLines(lines);
      const gross = rows.reduce((sum, row) => sum + row.gross.cents, 0);
      const input = lines.reduce((sum, line) => sum + line.amount.cents, 0);
      return gross === input && rows.every(row =>
        row.base.cents + row.quota.cents === row.gross.cents
      );
    }));
  });
});
