import fs from 'fs';
import os from 'os';
import path from 'path';
import {expect} from 'chai';
import {DatabaseSync} from 'node:sqlite';
import BackupShop from './support/backupShop';
import FrozenClock from '../test/openMarket/support/FrozenClock';
import BackupReason from '../openMarket/domain/backup/BackupReason';
import OrdersQuery from '../openMarket/domain/order/OrdersQuery';
import ErrorCode from '../openMarket/domain/error/ErrorCode';
import applyPendingRestore from '../openMarket/infrastructure/backup/pendingRestore';
import runNow from '../openMarket/infrastructure/service/runNow';

const CREATED_AT = '2024-06-15T10:15:00.000Z';
const ORDERS = new OrdersQuery({
  from: '2000-01-01 00:00:00',
  to: '2099-12-31 23:59:59',
  limit: 20,
  offset: 0
});

/** @type {string} */
let directory;
/** @type {BackupShop[]} */
let shops;

describe('restore a backup', () => {
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'openmarket-restore-shop-'));
    shops = [];
  });

  afterEach(() => {
    shops.forEach(shop => {
      try {
        shop.database.close();
      } catch (error) {
        // A shop closed before the restart has nothing left to close.
      }
    });
    fs.rmSync(directory, {recursive: true, force: true});
  });

  it('drops the sale on the next start and keeps it in the BEFORE_RESTORE copy', async () => {
    const shop = openShop();
    const loaf = path.join(directory, 'loaf.png');
    const roll = path.join(directory, 'roll.png');
    fs.writeFileSync(loaf, 'loaf');
    fs.writeFileSync(roll, 'roll');
    const categoryId = await seedCategory(shop);
    saveProduct(shop, categoryId, loaf);

    const backup = await whenDone(shop.getInstance({key: 'createBackup'}).createBackup({
      reason: BackupReason.MANUAL
    }));
    saveProduct(shop, categoryId, roll);
    runNow(shop.getInstance({key: 'createOrderUseCase'}).createOrder({
      lines: [{barcode: '0001', name: 'Loaf', price: 1.5, quantity: 1}]
    }));

    expect(orderTotal(shop)).to.equal(1);
    expect(productStock(shop)).to.equal(7);
    expect(fs.readFileSync(path.join(directory, 'product-images', '0001.png'), 'utf8')).to.equal('roll');

    const pending = await whenDone(shop.getInstance({key: 'restoreBackup'}).restoreBackup({id: backup.id}));

    expect(pending.backupId).to.equal(backup.id);
    expect(pending.safetyBackupId).to.match(/BEFORE_RESTORE$/);
    expect(orderTotal(shop)).to.equal(1);
    expect(fs.existsSync(path.join(directory, 'pending-restore.json'))).to.equal(true);
    const listed = await whenDone(shop.getInstance({key: 'listBackups'}).listBackups());
    const safety = listed.find(item => item.id === pending.safetyBackupId);
    expect(safety.reason).to.equal('BEFORE_RESTORE');

    shop.database.close();
    const restarted = openShop();

    expect(orderTotal(restarted)).to.equal(0);
    expect(productStock(restarted)).to.equal(8);
    expect(fs.readFileSync(path.join(directory, 'product-images', '0001.png'), 'utf8')).to.equal('loaf');
    expect(fs.existsSync(path.join(directory, 'pending-restore.json'))).to.equal(false);
    expect(restarted.database.prepare('PRAGMA quick_check').get().quick_check).to.equal('ok');
    expect(orderCount(path.join(directory, 'backups', backup.id, 'openmarket.sqlite'))).to.equal(0);
    expect(orderCount(path.join(directory, 'backups', pending.safetyBackupId, 'openmarket.sqlite'))).to.equal(1);
  });

  it('opens a valid database when the swap stops halfway', async () => {
    const shop = openShop();
    const categoryId = await seedCategory(shop);
    saveProduct(shop, categoryId);
    const backup = await whenDone(shop.getInstance({key: 'createBackup'}).createBackup({
      reason: BackupReason.MANUAL
    }));
    runNow(shop.getInstance({key: 'createOrderUseCase'}).createOrder({
      lines: [{barcode: '0001', name: 'Loaf', price: 1.5, quantity: 1}]
    }));
    await whenDone(shop.getInstance({key: 'restoreBackup'}).restoreBackup({id: backup.id}));
    shop.database.close();

    expect(() => applyPendingRestore(directory, {
      onStep(step) {
        if (step === 'database-aside') {
          throw new Error('simulated crash');
        }
      }
    })).to.throw('simulated crash');

    const restarted = openShop();

    expect(orderTotal(restarted)).to.equal(0);
    expect(restarted.database.prepare('PRAGMA quick_check').get().quick_check).to.equal('ok');
    expect(fs.existsSync(path.join(directory, 'pending-restore.json'))).to.equal(false);
  });

  it('refuses a backup that names a migration this version does not know', async () => {
    const shop = openShop();
    await seedCategory(shop);
    const backup = await whenDone(shop.getInstance({key: 'createBackup'}).createBackup({
      reason: BackupReason.MANUAL
    }));
    const manifestPath = path.join(directory, 'backups', backup.id, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    manifest.schemaMigrations = manifest.schemaMigrations.concat(['future_shop_v1']);
    manifest.schemaVersion = manifest.schemaMigrations.length;
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

    try {
      await whenDone(shop.getInstance({key: 'restoreBackup'}).restoreBackup({id: backup.id}));
      expect.fail('a newer schema should be refused');
    } catch (error) {
      expect(error.code).to.equal(ErrorCode.BACKUP_SCHEMA_UNKNOWN);
    }

    expect(fs.existsSync(path.join(directory, 'pending-restore.json'))).to.equal(false);
    const folders = fs.readdirSync(path.join(directory, 'backups'));
    expect(folders.some(name => name.endsWith('-BEFORE_RESTORE'))).to.equal(false);
    const categories = runNow(shop.getInstance({key: 'listAllCategories'}).findAllWithStats());
    expect(categories.map(category => category.name)).to.deep.equal(['Bread']);
  });
});

/**
 * @returns {BackupShop}
 */
function openShop() {
  const shop = new BackupShop({
    filename: path.join(directory, 'openmarket.sqlite'),
    clock: new FrozenClock(CREATED_AT),
    directory
  });
  shops.push(shop);
  return shop;
}

/**
 * @param {BackupShop} shop
 * @returns {Promise<string>}
 */
async function seedCategory(shop) {
  runNow(shop.getInstance({key: 'createCategory'}).createCategory({name: 'Bread'}));
  const categories = runNow(shop.getInstance({key: 'listAllCategories'}).findAllWithStats());
  const category = categories.find(item => item.name === 'Bread');
  expect(category).to.be.ok;
  return category.id;
}

/**
 * @param {BackupShop} shop
 * @param {string} categoryId
 * @param {string} [imagePath]
 * @returns {void}
 */
function saveProduct(shop, categoryId, imagePath) {
  const command = {
    barcode: '0001',
    name: 'Loaf',
    description: 'White loaf',
    price: 1.5,
    basePrice: 1,
    stock: 8,
    stockMin: 1,
    weighted: false,
    categoryId,
    status: 'ENABLED'
  };
  if (typeof imagePath === 'string') {
    command.imagePath = imagePath;
  }
  runNow(shop.getInstance({key: 'createProduct'}).createOrUpdate(command));
}

/**
 * @param {BackupShop} shop
 * @returns {number}
 */
function orderTotal(shop) {
  return runNow(shop.getInstance({key: 'listAllOrdersUseCase'}).find(ORDERS)).total;
}

/**
 * @param {BackupShop} shop
 * @returns {number}
 */
function productStock(shop) {
  return runNow(shop.getInstance({key: 'findProductsUseCase'}).findProductByBarcode({barcode: '0001'})).stock;
}

/**
 * @param {string} file
 * @returns {number}
 */
function orderCount(file) {
  const copy = new DatabaseSync(file, {readOnly: true});
  try {
    return Number(copy.prepare('SELECT COUNT(*) AS total FROM "order"').get().total);
  } finally {
    copy.close();
  }
}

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
