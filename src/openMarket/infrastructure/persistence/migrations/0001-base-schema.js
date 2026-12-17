import {ensureColumn} from './columns';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS category (
  id TEXT PRIMARY KEY,
  name TEXT,
  image_name TEXT
);
CREATE TABLE IF NOT EXISTS product (
  barcode TEXT PRIMARY KEY,
  name TEXT,
  description TEXT,
  price REAL,
  base_price REAL,
  price_cents INTEGER,
  base_price_cents INTEGER,
  vat_percent INTEGER NOT NULL DEFAULT 21,
  vat_kind TEXT NOT NULL DEFAULT 'S1',
  vat_cause TEXT,
  stock REAL,
  stock_min REAL,
  status TEXT,
  weighted INTEGER,
  category_id TEXT,
  image_name TEXT
);
CREATE TABLE IF NOT EXISTS "order" (
  id TEXT PRIMARY KEY,
  created_at TEXT,
  total REAL,
  total_cents INTEGER,
  payment_method TEXT,
  tendered_cents INTEGER,
  change_cents INTEGER
);
CREATE TABLE IF NOT EXISTS line (
  order_id TEXT,
  barcode TEXT,
  name TEXT,
  price REAL,
  quantity REAL,
  price_cents INTEGER,
  quantity_milli INTEGER,
  amount_cents INTEGER,
  vat_percent INTEGER NOT NULL DEFAULT 21,
  vat_kind TEXT NOT NULL DEFAULT 'S1',
  vat_cause TEXT,
  kind TEXT NOT NULL DEFAULT 'PRODUCT'
);
CREATE TABLE IF NOT EXISTS product_sale_day (
  barcode TEXT NOT NULL,
  name TEXT NOT NULL,
  sold_on TEXT NOT NULL,
  quantity REAL NOT NULL,
  amount REAL NOT NULL,
  amount_cents INTEGER,
  PRIMARY KEY (barcode, sold_on)
);
CREATE INDEX IF NOT EXISTS product_sale_day_sold_on ON product_sale_day (sold_on);
CREATE TABLE IF NOT EXISTS product_sale_order (
  order_id TEXT PRIMARY KEY
);
CREATE TABLE IF NOT EXISTS domain_event (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  aggregate_id TEXT,
  created_at TEXT NOT NULL,
  dispatched_at TEXT
);
CREATE TABLE IF NOT EXISTS domain_event_subscriber (
  subscriber_name TEXT PRIMARY KEY,
  registered_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS domain_event_processing (
  event_id TEXT NOT NULL,
  subscriber_name TEXT NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (event_id, subscriber_name)
);
CREATE INDEX IF NOT EXISTS domain_event_processing_due
  ON domain_event_processing (subscriber_name, status);
CREATE TABLE IF NOT EXISTS plugin_state (
  plugin_id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL,
  config_json TEXT NOT NULL,
  last_error TEXT
);
CREATE TABLE IF NOT EXISTS plugin_secret (
  plugin_id TEXT NOT NULL,
  key TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  PRIMARY KEY (plugin_id, key)
);
CREATE TABLE IF NOT EXISTS invoice_sequence (
  series TEXT PRIMARY KEY,
  last_number INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS invoice (
  id TEXT PRIMARY KEY,
  series TEXT NOT NULL,
  number INTEGER NOT NULL,
  invoice_number TEXT NOT NULL UNIQUE,
  issued_at TEXT NOT NULL,
  order_id TEXT,
  status TEXT NOT NULL,
  cancelled_at TEXT,
  total REAL NOT NULL,
  total_cents INTEGER,
  issue_date TEXT,
  type TEXT NOT NULL DEFAULT 'F2',
  issuer_json TEXT,
  corrects_invoice_id TEXT,
  corrects_invoice_number TEXT,
  corrects_issue_date TEXT,
  correction_reason TEXT,
  UNIQUE (series, number)
);
CREATE TABLE IF NOT EXISTS setting (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS invoice_line (
  invoice_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  barcode TEXT NOT NULL,
  name TEXT NOT NULL,
  price REAL NOT NULL,
  quantity REAL NOT NULL,
  amount REAL,
  price_cents INTEGER,
  quantity_milli INTEGER,
  amount_cents INTEGER,
  vat_percent INTEGER NOT NULL DEFAULT 21,
  vat_kind TEXT NOT NULL DEFAULT 'S1',
  vat_cause TEXT,
  kind TEXT NOT NULL DEFAULT 'PRODUCT',
  weighted INTEGER,
  PRIMARY KEY (invoice_id, position)
);
CREATE TABLE IF NOT EXISTS invoice_vat (
  invoice_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  kind TEXT NOT NULL,
  percent INTEGER NOT NULL,
  cause TEXT,
  base_cents INTEGER NOT NULL,
  quota_cents INTEGER NOT NULL,
  gross_cents INTEGER NOT NULL,
  PRIMARY KEY (invoice_id, position)
);
CREATE TABLE IF NOT EXISTS schema_migration (
  name TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS invoice_order_id ON invoice (order_id);
`;

const BASE_SCHEMA = 'base_schema';

/**
 * Creates the current tables and the columns that were added ahead of that statement.
 * @param {{exec: Function, prepare: Function}} database
 */
function createBaseSchema(database) {
  database.exec(SCHEMA);
  ensureColumn(database, 'category', 'image_name', 'TEXT');
  ensureColumn(database, 'product', 'image_name', 'TEXT');
  ensureColumn(database, 'domain_event', 'dispatched_at', 'TEXT');
  ensureColumn(database, 'invoice_line', 'amount', 'REAL');
}

export default {name: BASE_SCHEMA, up: createBaseSchema};
