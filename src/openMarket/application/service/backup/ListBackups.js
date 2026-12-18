/** @template T @typedef {import('rxjs/Observable').Observable<T>} Observable */
/** @typedef {import('../../../domain/backup/Backup').default} Backup */
/** @typedef {import('../../../domain/backup/ShopBackupStore').default} ShopBackupStore */

/**
 * Reads the backups the settings screen will list. It does not copy or delete.
 */
export default class ListBackups {

  /**
   * @param {{shopBackupStore: ShopBackupStore}} deps
   */
  constructor({shopBackupStore}) {
    this._store = shopBackupStore;
  }

  /**
   * @returns {Observable<Backup[]>}
   */
  listBackups() {
    return this._store.list();
  }

}
