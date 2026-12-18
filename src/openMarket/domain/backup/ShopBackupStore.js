/** @template T @typedef {import('rxjs/Observable').Observable<T>} Observable */
/** @typedef {import('./Backup').default} Backup */

/**
 * Port: consistent copies of the shop database and its image folders.
 * This is file storage, like ImageStore, not a collection of an aggregate.
 * @interface
 */
export default class ShopBackupStore {

  /**
   * @param {{reason: string}} params
   * @returns {Observable<Backup>}
   */
  create({reason}) {
    throw new Error('ShopBackupStore#create must be implemented');
  }

  /**
   * @returns {Observable<Backup[]>}
   */
  list() {
    throw new Error('ShopBackupStore#list must be implemented');
  }

  /**
   * @param {{id: string}} params
   * @returns {Observable<null>}
   */
  remove({id}) {
    throw new Error('ShopBackupStore#remove must be implemented');
  }

  /**
   * Opens the copy read-only and checks it. Fails when the copy is missing or damaged.
   * @param {{id: string}} params
   * @returns {Observable<Backup>}
   */
  verify({id}) {
    throw new Error('ShopBackupStore#verify must be implemented');
  }

}
