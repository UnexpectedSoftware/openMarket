import fc from 'fast-check';
import {DatabaseSync} from 'node:sqlite';
import Invoice from '../../../../openMarket/domain/invoice/Invoice';
import InvoiceNumber from '../../../../openMarket/domain/invoice/InvoiceNumber';
import InvoiceStatus from '../../../../openMarket/domain/invoice/InvoiceStatus';
import InvalidInvoiceNumberError from '../../../../openMarket/domain/invoice/InvalidInvoiceNumberError';
import AppError from '../../../../openMarket/domain/error/AppError';
import Money from '../../../../openMarket/domain/money/Money';
import Quantity from '../../../../openMarket/domain/money/Quantity';
import VatRate from '../../../../openMarket/domain/tax/VatRate';
import SqliteInvoiceSequence from '../../../../openMarket/infrastructure/invoice/SqliteInvoiceSequence';
import {describeProperty} from '../../support/propertyConfig';
import {clock, draftOrder, invoiceNumberValue, invoiceSeries} from '../../support/arbitraries';
import FrozenClock from '../../support/FrozenClock';

/**
 * A formatted number is `series/000123`. The numeric part is padded to six
 * digits and is not truncated when it is wider. Parsing is the constructor:
 * InvoiceNumber has no separate parse method. The slash is the only separator,
 * because a series cannot contain one.
 *
 * Issued numbers come from SqliteInvoiceSequence, which increments a per-series
 * counter, starting at 1. Invoice.cancel keeps the number. It does not return
 * it to the counter. A generated run of successful issues is therefore unique,
 * strictly sequential, and gap-free within each series.
 */

const TOKEN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/**
 * @param {() => void} run
 * @returns {boolean}
 */
function rejectsNumber(run) {
  try {
    run();
    return false;
  } catch (error) {
    return error instanceof InvalidInvoiceNumberError && error instanceof AppError;
  }
}

/**
 * @param {string} formatted
 * @returns {{series: string, digits: string}}
 */
function splitFormatted(formatted) {
  const slash = formatted.indexOf('/');
  return {
    series: formatted.slice(0, slash),
    digits: formatted.slice(slash + 1)
  };
}

/**
 * @returns {{database: DatabaseSync, sequence: SqliteInvoiceSequence}}
 */
function openSequence() {
  const database = new DatabaseSync(':memory:');
  database.exec(
    'CREATE TABLE invoice_sequence (' +
    'series TEXT PRIMARY KEY, ' +
    'last_number INTEGER NOT NULL)'
  );
  return {
    database,
    sequence: new SqliteInvoiceSequence({connection: {database}})
  };
}

/**
 * SqliteInvoiceSequence emits on subscribe, with no scheduler.
 * @param {import('rxjs/Observable').Observable<InvoiceNumber>} observable
 * @returns {InvoiceNumber}
 */
function firstValue(observable) {
  let value;
  let error;
  let saw = false;
  observable.subscribe(
    next => {
      value = next;
      saw = true;
    },
    err => {
      error = err;
    }
  );
  if (error) {
    throw error;
  }
  if (!saw) {
    throw new Error('Invoice sequence produced no number');
  }
  return value;
}

const sampleClock = new FrozenClock('2026-06-15T10:00:00.000Z');

/**
 * @param {FrozenClock} frozen
 * @returns {import('../../../../openMarket/domain/order/Order').default}
 */
function placedSale(frozen) {
  return draftOrder({
    id: 'sale',
    clock: frozen,
    lines: [{
      kind: 'PRODUCT',
      barcode: '1',
      name: 'Milk',
      price: Money.ofCents(100),
      quantity: Quantity.ofMilli(1000),
      weighted: false,
      vatRate: VatRate.standard()
    }]
  }).place();
}

describeProperty('InvoiceNumber properties', () => {
  it('pads the formatted number to six digits and parses back to the same series and number', () => {
    fc.assert(fc.property(
      invoiceSeries(),
      invoiceNumberValue(),
      fc.integer({min: 0, max: 3}),
      fc.integer({min: 0, max: 3}),
      (series, number, lead, trail) => {
        const padded = ' '.repeat(lead) + series + ' '.repeat(trail);
        const invoiceNumber = new InvoiceNumber({series: padded, number});
        const parts = splitFormatted(invoiceNumber.formatted);
        const again = new InvoiceNumber({
          series: parts.series,
          number: Number(parts.digits)
        });
        return invoiceNumber.series === series
          && invoiceNumber.number === number
          && invoiceNumber.formatted.indexOf('/') === invoiceNumber.formatted.lastIndexOf('/')
          && parts.series === series
          && parts.digits === String(number).padStart(6, '0')
          && /^\d+$/.test(parts.digits)
          && parts.digits.length === Math.max(6, String(number).length)
          && again.series === series
          && again.number === number
          && again.formatted === invoiceNumber.formatted;
      }
    ), {
      examples: [
        ['A', 123, 0, 0],
        ['2026', 123, 0, 0],
        ['A', 1000000, 0, 0],
        ['A', 1, 1, 1]
      ]
    });
  });

  it('rejects a series or a number that cannot be formatted', () => {
    const invalidSeries = fc.oneof(
      fc.constant(''),
      fc.constant(' '),
      fc.constant('A/1'),
      fc.constant('has space'),
      fc.constant('-A'),
      fc.constant('A_B'),
      fc.array(fc.integer({min: 0, max: TOKEN.length - 1}), {minLength: 17, maxLength: 24})
        .map(indexes => indexes.map(index => TOKEN.charAt(index)).join('')),
      invoiceSeries().map(series => series + '/'),
      invoiceSeries().map(series => '-' + series)
    );
    const invalidNumber = fc.oneof(
      fc.integer({max: 0}),
      fc.double({min: -1000, max: 1000, noInteger: true, noNaN: true}),
      fc.constant(NaN),
      fc.constant(Infinity),
      fc.constant(-Infinity),
      fc.constant(null),
      fc.constant(undefined),
      fc.constant(''),
      fc.constant('1.5'),
      fc.constant('nope'),
      fc.constant(false)
    );
    fc.assert(fc.property(invalidSeries, series => rejectsNumber(() => new InvoiceNumber({series, number: 1}))));
    fc.assert(fc.property(invoiceSeries(), invalidNumber, (series, number) => {
      return rejectsNumber(() => new InvoiceNumber({series, number}));
    }), {examples: [['A', 0], ['A', 1.5], ['A', -1]]});
  });

  it('issues unique, strictly sequential, gap-free numbers, and a cancel does not reuse one', () => {
    const operation = fc.record({
      series: invoiceSeries(),
      cancel: fc.boolean()
    });
    fc.assert(fc.property(
      clock(),
      fc.array(operation, {minLength: 0, maxLength: 16}),
      (frozen, operations) => {
        const opened = openSequence();
        try {
          return sequenceHolds(opened.sequence, frozen, operations);
        } finally {
          opened.database.close();
        }
      }
    ), {
      examples: [[
        sampleClock,
        [
          {series: 'A', cancel: true},
          {series: 'A', cancel: false},
          {series: 'B', cancel: false}
        ]
      ]]
    });
  });

  it('shares one counter when the series only differs by surrounding spaces', () => {
    fc.assert(fc.property(
      invoiceSeries(),
      fc.integer({min: 0, max: 3}),
      fc.integer({min: 0, max: 3}),
      (series, lead, trail) => {
        const opened = openSequence();
        try {
          const padded = ' '.repeat(lead) + series + ' '.repeat(trail);
          const first = firstValue(opened.sequence.next({series: padded}));
          const second = firstValue(opened.sequence.next({series}));
          const peeked = firstValue(opened.sequence.peek({series: padded}));
          return first.series === series
            && first.number === 1
            && first.formatted === series + '/000001'
            && second.series === series
            && second.number === 2
            && peeked.number === 3
            && peeked.formatted === series + '/000003';
        } finally {
          opened.database.close();
        }
      }
    ));
  });
});

/**
 * @param {SqliteInvoiceSequence} sequence
 * @param {import('../../support/FrozenClock').default} frozen
 * @param {Array<{series: string, cancel: boolean}>} operations
 * @returns {boolean}
 */
function sequenceHolds(sequence, frozen, operations) {
  const zoned = frozen.zonedNow();
  const order = placedSale(frozen);
  /** @type {Map<string, number[]>} */
  const numbers = new Map();
  /** @type {string[]} */
  const formatted = [];
  for (let index = 0; index < operations.length; index += 1) {
    const operation = operations[index];
    const allocated = firstValue(sequence.next({series: operation.series}));
    const invoice = Invoice.issue({
      id: 'inv-' + index,
      invoiceNumber: allocated,
      issuedAt: zoned.local,
      issueDate: zoned.date,
      order
    });
    const before = invoice.invoiceNumber.formatted;
    if (operation.cancel) {
      invoice.cancel({cancelledAt: zoned.local});
    }
    if (operation.cancel && invoice.status !== InvoiceStatus.CANCELLED) {
      throw new Error('Cancel did not withdraw ' + before);
    }
    if (!operation.cancel && (invoice.status !== InvoiceStatus.ISSUED || invoice.cancelledAt !== null)) {
      throw new Error('Issue did not leave ' + before + ' issued');
    }
    if (invoice.invoiceNumber.formatted !== before
      || invoice.invoiceNumber.series !== allocated.series
      || invoice.invoiceNumber.number !== allocated.number) {
      throw new Error('Issued invoice did not keep ' + allocated.formatted);
    }
    const parts = splitFormatted(invoice.invoiceNumber.formatted);
    const again = new InvoiceNumber({series: parts.series, number: Number(parts.digits)});
    if (again.formatted !== before || again.series !== allocated.series || again.number !== allocated.number) {
      throw new Error('Formatted number did not round-trip: ' + before);
    }
    const seriesNumbers = numbers.get(allocated.series) || [];
    seriesNumbers.push(allocated.number);
    numbers.set(allocated.series, seriesNumbers);
    formatted.push(before);
  }
  if (new Set(formatted).size !== formatted.length) {
    throw new Error('Formatted numbers were reused: ' + formatted.join(', '));
  }
  if (numbers.size === 0) {
    const fresh = firstValue(sequence.peek({series: 'A'}));
    if (fresh.number !== 1 || fresh.formatted !== 'A/000001') {
      throw new Error('An empty series did not peek at 1');
    }
    return true;
  }
  const seriesNames = Array.from(numbers.keys());
  for (let index = 0; index < seriesNames.length; index += 1) {
    const series = seriesNames[index];
    const issued = numbers.get(series);
    for (let position = 0; position < issued.length; position += 1) {
      if (issued[position] !== position + 1) {
        throw new Error('Series ' + series + ' issued ' + issued.join(', ') + ' instead of 1..' + issued.length);
      }
    }
    const peeked = firstValue(sequence.peek({series}));
    const peekedAgain = firstValue(sequence.peek({series}));
    if (peeked.number !== issued.length + 1 || peekedAgain.number !== peeked.number || peeked.series !== series) {
      throw new Error('Series ' + series + ' peek was ' + peeked.formatted + ' after ' + issued.length + ' issues');
    }
  }
  return true;
}
