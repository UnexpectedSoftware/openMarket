import fc from 'fast-check';
import Money from '../../../openMarket/domain/money/Money';
import Quantity from '../../../openMarket/domain/money/Quantity';
import VatRate from '../../../openMarket/domain/tax/VatRate';
import FrozenClock from './FrozenClock';

/**
 * Generators for property specs.
 *
 * Values are built only through the domain factories (`Money.ofCents`,
 * `Quantity.ofMilli`, `VatRate.fromCode`). A generator cannot construct an
 * invalid value, and it does not call `Date.now`.
 *
 * Amounts stay inside ±10^12 minor units. Sums of a few of them are safe
 * integers, and the euro / unit display of a single amount parses back.
 */

/** @type {number} Absolute bound for a cent amount or a milli-unit quantity. */
export const MINOR_LIMIT = 1_000_000_000_000;

/** Unit price in cents whose product with {@link LINE_QUANTITY_MAX_MILLI} is a safe integer. */
export const LINE_PRICE_MAX_CENTS = 1_000_000_000;

/** Milli-units on one line. 1_000_000 is 1_000 units. */
export const LINE_QUANTITY_MAX_MILLI = 1_000_000;

/** 2000-01-01T00:00:00.000Z */
const EPOCH_MIN = Date.UTC(2000, 0, 1);

/** 2100-01-01T00:00:00.000Z */
const EPOCH_MAX = Date.UTC(2100, 0, 1);

/**
 * Decimal text for an integer number of minor units, with no float arithmetic.
 * `scale` 100 is cents. `scale` 1000 is milli-units.
 * @param {number} minor
 * @param {number} scale
 * @returns {string}
 */
export function exactMinorText(minor, scale) {
  const digits = String(scale).length - 1;
  const sign = minor < 0 ? '-' : '';
  const absolute = Math.abs(minor);
  const whole = Math.trunc(absolute / scale);
  const fraction = String(absolute % scale).padStart(digits, '0');
  return `${sign}${whole}.${fraction}`;
}

/**
 * @param {{min?: number, max?: number}} [bounds]
 * @returns {fc.Arbitrary<number>}
 */
export function cents({min = -MINOR_LIMIT, max = MINOR_LIMIT} = {}) {
  return fc.integer({min, max});
}

/**
 * @param {{min?: number, max?: number}} [bounds]
 * @returns {fc.Arbitrary<number>}
 */
export function milli({min = -MINOR_LIMIT, max = MINOR_LIMIT} = {}) {
  return fc.integer({min, max});
}

/**
 * @param {{min?: number, max?: number}} [bounds]
 * @returns {fc.Arbitrary<Money>}
 */
export function money({min = -MINOR_LIMIT, max = MINOR_LIMIT} = {}) {
  return cents({min, max}).map(value => Money.ofCents(value));
}

/**
 * @param {{max?: number}} [bounds]
 * @returns {fc.Arbitrary<Money>}
 */
export function nonNegativeMoney({max = MINOR_LIMIT} = {}) {
  return money({min: 0, max});
}

/**
 * @param {{min?: number, max?: number}} [bounds]
 * @returns {fc.Arbitrary<Quantity>}
 */
export function quantity({min = -MINOR_LIMIT, max = MINOR_LIMIT} = {}) {
  return milli({min, max}).map(value => Quantity.ofMilli(value));
}

/**
 * Non-negative unit price, in cents, for {@link Money#times}.
 * @returns {fc.Arbitrary<number>}
 */
export function linePriceCents() {
  return fc.integer({min: 0, max: LINE_PRICE_MAX_CENTS});
}

/**
 * Non-negative quantity, in milli-units, for {@link Money#times}.
 * @returns {fc.Arbitrary<number>}
 */
export function lineQuantityMilli() {
  return fc.integer({min: 0, max: LINE_QUANTITY_MAX_MILLI});
}

/**
 * One rate the product form can offer, built with {@link VatRate.fromCode}.
 * @returns {fc.Arbitrary<VatRate>}
 */
export function vatRate() {
  const codes = VatRate.options().map(option => option.code);
  return fc.constantFrom(...codes).map(code => VatRate.fromCode(code));
}

/**
 * VAT-included lines. Amounts are non-negative: negative bases round
 * differently and that rule is not decided yet.
 * @param {{maxLength?: number, maxCents?: number}} [bounds]
 * @returns {fc.Arbitrary<Array<{amount: Money, vatRate: VatRate}>>}
 */
export function vatLines({maxLength = 30, maxCents = MINOR_LIMIT} = {}) {
  return fc.array(fc.record({
    amount: nonNegativeMoney({max: maxCents}),
    vatRate: vatRate()
  }), {minLength: 0, maxLength});
}

/**
 * A Clock frozen at a generated instant between 2000 and 2100.
 * The instant comes from `fc.integer`, not from `Date.now`.
 * @returns {fc.Arbitrary<FrozenClock>}
 */
export function clock() {
  return fc.integer({min: EPOCH_MIN, max: EPOCH_MAX})
    .map(epochMs => new FrozenClock(new Date(epochMs).toISOString()));
}
