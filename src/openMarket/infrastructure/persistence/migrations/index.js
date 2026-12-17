import baseSchema from './0001-base-schema';
import invoiceLineAmounts from './0002-invoice-line-amounts';
import moneyCents from './0003-money-cents';
import vatRates from './0004-vat-rates';
import invoiceIssuer from './0005-invoice-issuer';
import correctiveSnapshot from './0006-corrective-snapshot';
import orderLineKind from './0007-order-line-kind';
import orderPayment from './0008-order-payment';
import invoiceOrderUnique from './0009-invoice-order-unique';

/**
 * Schema changes in the order an existing database already applied them.
 * Money cents stay ahead of VAT: the VAT breakdown reads the copied cents.
 * @type {Array<{name: string, up: Function}>}
 */
const MIGRATIONS = [
  baseSchema,
  invoiceLineAmounts,
  moneyCents,
  vatRates,
  invoiceIssuer,
  correctiveSnapshot,
  orderLineKind,
  orderPayment,
  invoiceOrderUnique
];

export default MIGRATIONS;
