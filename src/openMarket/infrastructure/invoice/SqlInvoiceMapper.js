import Invoice from '../../domain/invoice/Invoice';
import InvoiceNumber from '../../domain/invoice/InvoiceNumber';
import {moneyFromColumns, quantityFromColumns} from '../service/storedMoney';
import Money from '../../domain/money/Money';
import {invoiceLineKind} from '../../domain/invoice/invoiceLineKind';

/**
 * Rows from an invoice joined to its lines, ordered by position.
 */
export default class SqlInvoiceMapper {

  /**
   * @param {{rows: Array<{id: string, series: string, number: number, issued_at: string, issue_date?: string | null, type?: string | null, issuer_json?: string | null, corrects_invoice_id?: string | null, corrects_invoice_number?: string | null, corrects_issue_date?: string | null, correction_reason?: string | null, order_id: string | null, status: string, cancelled_at: string | null, total: number, total_cents?: number | null, barcode: string, name: string, price: number, quantity: number, amount: number, price_cents?: number | null, quantity_milli?: number | null, amount_cents?: number | null, vat_percent?: number | null, vat_kind?: string | null, vat_cause?: string | null, kind?: string | null, weighted?: number | null}>, vatRows?: Array<{kind: string, percent: number, cause: string | null, base_cents: number, quota_cents: number, gross_cents: number}>}} params
   * @returns {Invoice}
   */
  toDomain({rows, vatRows}) {
    const first = rows[0];
    return Invoice.restore({
      id: first.id,
      invoiceNumber: new InvoiceNumber({series: first.series, number: Number(first.number)}),
      issuedAt: first.issued_at,
      issueDate: first.issue_date,
      type: first.type,
      issuer: first.issuer_json ? JSON.parse(first.issuer_json) : null,
      corrects: first.corrects_invoice_id ? {
        invoiceId: first.corrects_invoice_id,
        invoiceNumber: first.corrects_invoice_number,
        issueDate: first.corrects_issue_date
      } : null,
      reason: first.correction_reason,
      orderId: first.order_id,
      status: first.status,
      cancelledAt: first.cancelled_at,
      total: moneyFromColumns(first.total_cents, first.total),
      lines: rows.map(row => ({
        kind: invoiceLineKind(row.kind),
        barcode: row.barcode,
        name: row.name,
        price: moneyFromColumns(row.price_cents, row.price),
        quantity: quantityFromColumns(row.quantity_milli, row.quantity),
        amount: moneyFromColumns(row.amount_cents, row.amount),
        vatRate: {
          percent: row.vat_percent,
          kind: row.vat_kind,
          cause: row.vat_cause
        },
        weighted: row.weighted == null ? undefined : Number(row.weighted) === 1
      })),
      breakdown: vatRows && vatRows.length > 0 ? vatRows.map(row => ({
        rate: {kind: row.kind, percent: row.percent, cause: row.cause},
        base: Money.ofCents(Number(row.base_cents)),
        quota: Money.ofCents(Number(row.quota_cents)),
        gross: Money.ofCents(Number(row.gross_cents))
      })) : undefined
    });
  }

}
