import Money from '../../../domain/money/Money';
import Quantity from '../../../domain/money/Quantity';
import {dropInvoiceGuards} from './invoiceGuards';

const INVOICE_LINE_AMOUNT = 'invoice_line_amount_v1';

/**
 * Fills line amounts that were never stored. Runs once per row: a later open
 * leaves a stored amount alone, including one that no longer matches price times quantity.
 * The fill uses the same cents product as an order total.
 * @param {{prepare: Function, exec: Function}} database
 */
function backfillInvoiceLineAmounts(database) {
  const pending = database.prepare(
    'SELECT invoice_id, position, price, quantity FROM invoice_line WHERE amount IS NULL'
  ).all();
  if (pending.length === 0) {
    return;
  }
  dropInvoiceGuards(database);
  const update = database.prepare(
    'UPDATE invoice_line SET amount = ? WHERE invoice_id = ? AND position = ? AND amount IS NULL'
  );
  pending.forEach(row => {
    const amount = Money.fromEuros(row.price).times(Quantity.fromDecimal(row.quantity));
    update.run(amount.toEuros(), row.invoice_id, row.position);
  });
}

export default {name: INVOICE_LINE_AMOUNT, up: backfillInvoiceLineAmounts};
