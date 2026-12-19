import 'rxjs/add/operator/do';
import BackupCreated from '../../../domain/event/BackupCreated';
import writeVerifiedBackup from './writeVerifiedBackup';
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
    return writeVerifiedBackup({store: this._store, clock: this._clock, reason})
      .do(
        created => this._domainEventBus.record(eventFor(created)),
        () => this._domainEventBus.discard()
      )
      .do(
        () => this._domainEventBus.raise(),
        () => this._domainEventBus.discard()
      );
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
