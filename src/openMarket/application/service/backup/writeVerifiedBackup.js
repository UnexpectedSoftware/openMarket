import * as Rx from 'rxjs';
import 'rxjs/add/observable/defer';
import 'rxjs/add/observable/from';
import 'rxjs/add/observable/of';
import 'rxjs/add/observable/throw';
import 'rxjs/add/operator/catch';
import 'rxjs/add/operator/concatMap';
import 'rxjs/add/operator/filter';
import 'rxjs/add/operator/map';
import 'rxjs/add/operator/mergeMap';
import 'rxjs/add/operator/toArray';
import {assertBackupReason} from '../../../domain/backup/BackupReason';
import retention from '../../../domain/backup/retention';
import ErrorCode from '../../../domain/error/ErrorCode';
import observableError from '../../../infrastructure/logging/observableError';
/** @template T @typedef {import('rxjs/Observable').Observable<T>} Observable */
/** @typedef {import('../../../domain/backup/Backup').default} Backup */
/** @typedef {import('../../../domain/backup/ShopBackupStore').default} ShopBackupStore */
/** @typedef {import('../../../domain/Clock').default} Clock */

/**
 * Writes one backup, checks the copy, then deletes whatever retention expires.
 * `keepIds` are never deleted, so a restore can still read the copy it is about to stage.
 * @param {object} params
 * @param {ShopBackupStore} params.store
 * @param {Clock} params.clock
 * @param {string} params.reason
 * @param {string[]} [params.keepIds]
 * @returns {Observable<Backup>}
 */
export default function writeVerifiedBackup({store, clock, reason, keepIds = []}) {
  return Rx.Observable.defer(() => create(store, reason))
    .flatMap(backup => verified(store, backup))
    .flatMap(backup => prune(store, clock, backup, keepIds));
}

/**
 * @param {ShopBackupStore} store
 * @param {string} reason
 * @returns {Observable<Backup>}
 */
function create(store, reason) {
  try {
    assertBackupReason(reason);
  } catch (error) {
    return observableError(error);
  }
  return store.create({reason});
}

/**
 * @param {ShopBackupStore} store
 * @param {Backup} backup
 * @returns {Observable<Backup>}
 */
function verified(store, backup) {
  return store.verify({id: backup.id})
    .map(() => backup)
    .catch(error => drop(store, backup, error));
}

/**
 * A failed integrity check must not leave a MANUAL copy that retention would keep forever.
 * @param {ShopBackupStore} store
 * @param {Backup} backup
 * @param {*} error
 * @returns {Observable<Backup>}
 */
function drop(store, backup, error) {
  if (!error || error.code !== ErrorCode.BACKUP_VERIFICATION_FAILED) {
    return Rx.Observable.throw(error);
  }
  return store.remove({id: backup.id})
    .catch(() => Rx.Observable.of(null))
    .flatMap(() => Rx.Observable.throw(error));
}

/**
 * @param {ShopBackupStore} store
 * @param {Clock} clock
 * @param {Backup} backup
 * @param {string[]} keepIds
 * @returns {Observable<Backup>}
 */
function prune(store, clock, backup, keepIds) {
  const kept = new Set(keepIds);
  return store.list().flatMap(backups => Rx.Observable.from(retention(backups, clock.now()))
    .filter(expired => !kept.has(expired.id))
    .concatMap(expired => store.remove({id: expired.id}))
    .toArray()
    .map(() => backup));
}
