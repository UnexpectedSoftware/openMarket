const INVOICE_GUARD_SQL = `
CREATE TRIGGER IF NOT EXISTS invoice_forbid_rewrite
BEFORE UPDATE OF series, number, invoice_number, issued_at, issue_date, type, issuer_json, corrects_invoice_id, corrects_invoice_number, corrects_issue_date, correction_reason, total, total_cents ON invoice
BEGIN
  SELECT RAISE(ABORT, 'An issued invoice cannot change its number, date, or total');
END;
CREATE TRIGGER IF NOT EXISTS invoice_line_forbid_update
BEFORE UPDATE ON invoice_line
BEGIN
  SELECT RAISE(ABORT, 'An issued invoice line cannot change');
END;
CREATE TRIGGER IF NOT EXISTS invoice_forbid_delete
BEFORE DELETE ON invoice
BEGIN
  SELECT RAISE(ABORT, 'An issued invoice cannot be deleted');
END;
CREATE TRIGGER IF NOT EXISTS invoice_line_forbid_delete
BEFORE DELETE ON invoice_line
BEGIN
  SELECT RAISE(ABORT, 'An issued invoice line cannot be deleted');
END;
CREATE TRIGGER IF NOT EXISTS invoice_vat_forbid_update
BEFORE UPDATE ON invoice_vat
BEGIN
  SELECT RAISE(ABORT, 'An issued invoice VAT breakdown cannot change');
END;
CREATE TRIGGER IF NOT EXISTS invoice_vat_forbid_delete
BEFORE DELETE ON invoice_vat
BEGIN
  SELECT RAISE(ABORT, 'An issued invoice VAT breakdown cannot be deleted');
END;
`;

/** @param {{exec: Function}} database */
export function dropInvoiceGuards(database) {
  database.exec('DROP TRIGGER IF EXISTS invoice_forbid_rewrite');
  database.exec('DROP TRIGGER IF EXISTS invoice_line_forbid_update');
  database.exec('DROP TRIGGER IF EXISTS invoice_forbid_delete');
  database.exec('DROP TRIGGER IF EXISTS invoice_line_forbid_delete');
  database.exec('DROP TRIGGER IF EXISTS invoice_vat_forbid_update');
  database.exec('DROP TRIGGER IF EXISTS invoice_vat_forbid_delete');
}

/** @param {{exec: Function}} database */
export function installInvoiceGuards(database) {
  database.exec(INVOICE_GUARD_SQL);
}
