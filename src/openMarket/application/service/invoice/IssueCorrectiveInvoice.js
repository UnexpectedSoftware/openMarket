import {Observable} from 'rxjs/Observable';
import 'rxjs/add/observable/of';
import 'rxjs/add/operator/defaultIfEmpty';
import 'rxjs/add/operator/do';
import 'rxjs/add/operator/map';
import 'rxjs/add/operator/mergeMap';
import InvoiceIssued from '../../../domain/event/InvoiceIssued';
import Invoice from '../../../domain/invoice/Invoice';
import InvoiceNotFoundError from '../../../domain/invoice/InvoiceNotFoundError';
import {issuedPayload} from '../../../domain/invoice/invoicePayload';
import ShopProfileIncompleteError from '../../../domain/shop/ShopProfileIncompleteError';
import observableError from '../../../infrastructure/logging/observableError';
/** @typedef {import('../../../domain/invoice/Invoice').InvoiceLine} InvoiceLine */
/** @typedef {import('../../../domain/invoice/InvoiceRepository').default} InvoiceRepository */
/** @typedef {import('../../../domain/invoice/InvoiceSequence').default} InvoiceSequence */
/** @typedef {import('../../../domain/Identity').default} Identity */
/** @typedef {import('../../../domain/Clock').default} Clock */
/** @typedef {import('../../../domain/service/DomainEventBus').default} DomainEventBus */
/** @typedef {import('../../../domain/service/Transaction').default} Transaction */
/** @typedef {import('../../../domain/shop/ShopProfileRepository').default} ShopProfileRepository */

/**
 * Issues an R5 corrective invoice in its own series, for example R2026.
 * The original simplified invoice is left as it was.
 * InvoiceIssued carries type R5 and the document the corrective names.
 */
export default class IssueCorrectiveInvoice {

  /**
   * @param {object} deps
   * @param {InvoiceRepository} deps.invoiceRepository
   * @param {InvoiceSequence} deps.invoiceSequence
   * @param {Identity} deps.identity
   * @param {Clock} deps.clock
   * @param {DomainEventBus} deps.domainEventBus
   * @param {Transaction} deps.transaction
   * @param {{dispatch: () => void}} deps.domainEventDispatcher
   * @param {ShopProfileRepository} [deps.shopProfileRepository]
   */
  constructor({
    invoiceRepository,
    invoiceSequence,
    identity,
    clock,
    domainEventBus,
    transaction,
    domainEventDispatcher,
    shopProfileRepository
  }) {
    this._invoiceRepository = invoiceRepository;
    this._invoiceSequence = invoiceSequence;
    this._identity = identity;
    this._clock = clock;
    this._domainEventBus = domainEventBus;
    this._transaction = transaction;
    this._domainEventDispatcher = domainEventDispatcher;
    this._shopProfileRepository = shopProfileRepository;
  }

  /**
   * @param {object} command
   * @param {string} command.originalId Simplified invoice to correct
   * @param {InvoiceLine[]} [command.lines] Difference lines. Omitted means a full reversal
   * @param {string | null} [command.reason]
   * @returns {Observable<Invoice>}
   */
  issueCorrectiveInvoice({originalId, lines, reason}) {
    const invoiceId = originalId == null ? '' : String(originalId).trim();
    if (invoiceId === '') {
      return observableError(new InvoiceNotFoundError({id: originalId, operation: 'correct'}));
    }
    const saved = this._transaction.run(() => this._loadProfile()
      .mergeMap(profile => {
        if (profile && profile.invoicingEnabled && !profile.isComplete()) {
          return observableError(new ShopProfileIncompleteError());
        }
        return this._invoiceRepository.findById({id: invoiceId})
          .defaultIfEmpty(null)
          .mergeMap(original => this._issue({original, invoiceId, profile, lines, reason}));
      })
      .do(invoice => {
        this._domainEventBus.save(new InvoiceIssued(issuedPayload(invoice)));
      }));
    return saved.do(
      () => {
        this._domainEventBus.raise();
        this._domainEventDispatcher.dispatch();
      },
      () => this._domainEventBus.discard()
    );
  }

  /**
   * @returns {Observable<import('../../../domain/shop/ShopProfile').default | null>}
   */
  _loadProfile() {
    if (!this._shopProfileRepository) {
      return Observable.of(null);
    }
    return this._shopProfileRepository.findProfile().defaultIfEmpty(null);
  }

  /**
   * @param {object} command
   * @param {Invoice | null} command.original
   * @param {string} command.invoiceId
   * @param {import('../../../domain/shop/ShopProfile').default | null} command.profile
   * @param {InvoiceLine[] | null | undefined} command.lines
   * @param {string | null | undefined} command.reason
   * @returns {Observable<Invoice>}
   */
  _issue({original, invoiceId, profile, lines, reason}) {
    if (!original) {
      return observableError(new InvoiceNotFoundError({id: invoiceId, operation: 'correct'}));
    }
    const zoned = this._clock.zonedNow();
    const series = correctiveSeries(zoned.date);
    return this._invoiceSequence.next({series}).mergeMap(invoiceNumber => {
      try {
        const invoice = Invoice.correct({
          id: this._identity.generate(),
          invoiceNumber,
          issuedAt: zoned.local,
          issueDate: zoned.date,
          issuer: profile && profile.snapshot ? profile.snapshot() : null,
          original,
          lines: lines == null ? original.correctingLines() : lines,
          reason
        });
        return this._invoiceRepository.save({invoice}).map(() => invoice);
      } catch (error) {
        return observableError(error);
      }
    });
  }

}

/**
 * Corrective documents use their own series, apart from the year's simplified invoices.
 * @param {string} issueDate Shop-local `YYYY-MM-DD`
 * @returns {string}
 */
function correctiveSeries(issueDate) {
  return 'R' + String(issueDate == null ? '' : issueDate).slice(0, 4);
}
