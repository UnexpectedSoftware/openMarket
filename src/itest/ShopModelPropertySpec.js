import fc from 'fast-check';
import AppError from '../openMarket/domain/error/AppError';
import Money from '../openMarket/domain/money/Money';
import Quantity from '../openMarket/domain/money/Quantity';
import {describeProperty} from '../test/openMarket/support/propertyConfig';
import {CATALOG, UNKNOWN_BARCODE, freshModel, openModelShop} from './support/modelShop';

/**
 * Model of the shop the use cases actually expose.
 *
 * Commands call the use cases. The model is updated only when the call is
 * accepted. After every command the stored shop matches the model:
 * stock, order totals and payment, invoice numbers, and whether a sale
 * recorded a low-stock event. At the end of the sequence the incremental
 * sale days equal a rebuild, and delivering one order again does not add
 * the quantity a second time.
 *
 * Rules the model follows:
 * - AddStock adds a signed quantity, in units. A positive quantity is a
 *   receipt. A negative quantity is an adjustment. The product methods do
 *   not reject a stock that goes below zero, so the model allows it and the
 *   stored stock must equal that number. There is no separate adjust use case.
 * - CreateOrder sells every line in one call. The till sends `weighted`.
 *   A whole-unit line with a fraction is rejected and nothing is stored.
 *   A payment that does not cover the total is rejected and nothing is stored,
 *   including the invoice number. Stock of a known product falls by
 *   Quantity.units. A missing barcode is still a line: it does not change
 *   catalog stock. CancelInvoice does not put stock back.
 * - A sale records ProductWithLowStock for a catalog product it touched
 *   when the stock left is at or below the minimum. Receiving stock does not.
 *   The event is not stored; it is observed on the bus during the command.
 * - The invoice series is the shop-local year of the clock. Numbers in a
 *   series are 1, 2, 3, … Cancel keeps the number. A rejected sale does not
 *   take one. Peek is the next number.
 *
 * Not commands, because there is no such use case:
 * - a customer return, or restocking when an invoice is cancelled
 * - adding a line to an order that is already placed
 * - paying an order after it was placed
 * - voiding an order (cancel withdraws the invoice only)
 * CreateOrUpdateProduct rewrites a product; it is not used as a stock movement.
 *
 * fast-check 4 modelRun takes a setup function that returns {model, real}.
 * Sequences are at most 30 commands. The shop database is wiped between runs.
 */

const MAX_COMMANDS = 30;

/** Barcodes the opening catalog owns. An unknown barcode is still a line, and it does not move this stock. */
const CATALOG_BARCODES = new Set(CATALOG.map(item => item.barcode));

/**
 * @typedef {import('./support/modelShop').ShopModel} ShopModel
 * @typedef {ReturnType<typeof openModelShop>} ModelShop
 */

/**
 * @typedef {object} LineSpec
 * @property {'catalog' | 'free' | 'unknown' | 'fraction' | 'zero'} source
 * @property {number} product
 * @property {number} units
 * @property {number} grams
 * @property {number} freeCents
 */

class AddStockCommand {
  /**
   * @param {{product: number, units: number, missing: boolean}} spec
   */
  constructor(spec) {
    this._spec = spec;
  }

  /**
   * @param {Readonly<ShopModel>} _model
   * @returns {boolean}
   */
  check(_model) {
    return true;
  }

  /**
   * @param {ShopModel} model
   * @param {ModelShop} shop
   */
  run(model, shop) {
    shop.beginEvents();
    const barcode = this._spec.missing ? UNKNOWN_BARCODE : CATALOG[this._spec.product].barcode;
    const rejected = rejectUnlessAppError(() => shop.addStock(barcode, this._spec.units));
    if (this._spec.missing) {
      if (!rejected) {
        throw new Error('AddStock stored a quantity for ' + barcode);
      }
    } else if (rejected) {
      throw new Error('AddStock rejected ' + barcode + ' by ' + this._spec.units);
    } else {
      model.stock[barcode] += this._spec.units;
    }
    expectNoLowStock(shop, 'AddStock');
    shop.matches(model);
  }

  /** @returns {string} */
  toString() {
    const barcode = this._spec.missing ? UNKNOWN_BARCODE : CATALOG[this._spec.product].barcode;
    const sign = this._spec.units > 0 ? '+' : '';
    return 'addStock ' + barcode + ' ' + sign + this._spec.units;
  }
}

class MoveClockCommand {
  /**
   * @param {string} instant
   */
  constructor(instant) {
    this._instant = instant;
  }

  /**
   * @param {Readonly<ShopModel>} _model
   * @returns {boolean}
   */
  check(_model) {
    return true;
  }

  /**
   * @param {ShopModel} model
   * @param {ModelShop} shop
   */
  run(model, shop) {
    shop.beginEvents();
    shop.moveTo(this._instant);
    expectNoLowStock(shop, 'clock');
    shop.matches(model);
  }

  /** @returns {string} */
  toString() {
    return 'clock ' + this._instant;
  }
}

class CancelCommand {
  /**
   * @param {{slot: number, mode: 'issued' | 'again' | 'missing'}} spec
   */
  constructor(spec) {
    this._spec = spec;
  }

  /**
   * @param {Readonly<ShopModel>} _model
   * @returns {boolean}
   */
  check(_model) {
    return true;
  }

  /**
   * @param {ShopModel} model
   * @param {ModelShop} shop
   */
  run(model, shop) {
    shop.beginEvents();
    const target = cancelTarget(model, this._spec.slot, this._spec.mode);
    const rejected = rejectUnlessAppError(() => shop.cancel(target.id));
    if (target.outcome === 'cancel') {
      if (rejected) {
        throw new Error('Cancel rejected issued invoice ' + target.id);
      }
      const order = model.orders.find(item => item.invoiceId === target.id);
      if (!order) {
        throw new Error('Cancel target ' + target.id + ' is not in the model');
      }
      order.cancelled = true;
    } else if (!rejected) {
      throw new Error('Cancel stored ' + this._spec.mode + ' for ' + target.id);
    }
    expectNoLowStock(shop, 'cancel');
    shop.matches(model);
  }

  /** @returns {string} */
  toString() {
    return 'cancel ' + this._spec.mode + ' slot ' + this._spec.slot;
  }
}

class SellCommand {
  /**
   * @param {{lines: LineSpec[], pay: string, extraCents: number}} spec
   */
  constructor(spec) {
    this._spec = spec;
  }

  /**
   * @param {Readonly<ShopModel>} _model
   * @returns {boolean}
   */
  check(_model) {
    return true;
  }

  /**
   * @param {ShopModel} model
   * @param {ModelShop} shop
   */
  run(model, shop) {
    shop.beginEvents();
    const plan = planSale(this._spec);
    /** @type {import('../openMarket/domain/order/Order').default | undefined} */
    let saved;
    const rejected = rejectUnlessAppError(() => {
      saved = shop.sell(plan.command);
    });
    if (!plan.accepted) {
      if (!rejected) {
        throw new Error('CreateOrder stored a sale the model rejects: ' + this.toString());
      }
      expectNoLowStock(shop, 'rejected sale');
      shop.matches(model);
      return;
    }
    if (rejected || !saved) {
      throw new Error('CreateOrder rejected a sale the model accepts: ' + this.toString());
    }
    const invoice = shop.invoiceForOrder(saved.id);
    if (!invoice) {
      throw new Error('CreateOrder stored ' + saved.id + ' without an invoice');
    }
    const series = shop.series();
    const number = (model.lastNumber[series] || 0) + 1;
    if (invoice.invoiceNumber.series !== series || invoice.invoiceNumber.number !== number) {
      throw new Error('Invoice ' + invoice.invoiceNumber.formatted + ' is not ' + series + '/' + number);
    }
    model.lastNumber[series] = number;
    model.seriesInstant[series] = shop.now();
    plan.deltas.forEach(delta => {
      model.stock[delta.barcode] -= delta.units;
    });
    model.orders.push({
      id: saved.id,
      invoiceId: invoice.id,
      series,
      number,
      formatted: invoice.invoiceNumber.formatted,
      totalCents: plan.totalCents,
      itemCount: plan.command.lines.length,
      cancelled: false,
      payment: plan.payment
    });
    expectLowStock(shop, plan.touched, model);
    shop.matches(model);
  }

  /** @returns {string} */
  toString() {
    const lines = this._spec.lines.map(line => line.source + ':' + line.product + 'x' + line.units).join(',');
    return 'sell [' + lines + '] ' + this._spec.pay + ' +' + this._spec.extraCents;
  }
}

describeProperty('Use-case model', () => {
  /** @type {ModelShop} */
  let shop;

  before(() => {
    shop = openModelShop();
  });

  after(() => {
    shop.close();
  });

  it('keeps stock, orders, invoice numbers, and sale statistics equal to the model', function () {
    this.timeout(25 * 60 * 1000);
    const opening = [
      new AddStockCommand({product: 0, units: 2, missing: false}),
      new SellCommand({
        lines: [{source: 'catalog', product: 0, units: 1, grams: 100, freeCents: 50}],
        pay: 'cash-cover',
        extraCents: 20
      }),
      new SellCommand({
        lines: [{source: 'fraction', product: 0, units: 1, grams: 250, freeCents: 50}],
        pay: 'card',
        extraCents: 0
      }),
      new CancelCommand({slot: 0, mode: 'issued'}),
      new CancelCommand({slot: 0, mode: 'again'}),
      new SellCommand({
        lines: [{source: 'catalog', product: 1, units: 1, grams: 100, freeCents: 50}],
        pay: 'cash-short',
        extraCents: 0
      }),
      new SellCommand({
        lines: [{source: 'catalog', product: 1, units: 3, grams: 100, freeCents: 50}],
        pay: 'none',
        extraCents: 0
      }),
      new SellCommand({
        lines: [{source: 'catalog', product: 1, units: 3, grams: 100, freeCents: 50}],
        pay: 'card',
        extraCents: 0
      }),
      new MoveClockCommand('2026-03-01T10:15:00.000Z'),
      new SellCommand({
        lines: [{source: 'catalog', product: 2, units: 1, grams: 400, freeCents: 50}],
        pay: 'bizum',
        extraCents: 0
      })
    ];
    fc.assert(fc.property(commands(), cmds => {
      /** @type {ShopModel} */
      let model;
      fc.modelRun(() => {
        shop.reset();
        model = freshModel();
        shop.matches(model);
        return {model, real: shop};
      }, cmds);
      shop.expectStatistics();
      shop.matches(model);
    }), {examples: [[opening]]});
  });
});

/**
 * Sell is listed twice so a sequence is more likely to sell than to only move the clock.
 * fast-check picks uniformly from this list. size max lets a sequence reach maxCommands.
 * @returns {fc.Arbitrary<Iterable<fc.Command<ShopModel, ModelShop>>>}
 */
function commands() {
  const sell = sellCommand();
  return fc.commands([
    addStockCommand(),
    sell,
    sell,
    cancelCommand(),
    moveClockCommand()
  ], {maxCommands: MAX_COMMANDS, size: 'max'});
}

/**
 * @returns {fc.Arbitrary<AddStockCommand>}
 */
function addStockCommand() {
  return fc.record({
    product: fc.integer({min: 0, max: CATALOG.length - 1}),
    units: fc.integer({min: 1, max: 8}),
    down: fc.boolean(),
    missing: fc.integer({min: 0, max: 4}).map(n => n === 0)
  }).map(spec => new AddStockCommand({
    product: spec.product,
    units: spec.down ? -spec.units : spec.units,
    missing: spec.missing
  }));
}

/**
 * @returns {fc.Arbitrary<SellCommand>}
 */
function sellCommand() {
  const line = fc.record({
    source: fc.constantFrom('catalog', 'catalog', 'free', 'unknown', 'fraction', 'zero'),
    product: fc.integer({min: 0, max: CATALOG.length - 1}),
    units: fc.integer({min: 1, max: 3}),
    grams: fc.integer({min: 1, max: 800}),
    freeCents: fc.integer({min: 1, max: 400})
  });
  return fc.record({
    lines: fc.array(line, {minLength: 0, maxLength: 3}),
    pay: fc.constantFrom('none', 'cash-cover', 'cash-short', 'card', 'card-over', 'bizum', 'mixed', 'mixed-bad'),
    extraCents: fc.integer({min: 0, max: 30})
  }).map(spec => new SellCommand(spec));
}

/**
 * @returns {fc.Arbitrary<CancelCommand>}
 */
function cancelCommand() {
  return fc.record({
    slot: fc.integer({min: 0, max: 12}),
    mode: fc.constantFrom('issued', 'again', 'missing')
  }).map(spec => new CancelCommand(spec));
}

/**
 * Instants are built from calendar fields. This does not call Date.now.
 * @returns {fc.Arbitrary<MoveClockCommand>}
 */
function moveClockCommand() {
  return fc.record({
    year: fc.integer({min: 2020, max: 2030}),
    month: fc.integer({min: 1, max: 12}),
    day: fc.integer({min: 1, max: 28}),
    hour: fc.integer({min: 0, max: 23})
  }).map(spec => new MoveClockCommand(
    new Date(Date.UTC(spec.year, spec.month - 1, spec.day, spec.hour, 15, 0)).toISOString()
  ));
}

/**
 * @param {() => void} call
 * @returns {boolean} true when the use case rejected the command
 */
function rejectUnlessAppError(call) {
  try {
    call();
    return false;
  } catch (error) {
    if (!(error instanceof AppError)) {
      throw error;
    }
    return true;
  }
}

/**
 * @param {ModelShop} shop
 * @param {string} where
 */
function expectNoLowStock(shop, where) {
  if (shop.events.length !== 0) {
    throw new Error(where + ' recorded low stock: ' + shop.events.map(event => event.barcode).join(', '));
  }
}

/**
 * A sale records one event per touched catalog line when the product is left
 * at or below its minimum. The barcodes must match. The stock on the event
 * is the stock after the sale.
 * @param {ModelShop} shop
 * @param {string[]} touched
 * @param {ShopModel} model
 */
function expectLowStock(shop, touched, model) {
  const expected = new Set(touched.filter(barcode => {
    const item = CATALOG.find(product => product.barcode === barcode);
    return !!item && model.stock[barcode] <= item.stockMin;
  }));
  const actual = new Set(shop.events.map(event => event.barcode));
  expected.forEach(barcode => {
    if (!actual.has(barcode)) {
      throw new Error('Sale left ' + barcode + ' at ' + model.stock[barcode] + ' and recorded no low-stock event');
    }
  });
  shop.events.forEach(event => {
    if (!expected.has(event.barcode)) {
      throw new Error('Sale recorded low stock for ' + event.barcode + ' at ' + event.stock);
    }
    if (!Object.is(event.stock, model.stock[event.barcode])) {
      throw new Error('Low stock of ' + event.barcode + ' says ' + event.stock + ', model ' + model.stock[event.barcode]);
    }
    const item = CATALOG.find(product => product.barcode === event.barcode);
    if (!item || event.stockMin !== item.stockMin || event.name !== item.name) {
      throw new Error('Low stock of ' + event.barcode + ' is ' + event.name + ' min ' + event.stockMin);
    }
  });
}

/**
 * @param {{lines: LineSpec[], pay: string, extraCents: number}} spec
 * @returns {{
 *   accepted: boolean,
 *   command: {lines: object[], payment?: object},
 *   totalCents: number,
 *   payment: {method: string, tenderedCents: number, changeCents: number, parts: Array<{method: string, amountCents: number}> | null} | null,
 *   deltas: Array<{barcode: string, units: number}>,
 *   touched: string[]
 * }}
 */
function planSale(spec) {
  /** @type {object[]} */
  const payloads = [];
  /** @type {Array<{barcode: string, units: number}>} */
  const deltas = [];
  /** @type {string[]} */
  const touched = [];
  let invalid = spec.lines.length === 0;
  let totalCents = 0;
  spec.lines.forEach(line => {
    const built = payloadFor(line);
    payloads.push(built.payload);
    if (built.invalid) {
      invalid = true;
      return;
    }
    totalCents += built.amountCents;
    if (CATALOG_BARCODES.has(built.barcode)) {
      deltas.push({barcode: built.barcode, units: built.units});
      touched.push(built.barcode);
    }
  });
  const paymentPlan = paymentFor(spec.pay, totalCents, spec.extraCents);
  const accepted = !invalid && paymentPlan.accepted;
  /** @type {{lines: object[], payment?: object}} */
  const command = {lines: payloads};
  if (paymentPlan.sent) {
    command.payment = paymentPlan.sent;
  }
  return {
    accepted,
    command,
    totalCents,
    payment: paymentPlan.stored,
    deltas: accepted ? deltas : [],
    touched: accepted ? touched : []
  };
}

/**
 * @param {LineSpec} line
 * @returns {{payload: object, invalid: boolean, amountCents: number, barcode: string, units: number}}
 */
function payloadFor(line) {
  if (line.source === 'free') {
    const amount = Money.ofCents(line.freeCents);
    return {
      payload: {
        kind: 'FREE',
        name: 'Bag',
        description: 'Bag',
        amount,
        price: amount
      },
      invalid: false,
      amountCents: line.freeCents,
      barcode: '',
      units: 0
    };
  }
  if (line.source === 'unknown') {
    const milli = line.units * 1000;
    const price = Money.ofCents(120);
    return {
      payload: {
        kind: 'PRODUCT',
        barcode: UNKNOWN_BARCODE,
        name: 'Loose item',
        price,
        quantity: Quantity.ofMilli(milli),
        weighted: false
      },
      invalid: false,
      amountCents: price.times(Quantity.ofMilli(milli)).cents,
      barcode: '',
      units: 0
    };
  }
  const item = CATALOG[line.product];
  if (line.source === 'zero') {
    return {
      payload: {
        kind: 'PRODUCT',
        barcode: item.barcode,
        name: item.name,
        price: Money.ofCents(item.priceCents),
        quantity: 0,
        weighted: item.weighted
      },
      invalid: true,
      amountCents: 0,
      barcode: item.barcode,
      units: 0
    };
  }
  const fraction = line.source === 'fraction';
  const milli = item.weighted || fraction ? line.grams : line.units * 1000;
  const quantity = Quantity.ofMilli(milli);
  const price = Money.ofCents(item.priceCents);
  const invalid = !item.weighted && fraction;
  return {
    payload: {
      kind: 'PRODUCT',
      barcode: item.barcode,
      name: item.name,
      price,
      quantity,
      weighted: item.weighted
    },
    invalid,
    amountCents: invalid ? 0 : price.times(quantity).cents,
    barcode: item.barcode,
    units: quantity.units
  };
}

/**
 * @param {string} pay
 * @param {number} totalCents
 * @param {number} extraCents
 * @returns {{
 *   accepted: boolean,
 *   sent: object | null,
 *   stored: {method: string, tenderedCents: number, changeCents: number, parts: Array<{method: string, amountCents: number}> | null} | null
 * }}
 */
function paymentFor(pay, totalCents, extraCents) {
  if (pay === 'none') {
    return {accepted: true, sent: null, stored: null};
  }
  if (pay === 'cash-cover') {
    const tenderedCents = totalCents + extraCents;
    return {
      accepted: true,
      sent: {method: 'cash', tenderedCents},
      stored: {method: 'cash', tenderedCents, changeCents: extraCents, parts: null}
    };
  }
  if (pay === 'cash-short') {
    return {
      accepted: false,
      sent: {method: 'cash', tenderedCents: 0},
      stored: null
    };
  }
  if (pay === 'card') {
    return {
      accepted: true,
      sent: {method: 'card', tenderedCents: totalCents},
      stored: {method: 'card', tenderedCents: totalCents, changeCents: 0, parts: null}
    };
  }
  if (pay === 'card-over') {
    return {
      accepted: false,
      sent: {method: 'card', tenderedCents: totalCents + 1 + extraCents},
      stored: null
    };
  }
  if (pay === 'bizum') {
    return {
      accepted: true,
      sent: {method: 'bizum'},
      stored: {method: 'bizum', tenderedCents: totalCents, changeCents: 0, parts: null}
    };
  }
  if (pay === 'mixed') {
    if (totalCents < 2) {
      return {
        accepted: false,
        sent: {method: 'mixed', parts: [{method: 'cash', amountCents: 1}, {method: 'card', amountCents: 1}]},
        stored: null
      };
    }
    const first = 1 + (extraCents % (totalCents - 1));
    const parts = [
      {method: 'cash', amountCents: first},
      {method: 'card', amountCents: totalCents - first}
    ];
    return {
      accepted: true,
      sent: {method: 'mixed', parts},
      stored: {method: 'mixed', tenderedCents: totalCents, changeCents: 0, parts}
    };
  }
  return {
    accepted: false,
    sent: {method: 'mixed', parts: [
      {method: 'cash', amountCents: 1},
      {method: 'cash', amountCents: Math.max(1, totalCents - 1)}
    ]},
    stored: null
  };
}

/**
 * @param {ShopModel} model
 * @param {number} slot
 * @param {'issued' | 'again' | 'missing'} mode
 * @returns {{id: string, outcome: 'cancel' | 'reject'}}
 */
function cancelTarget(model, slot, mode) {
  if (mode === 'missing') {
    return {id: 'no-such-invoice', outcome: 'reject'};
  }
  const pool = model.orders.filter(order => order.cancelled === (mode === 'again'));
  if (pool.length === 0) {
    return {id: 'no-such-invoice', outcome: 'reject'};
  }
  const order = pool[slot % pool.length];
  return {id: order.invoiceId, outcome: mode === 'issued' ? 'cancel' : 'reject'};
}
