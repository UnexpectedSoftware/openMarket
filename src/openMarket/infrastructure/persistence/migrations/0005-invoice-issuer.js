import SystemClock from '../../service/SystemClock';
import {ensureColumn, hasColumn} from './columns';
import {dropInvoiceGuards} from './invoiceGuards';

const ISSUER_MIGRATION = 'invoice_issuer_v1';

/**
 * Adds the local issue date and leaves issuer_json null on invoices that
 * were issued before the shop profile existed.
 * @param {{prepare: Function, exec: Function}} database
 */
function migrateIssuer(database) {
  database.exec(`CREATE TABLE IF NOT EXISTS setting (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL
  )`);
  ensureColumn(database, 'invoice', 'issue_date', 'TEXT');
  ensureColumn(database, 'invoice', 'type', "TEXT NOT NULL DEFAULT 'F2'");
  ensureColumn(database, 'invoice', 'issuer_json', 'TEXT');
  ensureColumn(database, 'invoice', 'corrects_invoice_id', 'TEXT');
  const applied = database.prepare('SELECT name FROM schema_migration WHERE name = ?').get(ISSUER_MIGRATION);
  if (applied || !hasColumn(database, 'invoice', 'issued_at')) {
    return;
  }
  const clock = new SystemClock();
  const rows = database.prepare('SELECT id, issued_at FROM invoice WHERE issue_date IS NULL').all();
  if (rows.length > 0) {
    dropInvoiceGuards(database);
    const update = database.prepare('UPDATE invoice SET issue_date = ? WHERE id = ? AND issue_date IS NULL');
    rows.forEach(row => {
      update.run(clock.localDate({instant: row.issued_at}), row.id);
    });
  }
}

export default {name: ISSUER_MIGRATION, up: migrateIssuer};
