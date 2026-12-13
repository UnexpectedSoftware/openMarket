import InvoiceStatus from './InvoiceStatus';
import InvoiceNumber from './InvoiceNumber';
import InvalidInvoiceError from './InvalidInvoiceError';
import InvoiceAlreadyCancelledError from './InvoiceAlreadyCancelledError';
import Money from '../money/Money';
import Quantity from '../money/Quantity';
import VatRate from '../tax/VatRate';
import VatBreakdown from '../tax/VatBreakdown';
import InvoiceType from './InvoiceType';
import {invoiceLineKind} from './invoiceLineKind';
/** @typedef {import('../order/Order').default} Order */

/**
 * Shop named on the invoice at the moment it was issued.
 * @typedef {object} InvoiceIssuer
 * @property {string} nif
 * @property {string} legalName
 * @property {string | null} [tradeName]
 * @property {{street?: string, postalCode?: string, city?: string, province?: string, country?: string} | null} [address]
 */

/**
 * One line stored on an invoice. `amount` is the line total in cents, copied from the order.
 * @typedef {object} InvoiceLine
 * @property {'PRODUCT' | 'FREE' | 'I'} [kind]
 * @property {string} barcode
 * @property {string} name
 * @property {Money} price
 * @property {Quantity} quantity
 * @property {Money} amount
 * @property {VatRate | {kind?: string, percent?: number, cause?: string | null}} vatRate
 * @property {boolean} [weighted]
 */

/**
 * The simplified invoice an R5 corrects. Copied at issue time. The original is not changed.
 * @typedef {object} InvoiceCorrection
 * @property {string} invoiceId
 * @property {string} invoiceNumber
 * @property {string} issueDate
 */

/**
 * An issued invoice. The number, the lines, the amounts, the issue time, and the total do not change.
 * Those amounts are stored when the invoice is issued. Loading them does not calculate them again.
 * Cancellation records that the document was withdrawn. It does not edit the document.
 */
export default class Invoice {

  /**
   * Issues a new invoice from a placed order. The number comes from the caller, already allocated.
   * The order's lines are copied. They are not checked again.
   * Line amounts and the total are copied from the order. They are not calculated again.
   * @param {object} params
   * @param {string} params.id
   * @param {InvoiceNumber} params.invoiceNumber
   * @param {string} params.issuedAt Offset timestamp, or a UTC instant for a caller that has not zoned it
   * @param {string} [params.issueDate] Shop-local calendar date `YYYY-MM-DD`
   * @param {InvoiceIssuer | null} [params.issuer]
   * @param {string} [params.type]
   * @param {Order} params.order
   * @returns {Invoice}
   */
  static issue({id, invoiceNumber, issuedAt, issueDate, issuer, type, order}) {
    if (type != null && type !== InvoiceType.F2) {
      throw new InvalidInvoiceError({field: 'type', id: id == null ? undefined : String(id)});
    }
    if (order == null || typeof order.isPlaced !== 'function' || !order.isPlaced()) {
      throw new InvalidInvoiceError({field: 'order', id: id == null ? undefined : String(id)});
    }
    const lines = issuedLines(order.lines);
    return new Invoice({
      id,
      invoiceNumber,
      issuedAt,
      issueDate,
      issuer: issuer || null,
      type: InvoiceType.F2,
      lines,
      orderId: order.id,
      status: InvoiceStatus.ISSUED,
      cancelledAt: null,
      total: order.total,
      breakdown: VatBreakdown.fromLines(lines)
    });
  }

  /**
   * Issues a corrective invoice (R5) for a simplified invoice.
   * The lines are differences and may be negative. The original invoice is not changed.
   * @param {object} params
   * @param {string} params.id
   * @param {InvoiceNumber} params.invoiceNumber
   * @param {string} params.issuedAt
   * @param {string} [params.issueDate]
   * @param {InvoiceIssuer | null} [params.issuer]
   * @param {Invoice} params.original The simplified invoice this document corrects
   * @param {InvoiceLine[]} params.lines Difference lines. Amounts may be negative
   * @param {string | null} [params.reason]
   * @returns {Invoice}
   */
  static correct({id, invoiceNumber, issuedAt, issueDate, issuer, original, lines, reason}) {
    const corrects = correctionOf(original);
    const difference = differenceLines(lines, id == null ? undefined : String(id));
    const total = difference.reduce((sum, line) => sum.plus(line.amount), Money.ofCents(0));
    return new Invoice({
      id,
      invoiceNumber,
      issuedAt,
      issueDate,
      issuer: issuer || null,
      type: InvoiceType.R5,
      lines: difference,
      orderId: null,
      status: InvoiceStatus.ISSUED,
      cancelledAt: null,
      total,
      breakdown: VatBreakdown.fromLines(difference),
      corrects,
      reason
    });
  }

  /**
   * Rebuilds an invoice that was already stored.
   * @param {object} params
   * @param {string} params.id
   * @param {InvoiceNumber} params.invoiceNumber
   * @param {string} params.issuedAt
   * @param {string} [params.issueDate]
   * @param {InvoiceIssuer | null} [params.issuer]
   * @param {string} [params.type]
   * @param {InvoiceCorrection | null} [params.corrects]
   * @param {string | null} [params.reason]
   * @param {InvoiceLine[]} params.lines Stored lines, including each line amount
   * @param {string | null} [params.orderId]
   * @param {string} params.status
   * @param {string | null} [params.cancelledAt]
   * @param {Money | number | string} params.total Stored invoice total
   * @param {Array<{rate: VatRate | object, base: Money | number, quota: Money | number, gross: Money | number}>} [params.breakdown] Stored per-rate breakdown
   * @returns {Invoice}
   */
  static restore({id, invoiceNumber, issuedAt, issueDate, issuer, type, lines, orderId, status, cancelledAt, total, breakdown, corrects, reason}) {
    return new Invoice({
      id, invoiceNumber, issuedAt, issueDate, issuer, type, lines, orderId, status, cancelledAt, total, breakdown, corrects, reason
    });
  }

  /**
   * @param {object} params
   * @param {string} params.id
   * @param {InvoiceNumber} params.invoiceNumber
   * @param {string} params.issuedAt
   * @param {string} [params.issueDate]
   * @param {InvoiceIssuer | null} [params.issuer]
   * @param {string} [params.type]
   * @param {InvoiceCorrection | null} [params.corrects]
   * @param {string | null} [params.reason]
   * @param {InvoiceLine[]} params.lines
   * @param {string | null} [params.orderId]
   * @param {string} params.status
   * @param {string | null} [params.cancelledAt]
   * @param {Money | number | string} params.total
   * @param {Array<{rate: VatRate | object, base: Money | number, quota: Money | number, gross: Money | number}>} [params.breakdown]
   */
  constructor({id, invoiceNumber, issuedAt, issueDate, issuer, type, lines, orderId, status, cancelledAt, total, breakdown, corrects, reason}) {
    const header = invoiceHeader({
      id, invoiceNumber, issuedAt, issueDate, issuer, type, lines, orderId, status, cancelledAt, total, breakdown, corrects, reason
    });
    this._id = header.id;
    this._invoiceNumber = header.invoiceNumber;
    this._issuedAt = header.issuedAt;
    this._issueDate = header.issueDate;
    this._type = header.type;
    /** @type {InvoiceIssuer | null} */
    this._issuer = header.issuer;
    this._corrects = header.corrects;
    this._reason = header.reason;
    this._orderId = header.orderId;
    this._status = header.status;
    this._cancelledAt = header.cancelledAt;
    this._lines = header.lines;
    this._total = header.total;
    this._breakdown = header.breakdown;
  }

  /** @returns {string} */
  get id() {
    return this._id;
  }

  /** @returns {InvoiceNumber} */
  get invoiceNumber() {
    return this._invoiceNumber;
  }

  /** @returns {string} */
  get issuedAt() {
    return this._issuedAt;
  }

  /** @returns {string} */
  get issueDate() {
    return this._issueDate;
  }

  /** @returns {string} */
  get type() {
    return this._type;
  }

  /** @returns {InvoiceIssuer | null} */
  get issuer() {
    return this._issuer ? {...this._issuer, address: this._issuer.address ? {...this._issuer.address} : null} : null;
  }

  /**
   * The simplified invoice this document corrects. Null on an F2.
   * @returns {InvoiceCorrection | null}
   */
  get corrects() {
    return this._corrects ? {...this._corrects} : null;
  }

  /** @returns {string | null} */
  get correctsInvoiceId() {
    return this._corrects ? this._corrects.invoiceId : null;
  }

  /**
   * Why the corrective was issued. Null on an F2 and when the caller gave none.
   * @returns {string | null}
   */
  get reason() {
    return this._reason;
  }

  /**
   * Difference lines that fully reverse this invoice. Each amount is the negation of the stored amount.
   * @returns {InvoiceLine[]}
   */
  correctingLines() {
    return this.lines.map(line => ({
      kind: 'I',
      barcode: line.barcode,
      name: line.name,
      price: line.price,
      quantity: line.quantity,
      amount: Money.ofCents(-line.amount.cents),
      vatRate: line.vatRate,
      weighted: line.weighted === true
    }));
  }

  /** @returns {InvoiceLine[]} */
  get lines() {
    return this._lines.map(line => ({
      kind: invoiceLineKind(line.kind),
      barcode: line.barcode,
      name: line.name,
      price: line.price,
      quantity: line.quantity,
      amount: line.amount,
      vatRate: line.vatRate,
      weighted: line.weighted === true
    }));
  }

  /**
   * Stored per-rate breakdown. Loading an invoice does not calculate it again.
   * @returns {Array<{rate: VatRate, base: Money, quota: Money, gross: Money}>}
   */
  get breakdown() {
    return this._breakdown.map(row => ({
      rate: row.rate,
      base: row.base,
      quota: row.quota,
      gross: row.gross
    }));
  }

  /** @returns {string | null} */
  get orderId() {
    return this._orderId;
  }

  /** @returns {string} */
  get status() {
    return this._status;
  }

  /** @returns {string | null} */
  get cancelledAt() {
    return this._cancelledAt;
  }

  /** @returns {Money} */
  get total() {
    return this._total;
  }

  /**
   * Withdraws the invoice. The number, lines, issue time, and total stay.
   * @param {{cancelledAt: string}} command
   * @returns {Invoice}
   */
  cancel({cancelledAt}) {
    if (this._status === InvoiceStatus.CANCELLED) {
      throw new InvoiceAlreadyCancelledError({
        id: this._id,
        invoiceNumber: this._invoiceNumber.formatted
      });
    }
    if (cancelledAt == null || String(cancelledAt).trim() === '') {
      throw new InvalidInvoiceError({field: 'cancelledAt', id: this._id});
    }
    this._status = InvoiceStatus.CANCELLED;
    this._cancelledAt = String(cancelledAt);
    return this;
  }

}

/**
 * Copies the order lines. Amounts stay the ones the order already rounded.
 * @param {Array<{kind?: 'PRODUCT' | 'FREE', barcode: string, name: string, price: Money, quantity: Quantity, amount: Money, vatRate?: VatRate | object, weighted?: boolean}>} lines
 * @returns {InvoiceLine[]}
 */
function issuedLines(lines) {
  if (!Array.isArray(lines)) {
    return [];
  }
  return lines.map(line => ({
        kind: invoiceLineKind(line.kind),
    barcode: line.barcode == null ? '' : String(line.barcode),
    name: line.name == null ? '' : String(line.name),
    price: Money.from(line.price),
    quantity: Quantity.from(line.quantity),
    amount: Money.from(line.amount),
    vatRate: line.vatRate == null ? VatRate.standard() : VatRate.from(line.vatRate),
    weighted: line.weighted === true
  }));
}

/**
 * Copies stored lines. The amount is the stored money, not price times quantity.
 * @param {InvoiceLine[]} lines
 * @param {string} id
 * @returns {InvoiceLine[]}
 */
function storedLines(lines, id) {
  if (!Array.isArray(lines)) {
    throw new InvalidInvoiceError({field: 'lines', id});
  }
  return lines.map(line => storedLine(line, id));
}

/**
 * @param {InvoiceLine | null | undefined} line
 * @param {string} id
 * @returns {InvoiceLine}
 */
function storedLine(line, id) {
  if (line == null || line.amount == null) {
    throw new InvalidInvoiceError({field: 'amount', id});
  }
  try {
    return {
      kind: invoiceLineKind(line.kind),
      barcode: line.barcode == null ? '' : String(line.barcode),
      name: line.name == null ? '' : String(line.name),
      price: Money.from(line.price == null ? 0 : line.price),
      quantity: Quantity.from(line.quantity == null ? 0 : line.quantity),
      amount: Money.from(line.amount),
      vatRate: line.vatRate == null ? VatRate.standard() : VatRate.from(line.vatRate),
      weighted: line.weighted === true
    };
  } catch (error) {
    throw new InvalidInvoiceError({field: 'amount', id});
  }
}

/**
 * Fields stored on an invoice after the identity and money checks.
 * @typedef {object} InvoiceHeader
 * @property {string} id
 * @property {InvoiceNumber} invoiceNumber
 * @property {string} issuedAt
 * @property {string} issueDate
 * @property {string} type
 * @property {InvoiceIssuer | null} issuer
 * @property {InvoiceCorrection | null} corrects
 * @property {string | null} reason
 * @property {string | null} orderId
 * @property {string} status
 * @property {string | null} cancelledAt
 * @property {InvoiceLine[]} lines
 * @property {Money} total
 * @property {Array<{rate: VatRate, base: Money, quota: Money, gross: Money}>} breakdown
 */

/**
 * Checks the document's identity, type, and money, then returns the fields to store.
 * @param {object} params
 * @param {string} params.id
 * @param {InvoiceNumber} params.invoiceNumber
 * @param {string} params.issuedAt
 * @param {string} [params.issueDate]
 * @param {InvoiceIssuer | null} [params.issuer]
 * @param {string} [params.type]
 * @param {InvoiceLine[]} params.lines
 * @param {string | null} [params.orderId]
 * @param {string} params.status
 * @param {string | null} [params.cancelledAt]
 * @param {Money | number | string} params.total
 * @param {Array<{rate: VatRate | object, base: Money | number, quota: Money | number, gross: Money | number}>} [params.breakdown]
 * @param {InvoiceCorrection | null} [params.corrects]
 * @param {string | null} [params.reason]
 * @returns {InvoiceHeader}
 */
function invoiceHeader(params) {
  const id = requireId(params.id);
  requireInvoiceNumber(params.invoiceNumber, id);
  const issuedAt = requireIssuedAt(params.issuedAt, id);
  const cancelledAt = requireCancellation(params.status, params.cancelledAt, id);
  const type = requireType(params.type, id);
  const lines = storedLines(params.lines, id);
  const total = storedTotal(params.total, id);
  guardAmounts(type, lines, total, id);
  return {
    id,
    invoiceNumber: params.invoiceNumber,
    issuedAt,
    issueDate: params.issueDate || issuedAt.slice(0, 10),
    type,
    issuer: params.issuer || null,
    corrects: storedCorrects(params.corrects, id, type),
    reason: storedReason(params.reason),
    orderId: blank(params.orderId) ? null : String(params.orderId),
    status: params.status,
    cancelledAt,
    lines,
    total,
    breakdown: storedBreakdown(params.breakdown, lines)
  };
}

/**
 * @param {*} value
 * @returns {boolean}
 */
function blank(value) {
  return value == null || String(value).trim() === '';
}

/**
 * @param {*} id
 * @returns {string}
 */
function requireId(id) {
  if (blank(id)) {
    throw new InvalidInvoiceError({field: 'id'});
  }
  return String(id);
}

/**
 * @param {*} invoiceNumber
 * @param {string} id
 */
function requireInvoiceNumber(invoiceNumber, id) {
  if (!(invoiceNumber instanceof InvoiceNumber)) {
    throw new InvalidInvoiceError({field: 'invoiceNumber', id});
  }
}

/**
 * @param {*} issuedAt
 * @param {string} id
 * @returns {string}
 */
function requireIssuedAt(issuedAt, id) {
  if (blank(issuedAt)) {
    throw new InvalidInvoiceError({field: 'issuedAt', id});
  }
  return String(issuedAt);
}

/**
 * @param {*} status
 * @param {*} cancelledAt
 * @param {string} id
 * @returns {string | null}
 */
function requireCancellation(status, cancelledAt, id) {
  if (status !== InvoiceStatus.ISSUED && status !== InvoiceStatus.CANCELLED) {
    throw new InvalidInvoiceError({field: 'status', id});
  }
  const stamp = blank(cancelledAt) ? '' : String(cancelledAt).trim();
  if (status === InvoiceStatus.CANCELLED && stamp === '') {
    throw new InvalidInvoiceError({field: 'cancelledAt', id});
  }
  if (status === InvoiceStatus.ISSUED && stamp !== '') {
    throw new InvalidInvoiceError({field: 'cancelledAt', id});
  }
  return status === InvoiceStatus.CANCELLED ? stamp : null;
}

/**
 * @param {*} type
 * @param {string} id
 * @returns {string}
 */
function requireType(type, id) {
  const resolved = type || InvoiceType.F2;
  if (resolved !== InvoiceType.F2 && resolved !== InvoiceType.R5) {
    throw new InvalidInvoiceError({field: 'type', id});
  }
  return resolved;
}

/**
 * @param {string} type
 * @param {InvoiceLine[]} lines
 * @param {Money} total
 * @param {string} id
 */
function guardAmounts(type, lines, total, id) {
  if (type === InvoiceType.F2) {
    assertSimplified(lines, total, id);
  }
  if (type === InvoiceType.R5) {
    assertDifferences(lines, id);
  }
}

/**
 * @param {Money | number | string} total
 * @param {string} id
 * @returns {Money}
 */
/**
 * Uses the stored rows. A caller that does not pass one gets the breakdown of the lines, once.
 * @param {Array<{rate: VatRate | object, base: Money | number, quota: Money | number, gross: Money | number}> | null | undefined} breakdown
 * @param {InvoiceLine[]} lines
 * @returns {Array<{rate: VatRate, base: Money, quota: Money, gross: Money}>}
 */
function storedBreakdown(breakdown, lines) {
  if (breakdown == null) {
    return VatBreakdown.fromLines(lines);
  }
  return breakdown.map(row => ({
    rate: VatRate.from(row.rate),
    base: Money.from(row.base),
    quota: Money.from(row.quota),
    gross: Money.from(row.gross)
  }));
}

function storedTotal(total, id) {
  if (total == null) {
    throw new InvalidInvoiceError({field: 'total', id});
  }
  try {
    return Money.from(total);
  } catch (error) {
    throw new InvalidInvoiceError({field: 'total', id});
  }
}

/**
 * An F2 names no other invoice. An R5 names the simplified invoice it corrects.
 * @param {InvoiceCorrection | null | undefined} corrects
 * @param {string} id
 * @param {string} type
 * @returns {InvoiceCorrection | null}
 */
function storedCorrects(corrects, id, type) {
  if (corrects == null) {
    if (type === InvoiceType.R5) {
      throw new InvalidInvoiceError({field: 'corrects', id});
    }
    return null;
  }
  if (type === InvoiceType.F2) {
    throw new InvalidInvoiceError({field: 'corrects', id});
  }
  const invoiceId = corrects.invoiceId == null ? '' : String(corrects.invoiceId).trim();
  const invoiceNumber = corrects.invoiceNumber == null ? '' : String(corrects.invoiceNumber).trim();
  const issueDate = corrects.issueDate == null ? '' : String(corrects.issueDate).trim();
  if (invoiceId === '' || invoiceNumber === '' || issueDate === '') {
    throw new InvalidInvoiceError({field: 'corrects', id});
  }
  return {invoiceId, invoiceNumber, issueDate};
}

/**
 * @param {string | null | undefined} reason
 * @returns {string | null}
 */
function storedReason(reason) {
  if (reason == null || String(reason).trim() === '') {
    return null;
  }
  return String(reason).trim();
}

/**
 * A simplified invoice carries no negative money and no difference lines.
 * @param {InvoiceLine[]} lines
 * @param {Money} total
 * @param {string} id
 */
function assertSimplified(lines, total, id) {
  lines.forEach(line => {
    if (line.kind === 'I' || line.amount.cents < 0) {
      throw new InvalidInvoiceError({field: 'amount', id});
    }
  });
  if (total.cents < 0) {
    throw new InvalidInvoiceError({field: 'total', id});
  }
}

/**
 * A corrective invoice is made of difference lines.
 * @param {InvoiceLine[]} lines
 * @param {string} id
 */
function assertDifferences(lines, id) {
  if (lines.length === 0) {
    throw new InvalidInvoiceError({field: 'lines', id});
  }
  lines.forEach(line => {
    if (line.kind !== 'I') {
      throw new InvalidInvoiceError({field: 'lines', id});
    }
  });
}

/**
 * The corrective may name only a simplified invoice that is still issued.
 * @param {Invoice | null | undefined} original
 * @returns {InvoiceCorrection}
 */
function correctionOf(original) {
  if (!(original instanceof Invoice) || original.type !== InvoiceType.F2) {
    throw new InvalidInvoiceError({
      field: 'original',
      id: original && original.id ? original.id : undefined
    });
  }
  if (original.status === InvoiceStatus.CANCELLED) {
    throw new InvalidInvoiceError({field: 'original', id: original.id});
  }
  return {
    invoiceId: original.id,
    invoiceNumber: original.invoiceNumber.formatted,
    issueDate: original.issueDate
  };
}

/**
 * Copies difference lines and forces kind I. Amounts stay the ones the caller passed.
 * @param {InvoiceLine[] | null | undefined} lines
 * @param {string | undefined} id
 * @returns {InvoiceLine[]}
 */
function differenceLines(lines, id) {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new InvalidInvoiceError({field: 'lines', id});
  }
  return storedLines(lines, id).map(line => ({...line, kind: 'I'}));
}
