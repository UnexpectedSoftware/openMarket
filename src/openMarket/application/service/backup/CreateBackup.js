import * as Rx from 'rxjs';
import 'rxjs/add/observable/defer';
import 'rxjs/add/observable/from';
import 'rxjs/add/observable/of';
import 'rxjs/add/observable/throw';
import 'rxjs/add/operator/catch';
import 'rxjs/add/operator/concatMap';
import 'rxjs/add/operator/do';
import 'rxjs/add/operator/map';
import 'rxjs/add/operator/mergeMap';
import 'rxjs/add/operator/toArray';
import {assertBackupReason} from '../../../domain/backup/BackupReason';
import retention from '../../../domain/backup/retention';
import BackupCreated from '../../../domain/event/BackupCreated';
import ErrorCode from '../../../domain/error/ErrorCode';
import observableError from '../../../infrastructure/logging/observableError';
/** @template T @typedef {import('rxjs/Observable').Observable<T>} Observable */
/** @typedef {import('../../../domain/backup/Backup').default} Backup */
/** @typedef {import('../../../domain/backup/ShopBackupStore').default} ShopBackupStore */
/** @typedef {import('../../../domain/Clock').default} Clock */
/** @typedef {import('../../../domain/service/DomainEventBus').default} DomainEventBus */

/**
 * Writes one backup, checks the copy, then deletes whatever retention expires.
 */
export default class CreateBackup {

  /**
   * @param {object} deps
   * @param {ShopBackupStore} deps.shopBackupStore
   * @param {Clock} deps.clock
   * @param {DomainEventBus} deps.domainEventBus
   */
  constructor({shopBackupStore, clock, domainEventBus}) {
    this._store = shopBackupStore;
    this._clock = clock;
    this._domainEventBus = domainEventBus;
  }

  /**
   * @param {{reason: string}} command
   * @returns {Observable<Backup>}
   */
  createBackup({reason}) {
    return Rx.Observable.defer(() => this._create(reason))
      .flatMap(backup => this._verified(backup))
      .flatMap(backup => this._prune(backup))
      .do(
        created => this._domainEventBus.record(eventFor(created)),
        () => this._domainEventBus.discard()
      )
      .do(
        () => this._domainEventBus.raise(),
        () => this._domainEventBus.discard()
      );
  }

  /**
   * @param {string} reason
   * @returns {Observable<Backup>}
   */
  _create(reason) {
    try {
      assertBackupReason(reason);
    } catch (error) {
      return observableError(error);
    }
    return this._store.create({reason});
  }

  /**
   * @param {Backup} backup
   * @returns {Observable<Backup>}
   */
  _verified(backup) {
    return this._store.verify({id: backup.id})
      .map(() => backup)
      .catch(error => this._drop(backup, error));
  }

  /**
   * A failed integrity check must not leave a MANUAL copy that retention would keep forever.
   * @param {Backup} backup
   * @param {*} error
   * @returns {Observable<Backup>}
   */
  _drop(backup, error) {
    if (!error || error.code !== ErrorCode.BACKUP_VERIFICATION_FAILED) {
      return Rx.Observable.throw(error);
    }
    return this._store.remove({id: backup.id})
      .catch(() => Rx.Observable.of(null))
      .flatMap(() => Rx.Observable.throw(error));
  }

  /**
   * @param {Backup} backup
   * @returns {Observable<Backup>}
   */
  _prune(backup) {
    return this._store.list().flatMap(backups => Rx.Observable.from(retention(backups, this._clock.now()))
      .concatMap(expired => this._store.remove({id: expired.id}))
      .toArray()
      .map(() => backup));
  }

}

/**
 * @param {Backup} backup
 * @returns {BackupCreated}
 */
function eventFor(backup) {
  return new BackupCreated({
    id: backup.id,
    reason: backup.reason,
    createdAt: backup.createdAt,
    size: backup.size
  });
}
