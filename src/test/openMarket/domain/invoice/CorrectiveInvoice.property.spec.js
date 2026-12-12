import fc from 'fast-check';
import Invoice from '../../../../openMarket/domain/invoice/Invoice';
import InvoiceNumber from '../../../../openMarket/domain/invoice/InvoiceNumber';
import InvalidInvoiceError from '../../../../openMarket/domain/invoice/InvalidInvoiceError';
import Money from '../../../../openMarket/domain/money/Money';
import Quantity from '../../../../openMarket/domain/money/Quantity';
import Order from '../../../../openMarket/domain/order/Order';
import VatRate from '../../../../openMarket/domain/tax/VatRate';
import {describeProperty} from '../../support/propertyConfig';
import {clock, draftOrder, orderDate, orderLine} from '../../support/arbitraries';

/**
 * An F2 refuses negative money. An R5 that reverses every line of that F2
 * cancels the base, the quota, and the gross of each rate.
 * The original simplified invoice is left unchanged.
 */
describeProperty('Corrective invoice properties', () => {
  // property: domain
  it('rejects a negative line on an F2', () => {
    const negative = fc.integer({min: -1_000_000, max: -1});
    fc.assert(fc.property(clock(), negative, (frozen, cents) => {
      const order = Order.restore({
        id: 'order-neg',
        date: orderDate(frozen),
        lines: [{
          barcode: '1',
          name: 'Milk',
          price: Money.ofCents(-cents),
          quantity: Quantity.ofMilli(1000),
          amount: Money.ofCents(cents),
          vatRate: VatRate.standard()
        }]
      });
      try {
        Invoice.issue({
          id: 'f2-neg',
          invoiceNumber: new InvoiceNumber({series: '2026', number: 1}),
          issuedAt: frozen.zonedNow().local,
          issueDate: frozen.zonedNow().date,
          order
        });
        return false;
      } catch (error) {
        return error instanceof InvalidInvoiceError && error.context.field === 'amount';
      }
    }));
  });

  // property: domain
  it('nets a full R5 correction to zero per rate', () => {
    const lines = fc.array(orderLine(), {minLength: 1, maxLength: 6});
    fc.assert(fc.property(clock(), lines, (frozen, input) => {
      const order = draftOrder({id: 'order-1', clock: frozen, lines: input}).place();
      const zoned = frozen.zonedNow();
      const invoice = Invoice.issue({
        id: 'f2',
        invoiceNumber: new InvoiceNumber({series: zoned.date.slice(0, 4), number: 1}),
        issuedAt: zoned.local,
        issueDate: zoned.date,
        order
      });
      const before = invoice.total.cents;
      const corrective = Invoice.correct({
        id: 'r5',
        invoiceNumber: new InvoiceNumber({series: 'R' + zoned.date.slice(0, 4), number: 1}),
        issuedAt: zoned.local,
        issueDate: zoned.date,
        original: invoice,
        lines: invoice.correctingLines(),
        reason: 'Devolución'
      });
      if (invoice.total.cents !== before || invoice.type !== 'F2' || invoice.corrects !== null) {
        return false;
      }
      if (corrective.type !== 'R5' || corrective.orderId !== null) {
        return false;
      }
      if (corrective.corrects.invoiceId !== invoice.id
        || corrective.corrects.invoiceNumber !== invoice.invoiceNumber.formatted
        || corrective.corrects.issueDate !== invoice.issueDate) {
        return false;
      }
      const keys = new Set();
      invoice.breakdown.forEach(row => keys.add(row.rate.key()));
      corrective.breakdown.forEach(row => keys.add(row.rate.key()));
      const balanced = Array.from(keys).every(key => {
        const left = invoice.breakdown.find(row => row.rate.key() === key);
        const right = corrective.breakdown.find(row => row.rate.key() === key);
        const base = (left ? left.base.cents : 0) + (right ? right.base.cents : 0);
        const quota = (left ? left.quota.cents : 0) + (right ? right.quota.cents : 0);
        const gross = (left ? left.gross.cents : 0) + (right ? right.gross.cents : 0);
        return base === 0 && quota === 0 && gross === 0;
      });
      return balanced
        && invoice.total.cents + corrective.total.cents === 0
        && corrective.lines.every(line => line.kind === 'I')
        && invoice.lines.every(line => line.amount.cents >= 0);
    }));
  });
});
