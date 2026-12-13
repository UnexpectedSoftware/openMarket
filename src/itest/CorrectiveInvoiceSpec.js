import {expect} from 'chai';
import 'rxjs/add/operator/map';
import 'rxjs/add/operator/mergeMap';
import openMarket from '../openMarket/application/index';
import container from '../openMarket/infrastructure/dic/Container';
import ErrorCode from '../openMarket/domain/error/ErrorCode';
import SystemClock from '../openMarket/infrastructure/service/SystemClock';
import seedShop from '../test/openMarket/support/seedShop';
import {shopCategory, shopProduct} from '../test/openMarket/support/catalog';

const database = container.getInstance({key: 'sqliteConnection'}).database;
const createOrder = openMarket.get('orders_create_use_case');
const cancelInvoice = openMarket.get('invoices_cancel_use_case');
const issueCorrective = openMarket.get('invoices_issue_corrective_use_case');
const invoiceRepository = container.getInstance({key: 'invoiceRepository'});

const product = shopProduct({
  barcode: '0001',
  name: 'Coca-Cola',
  price: '1.21',
  basePrice: '0.50',
  stock: 100,
  stockMin: 10
});

function placeOrder() {
  return createOrder.createOrder({
    lines: [{barcode: '0001', name: 'Coca-Cola', price: '1.21', quantity: 2}]
  });
}

function stock() {
  return database.prepare('SELECT stock FROM product WHERE barcode = ?').get('0001').stock;
}

function correctiveSeriesCount() {
  return database.prepare(
    "SELECT COUNT(*) AS total FROM invoice_sequence WHERE series LIKE 'R%'"
  ).get().total;
}

describe('Corrective invoice', () => {
  beforeEach(() => {
    seedShop(container, {categories: [shopCategory('1')], products: [product]});
  });

  afterEach(() => {
    seedShop(container);
  });

  it('stores an R5 with negative amounts and reads it back', done => {
    const year = new SystemClock().zonedNow().date.slice(0, 4);
    placeOrder().mergeMap(order => invoiceRepository.findByOrderId({orderId: order.id}).map(original => ({order, original})))
      .mergeMap(({order, original}) => issueCorrective.issueCorrectiveInvoice({
        originalId: original.id,
        reason: 'Devolución'
      }).map(corrective => ({order, original, corrective})))
      .mergeMap(({order, original, corrective}) => invoiceRepository.findById({id: corrective.id})
        .mergeMap(stored => invoiceRepository.findById({id: original.id}).map(again => ({
          order, original, corrective, stored, again
        }))))
      .subscribe(
        ({original, corrective, stored, again}) => {
          expect(corrective.type).to.equal('R5');
          expect(corrective.invoiceNumber.series).to.equal('R' + year);
          expect(corrective.invoiceNumber.formatted).to.equal('R' + year + '/000001');
          expect(corrective.orderId).to.equal(null);
          expect(corrective.total.cents).to.equal(-242);
          expect(corrective.lines[0].kind).to.equal('I');
          expect(corrective.lines[0].amount.cents).to.equal(-242);
          expect(corrective.breakdown[0].base.cents).to.equal(-200);
          expect(corrective.breakdown[0].quota.cents).to.equal(-42);
          expect(corrective.reason).to.equal('Devolución');
          expect(corrective.corrects.invoiceId).to.equal(original.id);
          expect(corrective.corrects.invoiceNumber).to.equal(original.invoiceNumber.formatted);
          expect(stored.total.cents).to.equal(-242);
          expect(stored.lines[0].amount.cents).to.equal(-242);
          expect(stored.lines[0].kind).to.equal('I');
          expect(stored.breakdown[0].base.cents).to.equal(-200);
          expect(stored.breakdown[0].quota.cents).to.equal(-42);
          expect(stored.corrects).to.deep.equal(corrective.corrects);
          const row = database.prepare(
            'SELECT amount_cents AS amountCents, kind FROM invoice_line WHERE invoice_id = ?'
          ).get(stored.id);
          const vat = database.prepare(
            'SELECT base_cents AS baseCents, quota_cents AS quotaCents, gross_cents AS grossCents FROM invoice_vat WHERE invoice_id = ?'
          ).get(stored.id);
          expect(row.amountCents).to.equal(-242);
          expect(row.kind).to.equal('I');
          expect(vat.baseCents).to.equal(-200);
          expect(vat.quotaCents).to.equal(-42);
          expect(vat.grossCents).to.equal(-242);
          expect(again.type).to.equal('F2');
          expect(again.total.cents).to.equal(242);
          expect(again.status).to.equal('ISSUED');
          expect(again.lines[0].amount.cents).to.equal(242);
          expect(stock()).to.equal(98);
          const event = database.prepare(
            'SELECT payload FROM domain_event WHERE type = ? AND aggregate_id = ?'
          ).get('InvoiceIssued', stored.id);
          const payload = JSON.parse(event.payload);
          expect(payload.schemaVersion).to.equal(1);
          expect(payload.type).to.equal('R5');
          expect(payload.orderId).to.equal(null);
          expect(payload.totalCents).to.equal(-242);
          expect(payload.lines[0].amountCents).to.equal(-242);
          expect(payload.vatBreakdown[0].baseCents).to.equal(-200);
          expect(payload.corrects).to.deep.equal({
            invoiceId: original.id,
            invoiceNumber: original.invoiceNumber.formatted,
            issueDate: original.issueDate
          });
        },
        error => done(error),
        () => done()
      );
  });

  it('keeps the corrective series gap-free and apart from the sale series', done => {
    const year = new SystemClock().zonedNow().date.slice(0, 4);
    placeOrder().mergeMap(() => placeOrder())
      .mergeMap(order => invoiceRepository.findByOrderId({orderId: order.id}))
      .mergeMap(original => issueCorrective.issueCorrectiveInvoice({originalId: original.id})
        .mergeMap(() => issueCorrective.issueCorrectiveInvoice({originalId: original.id})))
      .subscribe(
        second => {
          expect(second.invoiceNumber.formatted).to.equal('R' + year + '/000002');
          const rows = database.prepare(
            'SELECT series, last_number AS lastNumber FROM invoice_sequence ORDER BY series'
          ).all();
          const sale = rows.find(row => row.series === year);
          const credit = rows.find(row => row.series === 'R' + year);
          expect(sale.lastNumber).to.equal(2);
          expect(credit.lastNumber).to.equal(2);
        },
        error => done(error),
        () => done()
      );
  });

  it('gives the corrective number back when the original cannot be corrected', done => {
    placeOrder().mergeMap(order => invoiceRepository.findByOrderId({orderId: order.id}))
      .mergeMap(original => cancelInvoice.cancelInvoice({id: original.id}).map(() => original.id))
      .mergeMap(id => issueCorrective.issueCorrectiveInvoice({originalId: id}))
      .subscribe(
        () => done(new Error('should fail')),
        error => {
          expect(error.code).to.equal(ErrorCode.INVOICE_INVALID);
          expect(correctiveSeriesCount()).to.equal(0);
          expect(stock()).to.equal(98);
          done();
        }
      );
  });
});
