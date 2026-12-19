import path from 'path';
import {Container} from '../../openMarket/infrastructure/dic/Container';
import SqliteConnection from '../../openMarket/infrastructure/service/SqliteConnection';
import SqliteShopBackupStore from '../../openMarket/infrastructure/backup/SqliteShopBackupStore';
import ImageStore from '../../openMarket/infrastructure/service/ImageStore';
/** @typedef {import('../../test/openMarket/support/FrozenClock').default} FrozenClock */

/**
 * A shop whose database, backups, and image folders live in one temp directory.
 */
export default class BackupShop extends Container {
  /**
   * @param {{filename: string, clock: FrozenClock, directory: string}} options
   */
  constructor({filename, clock, directory}) {
    super({environment: 'test'});
    this._filename = filename;
    this._clockInstance = clock;
    this._directory = directory;
  }

  /** @returns {import('node:sqlite').DatabaseSync} */
  get database() {
    return this.getInstance({key: 'sqliteConnection'}).database;
  }

  _sqliteConnection() {
    return new SqliteConnection({filename: this._filename});
  }

  _clock() {
    return this._clockInstance;
  }

  _shopBackupStore() {
    return new SqliteShopBackupStore({
      connection: this.getInstance({key: 'sqliteConnection'}),
      clock: this.getInstance({key: 'clock'}),
      directory: path.join(this._directory, 'backups'),
      appVersion: '1.30.1'
    });
  }

  _productImageStore() {
    return new ImageStore({directory: path.join(this._directory, 'product-images')});
  }

  _categoryImageStore() {
    return new ImageStore({directory: path.join(this._directory, 'category-images')});
  }
}
