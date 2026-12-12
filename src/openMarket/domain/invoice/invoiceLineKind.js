/**
 * Kind stored on an invoice line.
 * PRODUCT and FREE come from a sale. I is a difference line on a corrective invoice.
 * @param {*} value
 * @returns {'PRODUCT' | 'FREE' | 'I'}
 */
export function invoiceLineKind(value) {
  if (value === 'FREE' || value === 'I') {
    return value;
  }
  return 'PRODUCT';
}
