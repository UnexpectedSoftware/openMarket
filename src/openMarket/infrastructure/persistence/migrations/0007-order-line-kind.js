import {ensureColumn} from './columns';

const ORDER_LINE_KIND_MIGRATION = 'order_line_kind_v1';

/**
 * Adds the line kind used by Venta libre. Existing rows stay PRODUCT.
 * The runner records the name once, so a second open does not insert it again.
 * `barcode` stays as it is: FREE lines store ''.
 * @param {{prepare: Function, exec: Function}} database
 */
function migrateOrderLineKind(database) {
  ensureColumn(database, 'line', 'kind', "TEXT NOT NULL DEFAULT 'PRODUCT'");
  ensureColumn(database, 'invoice_line', 'kind', "TEXT NOT NULL DEFAULT 'PRODUCT'");
  ensureColumn(database, 'invoice_line', 'weighted', 'INTEGER');
}

export default {name: ORDER_LINE_KIND_MIGRATION, up: migrateOrderLineKind};
