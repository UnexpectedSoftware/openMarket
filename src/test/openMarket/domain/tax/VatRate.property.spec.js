import fc from 'fast-check';
import VatRate from '../../../../openMarket/domain/tax/VatRate';
import InvalidVatRateError from '../../../../openMarket/domain/tax/InvalidVatRateError';
import AppError from '../../../../openMarket/domain/error/AppError';
import {describeProperty} from '../../support/propertyConfig';
import {vatRate} from '../../support/arbitraries';

/**
 * A VAT rate is one of the codes the product form offers.
 * Any other input is rejected with InvalidVatRateError, never a bare Error
 * and never a silent null.
 */
describeProperty('VatRate properties', () => {
  it('parses back every code it prints', () => {
    const codes = VatRate.options().map(option => option.code);
    fc.assert(fc.property(fc.constantFrom(...codes), code => {
      return VatRate.fromCode(code).code() === code
        && VatRate.from(code).code() === code;
    }));
  });

  it('round-trips a rate through its code and its JSON', () => {
    fc.assert(fc.property(vatRate(), rate => {
      return VatRate.from(rate).equals(rate)
        && VatRate.from(rate.toJSON()).equals(rate)
        && VatRate.fromCode(rate.code()).equals(rate)
        && rate.equals(rate);
    }));
  });

  it('accepts or rejects any input with a typed error', () => {
    fc.assert(fc.property(fc.anything(), input => {
      try {
        const rate = VatRate.from(input);
        return rate instanceof VatRate && typeof rate.code() === 'string';
      } catch (error) {
        return error instanceof InvalidVatRateError && error instanceof AppError;
      }
    }));
  });
});
