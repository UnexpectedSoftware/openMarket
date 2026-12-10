import fs from 'fs';
import os from 'os';
import path from 'path';
import * as Rx from 'rxjs';
import 'rxjs/add/observable/of';
import {Container} from '../../openMarket/infrastructure/dic/Container';
import SqliteConnection from '../../openMarket/infrastructure/service/SqliteConnection';
import ImageStore from '../../openMarket/infrastructure/service/ImageStore';
import OrderCreated from '../../openMarket/domain/event/OrderCreated';
import ProductWithLowStock from '../../openMarket/domain/event/ProductWithLowStock';
import InvoiceNumber from '../../openMarket/domain/invoice/InvoiceNumber';
import Money from '../../openMarket/domain/money/Money';
import Product from '../../openMarket/domain/product/Product';
import ProductStatus from '../../openMarket/domain/product/ProductStatus';
import OrdersQuery from '../../openMarket/domain/order/OrdersQuery';
import seedShop from '../../test/openMarket/support/seedShop';
import {shopCategory} from '../../test/openMarket/support/catalog';
import FrozenClock from '../../test/openMarket/support/FrozenClock';
import runNow from '../../openMarket/infrastructure/service/runNow';

/**
 * One temporary shop for model-based use-case runs.
 *
 * The container is the application container with a file SQLite database under
 * the OS temp directory, a clock the commands move, and the same subscribers
 * the facade starts (plugin delivery, sale statistics, the dispatcher).
 * Each run wipes the rows and seeds the catalog again. Schema and subscribers
 * stay, so a run does not pay for migrations or a new database file.
 *
 * Writes in a run go through the use cases. seedShop stores the opening
 * catalog through the repositories, from Product.create. The sale-day read at
 * the end only observes product_sale_day. It does not insert.
 */

/** Registered before any generated instant, so a sale is never skipped as "too old". */
const REGISTERED_AT = '1999-01-01T00:00:00.000Z';

/** Opening instant of every run. Commands may move the clock later. */
export const RUN_START = '2024-06-15T10:15:00.000Z';

const ORDER_FROM = '01/01/1999 00:00:00';
const ORDER_TO = '31/12/2100 23:59:59';

/**
 * @typedef {object} CatalogItem
 * @property {string} barcode
 * @property {string} name
 * @property {number} priceCents
 * @property {number} basePriceCents
 * @property {number} stock
 * @property {number} stockMin
 * @property {boolean} weighted
 */

/** @type {readonly CatalogItem[]} */
export const CATALOG = Object.freeze([
  Object.freeze({barcode: '1001', name: 'Rice', priceCents: 155, basePriceCents: 80, stock: 20, stockMin: 5, weighted: false}),
  Object.freeze({barcode: '1002', name: 'Milk', priceCents: 90, basePriceCents: 40, stock: 8, stockMin: 4, weighted: false}),
  Object.freeze({barcode: '1003', name: 'Ham', priceCents: 1890, basePriceCents: 900, stock: 5, stockMin: 1, weighted: true})
]);

/** A barcode the catalog does not have. A sale of it still stores the line. */
export const UNKNOWN_BARCODE = '9999';

/**
 * Clock the commands move. The instant is always an ISO string from the generator,
 * never from Date.now. Zones come from FrozenClock, which uses the shop clock.
 */
class MovableClock {
  /**
   * @param {string} instant
   */
  constructor(instant) {
    /** @private */
    this._frozen = new FrozenClock(instant);
  }

  /**
   * @param {string} instant
   */
  moveTo(instant) {
    this._frozen = new FrozenClock(instant);
  }

  /** @returns {string} */
  now() {
    return this._frozen.now();
  }

  /**
   * @param {{instant: string}} params
   * @returns {string}
   */
  localDate({instant}) {
    return this._frozen.localDate({instant});
  }

  /** @returns {{instant: string, local: string, date: string}} */
  zonedNow() {
    return this._frozen.zonedNow();
  }

  /**
   * @param {{instant: string}} params
   * @returns {{instant: string, local: string, date: string}}
   */
  zoned({instant}) {
    return this._frozen.zoned({instant});
  }
}

/**
 * @param {string} filename
 * @param {MovableClock} clock
 * @param {string} imageDirectory
 */
class ModelContainer extends Container {
  /**
   * @param {{filename: string, clock: MovableClock, imageDirectory: string}} options
   */
  constructor({filename, clock, imageDirectory}) {
    super({environment: 'test'});
    this._filename = filename;
    this._clockInstance = clock;
    this._imageDirectory = imageDirectory;
  }

  _sqliteConnection() {
    return new SqliteConnection({filename: this._filename});
  }

  _clock() {
    return this._clockInstance;
  }

  _productImageStore() {
    return new ImageStore({directory: path.join(this._imageDirectory, 'product-images')});
  }

  _categoryImageStore() {
    return new ImageStore({directory: path.join(this._imageDirectory, 'category-images')});
  }
}

/**
 * @typedef {object} ModelOrder
 * @property {string} id
 * @property {string} invoiceId
 * @property {string} series
 * @property {number} number
 * @property {string} formatted
 * @property {number} totalCents
 * @property {number} itemCount
 * @property {boolean} cancelled
 * @property {{method: string, tenderedCents: number, changeCents: number, parts: Array<{method: string, amountCents: number}> | null} | null} payment
 */

/**
 * @typedef {object} ShopModel
 * @property {Record<string, number>} stock
 * @property {ModelOrder[]} orders
 * @property {Record<string, number>} lastNumber
 * @property {Record<string, string>} seriesInstant
 */

/**
 * @returns {ShopModel}
 */
export function freshModel() {
  /** @type {Record<string, number>} */
  const stock = {};
  CATALOG.forEach(item => {
    stock[item.barcode] = item.stock;
  });
  return {stock, orders: [], lastNumber: {}, seriesInstant: {}};
}

/**
 * Opens one shop. Call {@link ModelShop#close} when the suite ends.
 * @returns {ModelShop}
 */
export function openModelShop() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'openmarket-model-'));
  const clock = new MovableClock(REGISTERED_AT);
  const container = new ModelContainer({
    filename: path.join(directory, 'shop.sqlite'),
    clock,
    imageDirectory: directory
  });
  const category = shopCategory('model-cat', 'Counter');
  const products = CATALOG.map(item => Product.create({
    barcode: item.barcode,
    name: item.name,
    description: '',
    price: Money.ofCents(item.priceCents),
    basePrice: Money.ofCents(item.basePriceCents),
    stock: item.stock,
    stockMin: item.stockMin,
    weighted: item.weighted,
    category,
    status: ProductStatus.ENABLED
  }));
  const shop = new ModelShop({directory, clock, container, category, products});
  shop.start();
  return shop;
}

class ModelShop {
  /**
   * @param {{directory: string, clock: MovableClock, container: ModelContainer, category: import('../../openMarket/domain/category/Category').default, products: import('../../openMarket/domain/product/Product').default[]}} deps
   */
  constructor({directory, clock, container, category, products}) {
    this._directory = directory;
    this._clock = clock;
    this._container = container;
    this._category = category;
    this._products = products;
    /** @type {ProductWithLowStock[]} */
    this.events = [];
    this._subscription = null;
    this._started = false;
  }

  /**
   * Plugin delivery, then sale statistics, then the dispatcher. Same order as the facade.
   * The clock is at {@link REGISTERED_AT} so later sales are not treated as historical.
   */
  start() {
    if (this._started) {
      return;
    }
    this._started = true;
    const use = key => this._container.getInstance({key});
    this._createOrder = use('createOrderUseCase');
    this._addStock = use('addStockProduct');
    this._cancelInvoice = use('cancelInvoice');
    this._peekNext = use('peekNextInvoiceNumber');
    this._listOrders = use('listAllOrdersUseCase');
    this._listProducts = use('listAllProductsUseCase');
    this._sales = use('productSaleStatisticsUseCase');
    this._invoices = use('invoiceRepository');
    this._bus = use('domainEventBus');
    this._dispatcher = use('domainEventDispatcher');
    this._transaction = use('transaction');
    this._database = use('sqliteConnection').database;
    this._subscription = this._bus.ofType(ProductWithLowStock).subscribe(event => {
      this.events.push(event);
    });
    use('pluginHost').start();
    use('recordProductSales').start();
    this._dispatcher.start();
  }

  /** Drops shop rows and puts the catalog back. The clock returns to {@link RUN_START}. */
  reset() {
    this._clock.moveTo(RUN_START);
    this.events = [];
    seedShop(this._container, {categories: [this._category], products: this._products});
  }

  close() {
    if (this._subscription) {
      this._subscription.unsubscribe();
      this._subscription = null;
    }
    if (this._dispatcher) {
      this._dispatcher.stop();
    }
    if (this._database) {
      this._database.close();
    }
    fs.rmSync(this._directory, {recursive: true, force: true});
  }

  /** Clears low-stock events seen since the previous command. */
  beginEvents() {
    this.events = [];
  }

  /** @returns {string} */
  now() {
    return this._clock.now();
  }

  /**
   * @param {string} instant
   */
  moveTo(instant) {
    this._clock.moveTo(instant);
  }

  /** The invoice series CreateOrder would use at the current instant: the shop-local year. */
  series() {
    return this._clock.zonedNow().date.slice(0, 4);
  }

  /**
   * @param {string} barcode
   * @param {number} units
   */
  addStock(barcode, units) {
    this.run(this._addStock.addStock({barcode, quantity: units}));
  }

  /**
   * @param {{lines: object[], payment?: object}} command
   * @returns {import('../../openMarket/domain/order/Order').default}
   */
  sell(command) {
    return this.run(this._createOrder.createOrder(command));
  }

  /**
   * @param {string} id
   * @returns {import('../../openMarket/domain/invoice/Invoice').default}
   */
  cancel(id) {
    return this.run(this._cancelInvoice.cancelInvoice({id}));
  }

  /**
   * @param {string} orderId
   * @returns {import('../../openMarket/domain/invoice/Invoice').default | undefined}
   */
  invoiceForOrder(orderId) {
    return this.run(this._invoices.findByOrderId({orderId}));
  }

  /**
   * @param {ShopModel} model
   */
  matches(model) {
    this._matchProducts(model);
    this._matchOrders(model);
    this._matchSequence(model);
  }

  /**
   * The incremental sale days, a second delivery of one stored order, then a rebuild.
   * The three reads are the same. A second OrderCreated for an order already counted
   * does not add the quantity again. rebuildFromOrders replaces the projection from
   * the order lines and lands on that same projection.
   */
  expectStatistics() {
    const before = this._saleRows();
    this._replayOneOrder();
    const afterReplay = this._saleRows();
    if (JSON.stringify(afterReplay) !== JSON.stringify(before)) {
      throw new Error('Delivering an order again changed product_sale_day. Before '
        + JSON.stringify(before) + ' after ' + JSON.stringify(afterReplay));
    }
    this._sales.rebuildFromOrders();
    const rebuilt = this._saleRows();
    if (JSON.stringify(rebuilt) !== JSON.stringify(before)) {
      throw new Error('rebuildFromOrders diverged from the incremental projection. Incremental '
        + JSON.stringify(before) + ' rebuilt ' + JSON.stringify(rebuilt));
    }
  }

  /**
   * @param {{subscribe: Function}} observable
   * @returns {*}
   */
  run(observable) {
    return runNow(observable);
  }

  /**
   * @param {ShopModel} model
   */
  _matchProducts(model) {
    const stored = this.run(this._listProducts.findAll({limit: 10, offset: 0}));
    if (!Array.isArray(stored) || stored.length !== CATALOG.length) {
      throw new Error('Stored catalog has ' + (stored && stored.length) + ' products, model has ' + CATALOG.length);
    }
    CATALOG.forEach(item => {
      const product = stored.find(row => row.barcode === item.barcode);
      if (!product) {
        throw new Error('Stored catalog is missing ' + item.barcode);
      }
      if (!Object.is(product.stock, model.stock[item.barcode])) {
        throw new Error('Stock of ' + item.barcode + ' is ' + product.stock + ', model ' + model.stock[item.barcode]);
      }
      if (!Number.isFinite(product.stock)) {
        throw new Error('Stock of ' + item.barcode + ' is not a finite number: ' + product.stock);
      }
      if (!Object.is(product.stockMin, item.stockMin)) {
        throw new Error('Minimum of ' + item.barcode + ' is ' + product.stockMin + ', catalog ' + item.stockMin);
      }
    });
  }

  /**
   * @param {ShopModel} model
   */
  _matchOrders(model) {
    const page = this.run(this._listOrders.find(new OrdersQuery({
      from: ORDER_FROM,
      to: ORDER_TO,
      limit: 100,
      offset: 0
    })));
    if (page.total !== model.orders.length || page.items.length !== model.orders.length) {
      throw new Error('Stored ' + page.total + ' orders (' + page.items.length + ' listed), model ' + model.orders.length);
    }
    /** @type {Map<string, import('../../openMarket/domain/order/OrderView').default>} */
    const byId = new Map();
    page.items.forEach(item => byId.set(item.orderId, item));
    if (byId.size !== model.orders.length) {
      throw new Error('Stored order ids are not unique');
    }
    model.orders.forEach(expected => {
      const item = byId.get(expected.id);
      if (!item) {
        throw new Error('Stored orders are missing ' + expected.id);
      }
      if (item.totalCents !== expected.totalCents) {
        throw new Error('Order ' + expected.id + ' total is ' + item.totalCents + ', model ' + expected.totalCents);
      }
      if (item.invoiceNumber !== expected.formatted) {
        throw new Error('Order ' + expected.id + ' invoice is ' + item.invoiceNumber + ', model ' + expected.formatted);
      }
      if (item.cancelled !== expected.cancelled) {
        throw new Error('Order ' + expected.id + ' cancelled is ' + item.cancelled + ', model ' + expected.cancelled);
      }
      if (item.paymentMethod !== (expected.payment ? expected.payment.method : null)) {
        throw new Error('Order ' + expected.id + ' payment is ' + item.paymentMethod
          + ', model ' + (expected.payment ? expected.payment.method : null));
      }
      if (item.itemCount !== expected.itemCount) {
        throw new Error('Order ' + expected.id + ' has ' + item.itemCount + ' lines, model ' + expected.itemCount);
      }
      const order = this.run(this._listOrders.findById({id: expected.id}));
      if (!order || !order.isPlaced()) {
        throw new Error('Order ' + expected.id + ' is not stored as placed');
      }
      if (order.total.cents !== expected.totalCents) {
        throw new Error('Order ' + expected.id + ' aggregate total is ' + order.total.cents + ', model ' + expected.totalCents);
      }
      const summed = order.lines.reduce((sum, line) => sum + line.amount.cents, 0);
      if (summed !== order.total.cents) {
        throw new Error('Order ' + expected.id + ' lines sum to ' + summed + ', total ' + order.total.cents);
      }
      const payment = order.payment;
      if (expected.payment == null) {
        if (payment != null) {
          throw new Error('Order ' + expected.id + ' stored a payment the model does not have');
        }
        return;
      }
      if (!payment) {
        throw new Error('Order ' + expected.id + ' has no payment, model ' + expected.payment.method);
      }
      if (payment.method !== expected.payment.method
        || payment.tenderedCents !== expected.payment.tenderedCents
        || payment.changeCents !== expected.payment.changeCents
        || JSON.stringify(payment.parts) !== JSON.stringify(expected.payment.parts)) {
        throw new Error('Order ' + expected.id + ' payment is ' + JSON.stringify({
          method: payment.method,
          tenderedCents: payment.tenderedCents,
          changeCents: payment.changeCents,
          parts: payment.parts
        }) + ', model ' + JSON.stringify(expected.payment));
      }
    });
  }

  /**
   * Numbers already issued are 1..n per series, with no gap and no reuse.
   * Peek, through the use case, is the next number. The clock is restored.
   * @param {ShopModel} model
   */
  _matchSequence(model) {
    /** @type {Record<string, number[]>} */
    const issued = {};
    model.orders.forEach(order => {
      const numbers = issued[order.series] || [];
      numbers.push(order.number);
      issued[order.series] = numbers;
    });
    Object.keys(issued).forEach(series => {
      issued[series].forEach((number, index) => {
        if (number !== index + 1) {
          throw new Error('Series ' + series + ' issued ' + issued[series].join(', ') + ' instead of 1..' + issued[series].length);
        }
      });
    });
    const formatted = model.orders.map(order => order.formatted);
    if (new Set(formatted).size !== formatted.length) {
      throw new Error('Invoice numbers were reused: ' + formatted.join(', '));
    }
    const saved = this.now();
    /** @type {Record<string, string>} */
    const instants = {...model.seriesInstant};
    const current = this.series();
    if (!Object.prototype.hasOwnProperty.call(instants, current)) {
      instants[current] = saved;
    }
    try {
      Object.keys(instants).forEach(series => {
        this._clock.moveTo(instants[series]);
        if (this.series() !== series) {
          throw new Error('Instant ' + instants[series] + ' is series ' + this.series() + ', expected ' + series);
        }
        const peeked = this.run(this._peekNext.peek());
        const next = (issued[series] || []).length + 1;
        const expected = new InvoiceNumber({series, number: next}).formatted;
        if (peeked !== expected) {
          throw new Error('Peek of ' + series + ' is ' + peeked + ', model ' + expected);
        }
      });
    } finally {
      this._clock.moveTo(saved);
    }
  }

  /** @returns {Array<{barcode: string, name: string, soldOn: string, quantity: number, amountCents: number | null}>} */
  _saleRows() {
    return this._database.prepare(
      'SELECT barcode, name, sold_on AS soldOn, quantity, amount_cents AS amountCents ' +
      'FROM product_sale_day ORDER BY barcode, sold_on'
    ).all();
  }

  /**
   * Saves the same OrderCreated the sale already delivered and dispatches it.
   * The statistics subscriber claims the order id, so the counters stay put.
   */
  _replayOneOrder() {
    const page = this.run(this._listOrders.find(new OrdersQuery({
      from: ORDER_FROM,
      to: ORDER_TO,
      limit: 1,
      offset: 0
    })));
    if (!page.items.length) {
      return;
    }
    const order = this.run(this._listOrders.findById({id: page.items[0].orderId}));
    if (!order) {
      throw new Error('Listed order ' + page.items[0].orderId + ' could not be loaded');
    }
    const lines = order.lines.map(line => ({
      barcode: line.barcode,
      name: line.name,
      price: line.price.toEuros(),
      quantity: line.quantity.units,
      amount: line.amount.toEuros(),
      priceCents: line.price.cents,
      quantityMilli: line.quantity.milli,
      amountCents: line.amount.cents
    }));
    this.run(this._transaction.run(() => {
      this._bus.save(new OrderCreated({id: order.id, createdAt: order.createdAt, lines}));
      return Rx.Observable.of(null);
    }));
    this._bus.raise();
    this._dispatcher.dispatch();
  }
}
