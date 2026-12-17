import Money from '../../../domain/money/Money';
import VatBreakdown from '../../../domain/tax/VatBreakdown';
import {ensureColumn, hasColumn} from './columns';
import {dropInvoiceGuards} from './invoiceGuards';

const VAT_RATES_MIGRATION = 'vat_rates_v1';

/**
 * Gives every product, order line and invoice line a 21 % S1 rate, and stores
 * one 21 % breakdown for invoices that were issued before VAT existed.
 * Historic rates are assumed. A second open finds the schema_migration row and skips.
 * @param {{prepare: Function, exec: Function}} database
 */
function migrateVatRates(database) {
  ensureColumn(database, 'product', 'vat_percent', "INTEGER NOT NULL DEFAULT 21");
  ensureColumn(database, 'product', 'vat_kind', "TEXT NOT NULL DEFAULT 'S1'");
  ensureColumn(database, 'product', 'vat_cause', 'TEXT');
  ensureColumn(database, 'line', 'vat_percent', "INTEGER NOT NULL DEFAULT 21");
  ensureColumn(database, 'line', 'vat_kind', "TEXT NOT NULL DEFAULT 'S1'");
  ensureColumn(database, 'line', 'vat_cause', 'TEXT');
  ensureColumn(database, 'invoice_line', 'vat_percent', "INTEGER NOT NULL DEFAULT 21");
  ensureColumn(database, 'invoice_line', 'vat_kind', "TEXT NOT NULL DEFAULT 'S1'");
  ensureColumn(database, 'invoice_line', 'vat_cause', 'TEXT');
  database.exec(`CREATE TABLE IF NOT EXISTS invoice_vat (
    invoice_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    kind TEXT NOT NULL,
    percent INTEGER NOT NULL,
    cause TEXT,
    base_cents INTEGER NOT NULL,
    quota_cents INTEGER NOT NULL,
    gross_cents INTEGER NOT NULL,
    PRIMARY KEY (invoice_id, position)
  )`);
  const applied = database.prepare('SELECT name FROM schema_migration WHERE name = ?').get(VAT_RATES_MIGRATION);
  if (applied) {
    return;
  }
  if (!hasColumn(database, 'invoice', 'id') || !hasColumn(database, 'invoice_line', 'invoice_id')) {
    return;
  }
  dropInvoiceGuards(database);
  const insert = database.prepare(
    'INSERT INTO invoice_vat (invoice_id, position, kind, percent, cause, base_cents, quota_cents, gross_cents) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const invoices = database.prepare('SELECT id FROM invoice').all();
  invoices.forEach(invoice => {
    const present = database.prepare('SELECT 1 AS present FROM invoice_vat WHERE invoice_id = ?').get(invoice.id);
    if (present) {
      return;
    }
    const lines = database.prepare(
      'SELECT amount, amount_cents, vat_percent, vat_kind, vat_cause FROM invoice_line WHERE invoice_id = ? ORDER BY position'
    ).all(invoice.id);
    const breakdown = VatBreakdown.fromLines(lines.map(line => ({
      amount: line.amount_cents == null ? Money.fromEuros(line.amount == null ? 0 : line.amount) : Money.ofCents(Number(line.amount_cents)),
      vatRate: {
        percent: line.vat_percent == null ? 21 : Number(line.vat_percent),
        kind: line.vat_kind || 'S1',
        cause: line.vat_cause
      }
    })));
    breakdown.forEach((row, position) => {
      insert.run(
        invoice.id,
        position,
        row.rate.kind,
        row.rate.percent,
        row.rate.cause,
        row.base.cents,
        row.quota.cents,
        row.gross.cents
      );
    });
  });
}

export default {name: VAT_RATES_MIGRATION, up: migrateVatRates};
