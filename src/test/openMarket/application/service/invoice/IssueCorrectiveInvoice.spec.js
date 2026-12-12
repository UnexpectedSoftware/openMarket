import {expect} from 'chai';
import * as Rx from 'rxjs';
import Invoice from '../../../../../openMarket/domain/invoice/Invoice';
import InvoiceNumber from '../../../../../openMarket/domain/invoice/InvoiceNumber';
import InvoiceIssued from '../../../../../openMarket/domain/event/InvoiceIssued';
import Order from '../../../../../openMarket/domain/order/Order';
import Money from '../../../../../openMarket/domain/money/Money';
import Quantity from '../../../../../openMarket/domain/money/Quantity';
import ErrorCode from '../../../../../openMarket/domain/error/ErrorCode';
import DomainEventBus from '../../../../../openMarket/domain/service/DomainEventBus';
import {memoryDomainEventRepository} from '../../../support/domainEventBus';
import FrozenClock from '../../../support/FrozenClock';
import IssueCorrectiveInvoice from '../../../../../openMarket/application/service/invoice/IssueCorrectiveInvoice';

const frozen = new FrozenClock('2026-10-15T20:41:07.123Z');

function issuedInvoice() {
  const order = new Order({
    id: 'order-1',
    lines: [{barcode: '0001', name: 'Cola', price: 0.55, quantity: 2}],
    date: '15/10/2026 22:41:07'
  }).place();
  return Invoice.issue({
    id: 'invoice-1',
    invoiceNumber: new InvoiceNumber({series: '2026', number: 7}),
    issuedAt: '2026-10-15T20:41:07+02:00',
    issueDate: '2026-10-15',
    order
  });
}

function harness({invoice, failSave} = {}) {
  const repository = memoryDomainEventRepository();
  const state = {open: false};
  const bus = new DomainEventBus({
    repository,
    identity: {generate: () => 'event-1'},
    clock: frozen,
    inTransaction: () => state.open
  });
  const seen = [];
  bus.ofType(InvoiceIssued).subscribe(event => seen.push(event));
  const saved = [];
  let dispatched = 0;
  let allocated = 0;
  const original = invoice;
  const useCase = new IssueCorrectiveInvoice({
    invoiceRepository: {
      findById() {
        return original ? Rx.Observable.of(original) : Rx.Observable.empty();
      },
      save({invoice: stored}) {
        saved.push(stored);
        return failSave ? Rx.Observable.throw(new Error('disk')) : Rx.Observable.of(stored);
      }
    },
    invoiceSequence: {
      next({series}) {
        allocated += 1;
        return Rx.Observable.of(new InvoiceNumber({series, number: allocated}));
      }
    },
    identity: {generate: () => 'credit-1'},
    clock: frozen,
    domainEventBus: bus,
    transaction: {
      run(work) {
        state.open = true;
        return work().do(
          () => { state.open = false; },
          () => { state.open = false; }
        );
      }
    },
    domainEventDispatcher: {
      dispatch() {
        dispatched += 1;
      }
    }
  });
  return {
    useCase,
    repository,
    seen,
    saved,
    original,
    dispatched: () => dispatched,
    allocated: () => allocated
  };
}

describe('IssueCorrectiveInvoice', () => {
  it('issues an R5 in its own series and leaves the original invoice', done => {
    const {useCase, repository, seen, saved, original, dispatched} = harness({invoice: issuedInvoice()});
    const zoned = frozen.zonedNow();
    useCase.issueCorrectiveInvoice({originalId: 'invoice-1', reason: 'Devolución'}).subscribe(
      invoice => {
        expect(original.total.cents).to.equal(110);
        expect(original.type).to.equal('F2');
        expect(original.status).to.equal('ISSUED');
        expect(saved).to.have.lengthOf(1);
        expect(saved[0].id).to.equal('credit-1');
        expect(invoice.type).to.equal('R5');
        expect(invoice.invoiceNumber.formatted).to.equal('R' + zoned.date.slice(0, 4) + '/000001');
        expect(invoice.issuedAt).to.equal(zoned.local);
        expect(invoice.issueDate).to.equal(zoned.date);
        expect(invoice.orderId).to.equal(null);
        expect(invoice.total.cents).to.equal(-110);
        expect(invoice.lines[0].kind).to.equal('I');
        expect(invoice.lines[0].amount.cents).to.equal(-110);
        expect(invoice.corrects).to.deep.equal({
          invoiceId: 'invoice-1',
          invoiceNumber: '2026/000007',
          issueDate: '2026-10-15'
        });
        expect(seen).to.have.lengthOf(1);
        expect(seen[0]).to.be.instanceof(InvoiceIssued);
        expect(seen[0].schemaVersion).to.equal(1);
        expect(seen[0].type).to.equal('R5');
        expect(seen[0].invoiceId).to.equal('credit-1');
        expect(seen[0].orderId).to.equal(null);
        expect(seen[0].totalCents).to.equal(-110);
        expect(seen[0].lines[0].amountCents).to.equal(-110);
        expect(seen[0].vatBreakdown[0].baseCents + seen[0].vatBreakdown[0].quotaCents)
          .to.equal(seen[0].vatBreakdown[0].grossCents);
        expect(seen[0].corrects).to.deep.equal(invoice.corrects);
        expect(seen[0].currency).to.equal('EUR');
        expect(repository.events).to.have.lengthOf(1);
        expect(repository.events[0].type).to.equal('InvoiceIssued');
        expect(repository.events[0].aggregateId).to.equal('credit-1');
        expect(dispatched()).to.equal(1);
      },
      error => done(error),
      () => done()
    );
  });

  it('stores a partial difference line the caller supplies', done => {
    const {useCase, original} = harness({invoice: issuedInvoice()});
    useCase.issueCorrectiveInvoice({
      originalId: 'invoice-1',
      lines: [{
        barcode: '0001',
        name: 'Cola',
        price: Money.ofCents(55),
        quantity: Quantity.ofMilli(1000),
        amount: Money.ofCents(-55)
      }]
    }).subscribe(
      invoice => {
        expect(original.total.cents).to.equal(110);
        expect(invoice.total.cents).to.equal(-55);
        expect(invoice.lines).to.have.lengthOf(1);
        expect(invoice.lines[0].kind).to.equal('I');
        expect(invoice.lines[0].amount.cents).to.equal(-55);
      },
      error => done(error),
      () => done()
    );
  });

  it('publishes nothing when the invoice does not exist', done => {
    const {useCase, seen, saved, dispatched, allocated} = harness();
    useCase.issueCorrectiveInvoice({originalId: 'missing'}).subscribe(
      () => done(new Error('should fail')),
      error => {
        expect(error.code).to.equal(ErrorCode.INVOICE_NOT_FOUND);
        expect(seen).to.have.lengthOf(0);
        expect(saved).to.have.lengthOf(0);
        expect(allocated()).to.equal(0);
        expect(dispatched()).to.equal(0);
        done();
      }
    );
  });

  it('does not save a corrective of a cancelled invoice', done => {
    const invoice = issuedInvoice();
    invoice.cancel({cancelledAt: '2026-10-15T21:00:00+02:00'});
    const {useCase, seen, saved, repository, dispatched} = harness({invoice});
    useCase.issueCorrectiveInvoice({originalId: 'invoice-1'}).subscribe(
      () => done(new Error('should fail')),
      error => {
        expect(error.code).to.equal(ErrorCode.INVOICE_INVALID);
        expect(invoice.status).to.equal('CANCELLED');
        expect(seen).to.have.lengthOf(0);
        expect(saved).to.have.lengthOf(0);
        expect(repository.events).to.have.lengthOf(0);
        expect(dispatched()).to.equal(0);
        done();
      }
    );
  });
});
