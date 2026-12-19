/** Names this version records in schema_migration. */
export const MONEY_CENTS_MIGRATION = 'money_integer_cents';
export const VAT_RATES_MIGRATION = 'vat_rates_v1';
export const ISSUER_MIGRATION = 'invoice_issuer_v1';
export const ORDER_LINE_KIND_MIGRATION = 'order_line_kind_v1';
export const ORDER_PAYMENT_MIGRATION = 'order_payment_v1';

/**
 * Schema migrations this application knows how to open.
 * A backup that names any other migration was written by a newer version.
 * @returns {string[]}
 */
export default function knownSchemaMigrations() {
  return [
    MONEY_CENTS_MIGRATION,
    VAT_RATES_MIGRATION,
    ISSUER_MIGRATION,
    ORDER_LINE_KIND_MIGRATION,
    ORDER_PAYMENT_MIGRATION
  ];
}
