import fc from 'fast-check';
import Invoice from '../../../../openMarket/domain/invoice/Invoice';
import InvoiceNumber from '../../../../openMarket/domain/invoice/InvoiceNumber';
import Money from '../../../../openMarket/domain/money/Money';
import Quantity from '../../../../openMarket/domain/money/Quantity';
import VatBreakdown from '../../../../openMarket/domain/tax/VatBreakdown';
import VatRate from '../../../../openMarket/domain/tax/VatRate';
import {describeProperty} from '../../support/propertyConfig';
import {clock, draftOrder, orderDate, orderLine, orderLines} from '../../support/arbitraries';
import FrozenClock from '../../support/FrozenClock';

/**
 * An order total is the sum of the line amounts already rounded on each line.
 * Line order does not change that sum. Order has no remove: leaving a line out
 * means a new draft built through addLine and addFreeLine from the lines that remain.
 * VAT is grouped once per rate from those non-negative line amounts.
 * Negative bases are not generated. That rounding rule is still open
 * (docs/design/property-testing.md, decision 4).
 */

const noon = new FrozenClock('2026-06-15T10:00:00.000Z');

const milk = {
  kind: 'PRODUCT',
  barcode: '1',
  name: 'Milk',
  price: Money.ofCents(200),
  quantity: Quantity.ofMilli(2000),
  weighted: false,
  vatRate: VatRate.standard()
};

const ham = {
  kind: 'PRODUCT',
  barcode: '2',
  name: 'Ham',
  price: Money.ofCents(1850),
  quantity: Quantity.ofMilli(350),
  weighted: true,
  vatRate: VatRate.standard(10)
};

/**
 * @param {FrozenClock} frozen
 * @param {object[]} lines
 * @param {string} [id]
 * @returns {import('../../../../openMarket/domain/order/Order').default}
 */
function orderOf(frozen, lines, id = 'sale') {
  return draftOrder({id, clock: frozen, lines});
}

/**
 * @param {import('../../../../openMarket/domain/order/Order').default} order
 * @returns {number}
 */
function sumOfLines(order) {
  return order.lines.reduce((sum, line) => sum + line.amount.cents, 0);
}

/**
 * @param {object[]} lines
 * @returns {object[]}
 */
function reversed(lines) {
  return lines.slice().reverse();
}

/**
 * @param {object[]} lines
 * @returns {object[]}
 */
function rotated(lines) {
  if (lines.length === 0) {
    return lines;
  }
  return lines.slice(1).concat(lines[0]);
}

/**
 * @param {object[]} lines
 * @returns {object[]}
 */
function swapped(lines) {
  const copy = lines.slice();
  if (copy.length < 2) {
    return copy;
  }
  const first = copy[0];
  copy[0] = copy[1];
  copy[1] = first;
  return copy;
}

/**
 * @param {Array<{rate: {code: () => string}, base: Money, quota: Money, gross: Money}>} rows
 * @returns {string[]}
 */
function breakdownKey(rows) {
  return rows.map(row =>
    row.rate.code() + ':' + row.base.cents + ':' + row.quota.cents + ':' + row.gross.cents
  ).sort();
}

describeProperty('Order total properties', () => {
  it('equals the sum of the line totals', () => {
    fc.assert(fc.property(clock(), orderLines(), (frozen, lines) => {
      const order = orderOf(frozen, lines);
      const sum = sumOfLines(order);
      const placed = lines.length > 0 ? order.place().total.cents : null;
      return order.createdAt === orderDate(frozen)
        && order.lines.every(line => line.amount.cents >= 0)
        && order.total.cents === sum
        && order.total.equals(Money.ofCents(sum))
        && (placed === null || placed === sum);
    }), {examples: [[noon, []], [noon, [milk, ham]]]});
  });

  it('does not change when the lines are reordered', () => {
    fc.assert(fc.property(clock(), orderLines(), (frozen, lines) => {
      const total = orderOf(frozen, lines).total.cents;
      return orderOf(frozen, reversed(lines), 'reversed').total.cents === total
        && orderOf(frozen, rotated(lines), 'rotated').total.cents === total
        && orderOf(frozen, swapped(lines), 'swapped').total.cents === total;
    }), {examples: [[noon, [milk, ham]], [noon, [ham, milk]]]});
  });

  it('returns to the previous total when an added line is left out', () => {
    fc.assert(fc.property(clock(), orderLines(), orderLine(), fc.integer({min: 0, max: 7}), (frozen, lines, extra, slot) => {
      const before = orderOf(frozen, lines);
      const added = orderOf(frozen, lines.concat([extra]), 'added');
      const addedCents = added.lines[added.lines.length - 1].amount.cents;
      const withoutExtra = orderOf(frozen, lines, 'without');
      const index = lines.length === 0 ? 0 : slot % lines.length;
      const kept = lines.filter((line, position) => position !== index);
      const removedCents = lines.length === 0 ? 0 : before.lines[index].amount.cents;
      return added.total.cents === before.total.cents + addedCents
        && withoutExtra.total.cents === before.total.cents
        && withoutExtra.total.equals(before.total)
        && orderOf(frozen, kept, 'kept').total.cents + removedCents === before.total.cents;
    }), {examples: [[noon, [milk], ham, 0], [noon, [], milk, 0]]});
  });

  it('keeps a VAT breakdown consistent with the total for non-negative lines', () => {
    fc.assert(fc.property(clock(), orderLines(), (frozen, lines) => {
      const order = orderOf(frozen, lines);
      if (!breakdownMatches(order)) {
        return false;
      }
      const reversedOrder = orderOf(frozen, reversed(lines), 'reversed');
      if (breakdownKey(VatBreakdown.fromLines(order.lines)).join('|')
        !== breakdownKey(VatBreakdown.fromLines(reversedOrder.lines)).join('|')) {
        return false;
      }
      if (lines.length === 0) {
        return order.total.cents === 0;
      }
      order.place();
      const zoned = frozen.zonedNow();
      const invoice = Invoice.issue({
        id: 'inv-1',
        invoiceNumber: new InvoiceNumber({series: zoned.date.slice(0, 4), number: 1}),
        issuedAt: zoned.local,
        issueDate: zoned.date,
        order
      });
      return invoice.total.cents === order.total.cents
        && breakdownKey(invoice.breakdown).join('|') === breakdownKey(VatBreakdown.fromLines(order.lines)).join('|')
        && invoice.breakdown.every(row =>
          row.base.cents + row.quota.cents === row.gross.cents
          && row.base.cents >= 0
          && row.quota.cents >= 0
        );
    }), {examples: [[noon, [milk, ham]], [noon, []]]});
  });
});

/**
 * Base plus quota equals gross, the parts are non-negative, and the grouped
 * gross is the order total. No cents are dropped between lines of the same rate.
 * @param {import('../../../../openMarket/domain/order/Order').default} order
 * @returns {boolean}
 */
function breakdownMatches(order) {
  const rows = VatBreakdown.fromLines(order.lines);
  const gross = rows.reduce((sum, row) => sum + row.gross.cents, 0);
  return gross === order.total.cents && rows.every(row =>
    row.base.cents + row.quota.cents === row.gross.cents
    && row.base.cents >= 0
    && row.quota.cents >= 0
    && row.gross.cents >= 0
  );
}
