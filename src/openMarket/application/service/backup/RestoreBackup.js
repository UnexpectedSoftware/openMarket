import * as Rx from 'rxjs';
import 'rxjs/add/observable/defer';
import 'rxjs/add/observable/of';
import 'rxjs/add/operator/do';
import 'rxjs/add/operator/map';
import 'rxjs/add/operator/mergeMap';
import {assertBackupId} from '../../../domain/backup/Backup';
import BackupReason from '../../../domain/backup/BackupReason';
import PendingRestore from '../../../domain/backup/PendingRestore';
import RestoreAlreadyPendingError from '../../../domain/backup/RestoreAlreadyPendingError';
import {
  combinedSchemaMigrations,
  unknownSchemaMigrations
} from '../../../domain/backup/schemaCompatibility';
import UnknownBackupSchemaError from '../../../domain/backup/UnknownBackupSchemaError';
import BackupRestoreScheduled from '../../../domain/event/BackupRestoreScheduled';
import observableError from '../../../infrastructure/logging/observableError';
import writeVerifiedBackup from './writeVerifiedBackup';
/** @template T @typedef {import('rxjs/Observable').Observable<T>} Observable */
/** @typedef {import('../../../domain/backup/Backup').default} Backup */
/** @typedef {import('../../../domain/backup/ShopBackupStore').default} ShopBackupStore */
/** @typedef {import('../../../domain/Clock').default} Clock */
/** @typedef {import('../../../domain/service/DomainEventBus').default} DomainEventBus */

/**
 * Verifies a backup, keeps a BEFORE_RESTORE copy of the current shop, and stages
 * the files for the next start. The open database is not replaced.
 */
export default class RestoreBackup {

  /**
   * @param {object} deps
   * @param {ShopBackupStore} deps.shopBackupStore
   * @param {Clock} deps.clock
   * @param {DomainEventBus} deps.domainEventBus
   * @param {string[]} deps.knownSchemaMigrations migrations this application can open
   */
  constructor({shopBackupStore, clock, domainEventBus, knownSchemaMigrations}) {
    this._store = shopBackupStore;
    this._clock = clock;
    this._domainEventBus = domainEventBus;
    this._known = knownSchemaMigrations.slice();
  }

  /**
   * @param {{id: string}} command
   * @returns {Observable<PendingRestore>}
   */
  restoreBackup({id}) {
    return Rx.Observable.defer(() => this._start(id))
      .do(
        pending => this._domainEventBus.record(eventFor(pending)),
        () => this._domainEventBus.discard()
      )
      .do(
        () => this._domainEventBus.raise(),
        () => this._domainEventBus.discard()
      );
  }

  /**
   * @param {string} id
   * @returns {Observable<PendingRestore>}
   */
  _start(id) {
    try {
      assertBackupId(id);
    } catch (error) {
      return observableError(error);
    }
    return this._store.restorePending()
      .flatMap(pending => this._whenIdle(pending, id));
  }

  /**
   * @param {boolean} pending
   * @param {string} id
   * @returns {Observable<PendingRestore>}
   */
  _whenIdle(pending, id) {
    if (pending === true) {
      return observableError(new RestoreAlreadyPendingError({id}));
    }
    return this._store.verify({id})
      .flatMap(backup => this._guardSchema(backup))
      .flatMap(backup => this._safetyCopy(backup))
      .flatMap(staged => this._stage(staged));
  }

  /**
   * @param {Backup} backup
   * @returns {Observable<Backup>}
   */
  _guardSchema(backup) {
    return this._store.schemaMigrations({id: backup.id})
      .flatMap(databaseNames => this._knownEnough(backup, databaseNames));
  }

  /**
   * @param {Backup} backup
   * @param {string[]} databaseNames
   * @returns {Observable<Backup>}
   */
  _knownEnough(backup, databaseNames) {
    let present;
    try {
      present = combinedSchemaMigrations(backup.schemaMigrations, databaseNames);
    } catch (error) {
      return observableError(error);
    }
    const unknown = unknownSchemaMigrations(present, this._known);
    if (unknown.length === 0) {
      return Rx.Observable.of(backup);
    }
    return observableError(new UnknownBackupSchemaError({id: backup.id, migrations: unknown}));
  }

  /**
   * @param {Backup} backup
   * @returns {Observable<{backup: Backup, safety: Backup}>}
   */
  _safetyCopy(backup) {
    return writeVerifiedBackup({
      store: this._store,
      clock: this._clock,
      reason: BackupReason.BEFORE_RESTORE,
      keepIds: [backup.id]
    }).map(safety => ({backup, safety}));
  }

  /**
   * @param {{backup: Backup, safety: Backup}} staged
   * @returns {Observable<PendingRestore>}
   */
  _stage(staged) {
    const stagedAt = this._clock.now();
    const pending = new PendingRestore({
      backupId: staged.backup.id,
      safetyBackupId: staged.safety.id,
      stagedAt
    });
    return this._store.stageRestore({id: staged.backup.id, stagedAt: pending.stagedAt})
      .map(() => pending);
  }

}

/**
 * @param {PendingRestore} pending
 * @returns {BackupRestoreScheduled}
 */
function eventFor(pending) {
  return new BackupRestoreScheduled({
    backupId: pending.backupId,
    safetyBackupId: pending.safetyBackupId,
    stagedAt: pending.stagedAt
  });
}
