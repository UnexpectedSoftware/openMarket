const INVOICE_ORDER_UNIQUE = 'invoice_order_unique_v1';

/**
 * Replaces the plain order index with a unique one. A database created before
 * that change keeps the old index name, so CREATE UNIQUE INDEX IF NOT EXISTS does not replace it.
 * @param {{prepare: Function, exec: Function}} database
 */
function ensureUniqueInvoiceOrder(database) {
  const indexes = database.prepare(`PRAGMA index_list('invoice')`).all();
  const current = indexes.find(index => index.name === 'invoice_order_id');
  if (current && Number(current.unique) === 1) {
    return;
  }
  if (current) {
    database.exec('DROP INDEX invoice_order_id');
  }
  database.exec('CREATE UNIQUE INDEX invoice_order_id ON invoice (order_id)');
}

export default {name: INVOICE_ORDER_UNIQUE, up: ensureUniqueInvoiceOrder};
