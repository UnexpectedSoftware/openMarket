import fc from 'fast-check';
import Money from '../../../openMarket/domain/money/Money';
import Quantity from '../../../openMarket/domain/money/Quantity';
import VatRate from '../../../openMarket/domain/tax/VatRate';
import Order from '../../../openMarket/domain/order/Order';
import OrderFactoryImpl from '../../../openMarket/infrastructure/order/OrderFactoryImpl';
import FrozenClock from './FrozenClock';

/**
 * Generators for property specs.
 *
 * Values are built only through the domain factories (`Money.ofCents`,
 * `Quantity.ofMilli`, `VatRate.fromCode`, `Order.draft`, `addLine`,
 * `addFreeLine`). A generator cannot construct an invalid value, and it
 * does not call `Date.now`. An order's date comes from {@link orderDate},
 * which reads a Clock through `OrderFactoryImpl`.
 *
 * Amounts stay inside ±10^12 minor units. Sums of a few of them are safe
 * integers, and the euro / unit display of a single amount parses back.
 * Order lines stay non-negative and sellable. Signed VAT lines are a
 * separate generator, {@link signedVatLines}.
 * A report date is read from {@link shopDay}: a Clock frozen at a generated
 * instant, then that instant's calendar date. A span steps by calendar days.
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
 * VAT-included sale lines. Amounts are non-negative, which is what an F2 can store.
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
 * VAT-included lines whose amounts may be negative, for a corrective breakdown.
 * @param {{maxLength?: number, maxCents?: number}} [bounds]
 * @returns {fc.Arbitrary<Array<{amount: Money, vatRate: VatRate}>>}
 */
export function signedVatLines({maxLength = 30, maxCents = MINOR_LIMIT} = {}) {
  return fc.array(fc.record({
    amount: money({min: -maxCents, max: maxCents}),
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

/** Longest custom report span a property builds. Month buckets start after 180 days. */
export const REPORT_SPAN_MAX_DAYS = 400;

/**
 * Move a `YYYY-MM-DD` shop date by whole calendar days.
 * The step is a UTC date, so a clock change cannot skip or repeat a day.
 * @param {string} isoDate
 * @param {number} days
 * @returns {string}
 */
export function shiftShopDate(isoDate, days) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) {
    throw new Error('Shop date is not YYYY-MM-DD');
  }
  const utc = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  utc.setUTCDate(utc.getUTCDate() + days);
  const month = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const day = String(utc.getUTCDate()).padStart(2, '0');
  return `${utc.getUTCFullYear()}-${month}-${day}`;
}

/**
 * A preset on Informes. `week` is today and the six days before.
 * `days30` is today and the twenty-nine days before.
 * @returns {fc.Arbitrary<'today'|'week'|'days30'>}
 */
export function reportPeriodKind() {
  return fc.constantFrom('today', 'week', 'days30');
}

/**
 * One shop calendar date from a Clock frozen at a generated instant.
 * @returns {fc.Arbitrary<{clock: FrozenClock, date: string}>}
 */
export function shopDay() {
  return clock().map(frozen => ({
    clock: frozen,
    date: frozen.localDate({instant: frozen.now()})
  }));
}

/**
 * A shop date and the date `offset` calendar days later. `days` counts both ends.
 * @param {{maxDays?: number}} [bounds]
 * @returns {fc.Arbitrary<{clock: FrozenClock, from: string, to: string, days: number}>}
 */
export function shopDateSpan({maxDays = REPORT_SPAN_MAX_DAYS} = {}) {
  return fc.tuple(shopDay(), fc.integer({min: 0, max: maxDays})).map(([day, offset]) => ({
    clock: day.clock,
    from: day.date,
    to: shiftShopDate(day.date, offset),
    days: offset + 1
  }));
}

/** Letters and digits. A series may also use a hyphen after the first character. */
const TOKEN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

const SERIES_BODY = TOKEN + '-';

/**
 * @param {number} minLength
 * @param {number} maxLength
 * @returns {fc.Arbitrary<string>}
 */
function token(minLength, maxLength) {
  return fc.array(
    fc.integer({min: 0, max: TOKEN.length - 1}),
    {minLength, maxLength}
  ).map(indexes => indexes.map(index => TOKEN.charAt(index)).join(''));
}

/**
 * A series `InvoiceNumber.isSeries` accepts: 1 to 16 letters, digits, or hyphens,
 * not starting with a hyphen, and with no slash.
 * @returns {fc.Arbitrary<string>}
 */
export function invoiceSeries() {
  return fc.tuple(
    fc.integer({min: 0, max: TOKEN.length - 1}),
    fc.array(fc.integer({min: 0, max: SERIES_BODY.length - 1}), {minLength: 0, maxLength: 15})
  ).map(([head, tail]) => TOKEN.charAt(head) + tail.map(index => SERIES_BODY.charAt(index)).join(''));
}

/**
 * A positive invoice counter small enough that its decimal text round-trips through `Number`.
 * @returns {fc.Arbitrary<number>}
 */
export function invoiceNumberValue() {
  return fc.integer({min: 1, max: MINOR_LIMIT});
}

/**
 * One catalog line `Order#addLine` accepts.
 * A fraction is marked weighed, because a whole-unit product rejects it.
 * @returns {fc.Arbitrary<{kind: 'PRODUCT', barcode: string, name: string, price: Money, quantity: Quantity, weighted: boolean, vatRate: VatRate}>}
 */
export function productLine() {
  return fc.integer({min: 1, max: LINE_QUANTITY_MAX_MILLI}).chain(milli => fc.record({
    kind: fc.constant('PRODUCT'),
    barcode: token(1, 16),
    name: token(1, 24),
    price: linePriceCents().map(cents => Money.ofCents(cents)),
    quantity: fc.constant(Quantity.ofMilli(milli)),
    weighted: milli % 1000 === 0 ? fc.boolean() : fc.constant(true),
    vatRate: vatRate()
  }));
}

/**
 * One free-amount line `Order#addFreeLine` accepts. The amount is at least one cent.
 * @returns {fc.Arbitrary<{kind: 'FREE', description: string, amount: Money, vatRate: VatRate}>}
 */
export function freeLine() {
  return fc.record({
    kind: fc.constant('FREE'),
    description: token(1, 24),
    amount: fc.integer({min: 1, max: LINE_PRICE_MAX_CENTS}).map(cents => Money.ofCents(cents)),
    vatRate: vatRate()
  });
}

/**
 * A catalog line or a free-amount line.
 * @returns {fc.Arbitrary<object>}
 */
export function orderLine() {
  return fc.oneof(productLine(), freeLine());
}

/**
 * @param {{maxLength?: number}} [bounds]
 * @returns {fc.Arbitrary<object[]>}
 */
export function orderLines({maxLength = 8} = {}) {
  return fc.array(orderLine(), {minLength: 0, maxLength});
}

/**
 * `DD/MM/YYYY HH:mm:ss` from the shop clock, the same formatting `OrderFactoryImpl` stores.
 * @param {FrozenClock} frozen
 * @returns {string}
 */
export function orderDate(frozen) {
  return new OrderFactoryImpl({
    identity: {generate: () => 'property-order'},
    clock: frozen
  }).createWith({}).createdAt;
}

/**
 * A draft built only through `Order.draft`, `addLine`, and `addFreeLine`.
 * The date is {@link orderDate}. The draft is not placed.
 * @param {{id: string, clock: FrozenClock, lines: Array<{kind: string, barcode?: string, name?: string, price?: Money, quantity?: Quantity, weighted?: boolean, vatRate?: VatRate, description?: string, amount?: Money}>}} params
 * @returns {Order}
 */
export function draftOrder({id, clock: frozen, lines}) {
  const order = Order.draft({id, date: orderDate(frozen)});
  lines.forEach(line => {
    if (line.kind === 'FREE') {
      order.addFreeLine({
        description: line.description,
        amount: line.amount,
        vatRate: line.vatRate
      });
      return;
    }
    order.addLine({
      barcode: line.barcode,
      name: line.name,
      price: line.price,
      quantity: line.quantity,
      vatRate: line.vatRate,
      weighted: line.weighted
    });
  });
  return order;
}

/**
 * Two different methods for a split payment.
 * @returns {fc.Arbitrary<[string, string]>}
 */
function distinctMethods() {
  return fc.tuple(
    fc.constantFrom('cash', 'card', 'bizum'),
    fc.integer({min: 0, max: 1})
  ).map(([left, offset]) => {
    const rest = ['cash', 'card', 'bizum'].filter(method => method !== left);
    return [left, rest[offset]];
  });
}

/**
 * @param {string} method
 * @param {number} cents
 * @param {boolean} asCents
 * @returns {{method: string, amountCents: number} | {method: string, amount: Money}}
 */
function paymentPart(method, cents, asCents) {
  if (asCents) {
    return {method, amountCents: cents};
  }
  return {method, amount: Money.ofCents(cents)};
}

/**
 * A split `Payment.mixed` accepts: two positive parts, different methods, summing to the total.
 * The total is at least two cents, because each part must be at least one.
 * @returns {fc.Arbitrary<{total: Money, parts: Array<{method: string, amountCents?: number, amount?: Money}>}>}
 */
export function mixedPayment() {
  return fc.integer({min: 2, max: LINE_PRICE_MAX_CENTS}).chain(totalCents =>
    fc.tuple(
      fc.integer({min: 1, max: totalCents - 1}),
      distinctMethods(),
      fc.boolean(),
      fc.boolean()
    ).map(([first, methods, leftAsCents, rightAsCents]) => ({
      total: Money.ofCents(totalCents),
      parts: [
        paymentPart(methods[0], first, leftAsCents),
        paymentPart(methods[1], totalCents - first, rightAsCents)
      ]
    }))
  );
}
