import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {expect} from 'chai';
import {DatabaseSync} from 'node:sqlite';
import 'rxjs/add/operator/mergeMap';
import {Container} from '../openMarket/infrastructure/dic/Container';
import SqliteConnection from '../openMarket/infrastructure/service/SqliteConnection';
import SqliteShopBackupStore from '../openMarket/infrastructure/backup/SqliteShopBackupStore';
import ImageStore from '../openMarket/infrastructure/service/ImageStore';
import FrozenClock from '../test/openMarket/support/FrozenClock';
import BackupReason from '../openMarket/domain/backup/BackupReason';
import ErrorCode from '../openMarket/domain/error/ErrorCode';
import runNow from '../openMarket/infrastructure/service/runNow';

const CREATED_AT = '2024-06-15T10:15:00.000Z';
const FOLDER_ID = '20240615-121500-MANUAL';

describe('shop backup', () => {
  /** @type {string} */
  let directory;
  /** @type {BackupContainer} */
  let shop;
  /** @type {DatabaseSync | null} */
  let writer;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'openmarket-backup-'));
    shop = new BackupContainer({
      filename: path.join(directory, 'openmarket.sqlite'),
      clock: new FrozenClock(CREATED_AT),
      directory
    });
    writer = null;
  });

  afterEach(() => {
    if (writer) {
      try {
        writer.close();
      } catch (error) {
        // The test may already have closed the writer.
      }
    }
    try {
      shop.database.close();
    } catch (error) {
      // A failed open leaves nothing to close.
    }
    fs.rmSync(directory, {recursive: true, force: true});
  });

  it('copies committed rows and plugin tables while another connection is writing', async () => {
    fs.mkdirSync(path.join(directory, 'product-images', 'nested'), {recursive: true});
    fs.mkdirSync(path.join(directory, 'category-images'));
    fs.writeFileSync(path.join(directory, 'product-images', 'nested', 'loaf.png'), 'loaf');
    fs.writeFileSync(path.join(directory, 'category-images', 'aisle.png'), 'aisle');
    fs.mkdirSync(path.join(directory, 'backups', 'partial'), {recursive: true});

    const database = shop.database;
    runNow(shop.getInstance({key: 'createCategory'}).createCategory({name: 'Bread'}));
    const categories = runNow(shop.getInstance({key: 'listAllCategories'}).findAllWithStats());
    const category = categories.find(item => item.name === 'Bread');
    expect(category).to.be.ok;
    expect(database.isTransaction).to.equal(false);

    // The plugin table and the open write are the consistency scenario.
    // The category row above is the shop data, and it was saved by the use case.
    database.exec(`CREATE TABLE verifactu_registration (
      id TEXT PRIMARY KEY,
      payload TEXT NOT NULL
    )`);

    writer = new DatabaseSync(path.join(directory, 'openmarket.sqlite'));
    writer.exec('BEGIN IMMEDIATE');
    writer.prepare('UPDATE category SET name = ? WHERE id = ?').run('Changed', category.id);
    writer.prepare('INSERT INTO verifactu_registration (id, payload) VALUES (?, ?)').run('pending', 'hidden');
    expect(writer.isTransaction).to.equal(true);

    const backup = await whenDone(shop.getInstance({key: 'createBackup'}).createBackup({reason: BackupReason.MANUAL}));

    expect(writer.isTransaction).to.equal(true);
    expect(backup.id).to.equal(FOLDER_ID);
    expect(backup.createdAt).to.equal(CREATED_AT);
    expect(backup.reason).to.equal('MANUAL');
    expect(backup.appVersion).to.equal('1.30.1');
    expect(backup.schemaVersion).to.be.above(0);
    expect(backup.size).to.be.above(0);

    const folder = path.join(directory, 'backups', backup.id);
    const manifest = JSON.parse(fs.readFileSync(path.join(folder, 'manifest.json'), 'utf8'));
    expect(manifest.id).to.equal(FOLDER_ID);
    expect(manifest.schemaVersion).to.equal(manifest.schemaMigrations.length);
    expect(manifest.schemaMigrations).to.include('money_integer_cents');
    expect(manifest.files.map(file => file.path)).to.deep.equal([
      'category-images/aisle.png',
      'openmarket.sqlite',
      'product-images/nested/loaf.png'
    ]);
    manifest.files.forEach(file => {
      const bytes = fs.readFileSync(path.join(folder, file.path));
      expect(bytes.length).to.equal(file.bytes);
      expect(crypto.createHash('sha256').update(bytes).digest('hex')).to.equal(file.sha256);
    });
    expect(manifest.size).to.equal(manifest.files.reduce((sum, file) => sum + file.bytes, 0));
    expect(manifest.files.some(file => file.path === 'manifest.json')).to.equal(false);

    const copy = new DatabaseSync(path.join(folder, 'openmarket.sqlite'), {readOnly: true});
    try {
      expect(copy.prepare('PRAGMA integrity_check').get().integrity_check).to.equal('ok');
      expect(copy.prepare('SELECT name FROM category').get().name).to.equal('Bread');
      expect(copy.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'verifactu_registration'"
      ).get().name).to.equal('verifactu_registration');
      expect(copy.prepare('SELECT COUNT(*) AS total FROM verifactu_registration').get().total).to.equal(0);
    } finally {
      copy.close();
    }

    const verified = await whenDone(shop.getInstance({key: 'shopBackupStore'}).verify({id: backup.id}));
    expect(verified.id).to.equal(backup.id);

    const listed = await whenDone(shop.getInstance({key: 'listBackups'}).listBackups());
    expect(listed.map(item => item.id)).to.deep.equal([FOLDER_ID]);

    writer.exec('ROLLBACK');
    expect(database.prepare('SELECT name FROM category').get().name).to.equal('Bread');
    expect(database.prepare('SELECT COUNT(*) AS total FROM verifactu_registration').get().total).to.equal(0);

    await whenDone(shop.getInstance({key: 'shopBackupStore'}).remove({id: backup.id}));
    expect(fs.existsSync(folder)).to.equal(false);
    expect(await whenDone(shop.getInstance({key: 'listBackups'}).listBackups())).to.deep.equal([]);
    try {
      await whenDone(shop.getInstance({key: 'shopBackupStore'}).verify({id: '../openmarket.sqlite'}));
      expect.fail('an id that leaves the folder should fail');
    } catch (error) {
      expect(error.code).to.equal(ErrorCode.BACKUP_INVALID);
    }
  });

  it('rejects a copy whose header is no longer a database', async () => {
    const backup = await whenDone(shop.getInstance({key: 'shopBackupStore'}).create({reason: BackupReason.MANUAL}));
    const file = path.join(directory, 'backups', backup.id, 'openmarket.sqlite');
    const handle = fs.openSync(file, 'r+');
    try {
      fs.writeSync(handle, Buffer.from('XXXX'), 0, 4, 0);
    } finally {
      fs.closeSync(handle);
    }

    try {
      await whenDone(shop.getInstance({key: 'shopBackupStore'}).verify({id: backup.id}));
      expect.fail('a damaged copy should fail verify');
    } catch (error) {
      expect(error.code).to.equal(ErrorCode.BACKUP_VERIFICATION_FAILED);
    }
  });
});

/**
 * @param {{subscribe: Function}} observable
 * @returns {Promise<*>}
 */
function whenDone(observable) {
  return new Promise((resolve, reject) => {
    let value;
    observable.subscribe(
      next => {
        value = next;
      },
      reject,
      () => resolve(value)
    );
  });
}

class BackupContainer extends Container {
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
