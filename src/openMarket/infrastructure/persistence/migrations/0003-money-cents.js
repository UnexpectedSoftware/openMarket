import Money from '../../../domain/money/Money';
import Quantity from '../../../domain/money/Quantity';
import {ensureColumn, hasColumn} from './columns';
import {dropInvoiceGuards} from './invoiceGuards';

const MONEY_CENTS_MIGRATION = 'money_integer_cents';

/**
 * Copies stored euro amounts into integer cents. Issued invoice amounts are
 * copied, not recalculated. A second open finds the schema_migration row and skips.
 * @param {{prepare: Function, exec: Function}} database
 */
function migrateMoneyCents(database) {
  ensureColumn(database, 'product', 'price_cents', 'INTEGER');
  ensureColumn(database, 'product', 'base_price_cents', 'INTEGER');
  ensureColumn(database, '"order"', 'total_cents', 'INTEGER');
  ensureColumn(database, 'line', 'price_cents', 'INTEGER');
  ensureColumn(database, 'line', 'quantity_milli', 'INTEGER');
  ensureColumn(database, 'line', 'amount_cents', 'INTEGER');
  ensureColumn(database, 'product_sale_day', 'amount_cents', 'INTEGER');
  ensureColumn(database, 'invoice', 'total_cents', 'INTEGER');
  ensureColumn(database, 'invoice_line', 'price_cents', 'INTEGER');
  ensureColumn(database, 'invoice_line', 'quantity_milli', 'INTEGER');
  ensureColumn(database, 'invoice_line', 'amount_cents', 'INTEGER');
  const applied = database.prepare(
    'SELECT name FROM schema_migration WHERE name = ?'
  ).get(MONEY_CENTS_MIGRATION);
  if (applied) {
    return;
  }
  // Stored REAL values are copied from their decimal text. SQLite ROUND(real * 100)
  // can turn a stored 6.47 into 648. Order lines never stored an amount, so their
  // cents use the same toFixed product the old total used.
  if (hasColumn(database, 'product', 'price')) {
    const products = database.prepare('SELECT rowid AS rowid, price, base_price FROM product').all();
    const update = database.prepare(
      'UPDATE product SET price_cents = ?, base_price_cents = ? WHERE rowid = ?'
    );
    products.forEach(row => {
      update.run(storedCents(row.price), storedCents(row.base_price), row.rowid);
    });
  }
  if (hasColumn(database, '"order"', 'total')) {
    const orders = database.prepare('SELECT rowid AS rowid, total FROM "order"').all();
    const update = database.prepare('UPDATE "order" SET total_cents = ? WHERE rowid = ?');
    orders.forEach(row => update.run(storedCents(row.total), row.rowid));
  }
  if (hasColumn(database, 'line', 'price') && hasColumn(database, 'line', 'quantity')) {
    const lines = database.prepare('SELECT rowid AS rowid, price, quantity FROM line').all();
    const update = database.prepare(
      'UPDATE line SET price_cents = ?, quantity_milli = ?, amount_cents = ? WHERE rowid = ?'
    );
    lines.forEach(row => {
      update.run(
        storedCents(row.price),
        storedMilli(row.quantity),
        historicalLineCents(row.price, row.quantity),
        row.rowid
      );
    });
  }
  if (hasColumn(database, 'product_sale_day', 'amount')) {
    const days = database.prepare('SELECT rowid AS rowid, amount FROM product_sale_day').all();
    const update = database.prepare('UPDATE product_sale_day SET amount_cents = ? WHERE rowid = ?');
    days.forEach(row => update.run(storedCents(row.amount), row.rowid));
  }
  dropInvoiceGuards(database);
  if (hasColumn(database, 'invoice', 'total')) {
    const invoices = database.prepare('SELECT rowid AS rowid, total FROM invoice').all();
    const update = database.prepare('UPDATE invoice SET total_cents = ? WHERE rowid = ?');
    invoices.forEach(row => update.run(storedCents(row.total), row.rowid));
  }
  if (hasColumn(database, 'invoice_line', 'amount')) {
    const invoiceLines = database.prepare(
      'SELECT rowid AS rowid, price, quantity, amount FROM invoice_line'
    ).all();
    const update = database.prepare(
      'UPDATE invoice_line SET price_cents = ?, quantity_milli = ?, amount_cents = ? WHERE rowid = ?'
    );
    invoiceLines.forEach(row => {
      update.run(
        storedCents(row.price),
        storedMilli(row.quantity),
        storedCents(row.amount),
        row.rowid
      );
    });
  }
}

/**
 * Cents for a stored euro amount. The text of the number is parsed, not multiplied.
 * @param {number | string | null | undefined} value
 * @returns {number}
 */
function storedCents(value) {
  if (value == null || value === '') {
    return 0;
  }
  return Money.fromEuros(String(value)).cents;
}

/**
 * @param {number | string | null | undefined} value
 * @returns {number}
 */
function storedMilli(value) {
  if (value == null || value === '') {
    return 0;
  }
  return Quantity.fromDecimal(String(value)).milli;
}

/**
 * The line total the previous float total used, rounded to euro cents.
 * @param {number | null} price
 * @param {number | null} quantity
 * @returns {number}
 */
function historicalLineCents(price, quantity) {
  const places = 2;
  const euros = Number((Number(price) * Number(quantity)).toFixed(places));
  return storedCents(euros);
}

export default {name: MONEY_CENTS_MIGRATION, up: migrateMoneyCents};
