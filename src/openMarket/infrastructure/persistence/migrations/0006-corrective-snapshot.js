import {ensureColumn} from './columns';

const INVOICE_CORRECTIVE_SNAPSHOT = 'invoice_corrective_snapshot_v1';

/**
 * Keeps the simplified invoice an R5 names, and the reason, on the invoice row.
 * @param {{prepare: Function, exec: Function}} database
 */
function migrateCorrectiveSnapshot(database) {
  ensureColumn(database, 'invoice', 'corrects_invoice_number', 'TEXT');
  ensureColumn(database, 'invoice', 'corrects_issue_date', 'TEXT');
  ensureColumn(database, 'invoice', 'correction_reason', 'TEXT');
}

export default {name: INVOICE_CORRECTIVE_SNAPSHOT, up: migrateCorrectiveSnapshot};
