import {ensureColumn} from './columns';

const ORDER_PAYMENT_MIGRATION = 'order_payment_v1';

/**
 * Adds the payment columns. Existing orders stay unpaid (all three null).
 * The runner records the name once, so a second open does not insert it again.
 * @param {{prepare: Function, exec: Function}} database
 */
function migrateOrderPayment(database) {
  ensureColumn(database, '"order"', 'payment_method', 'TEXT');
  ensureColumn(database, '"order"', 'tendered_cents', 'INTEGER');
  ensureColumn(database, '"order"', 'change_cents', 'INTEGER');
  ensureColumn(database, '"order"', 'payment_parts', 'TEXT');
}

export default {name: ORDER_PAYMENT_MIGRATION, up: migrateOrderPayment};
