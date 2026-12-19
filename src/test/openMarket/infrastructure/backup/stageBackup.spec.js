import fs from 'fs';
import os from 'os';
import path from 'path';
import {expect} from 'chai';
import {DatabaseSync} from 'node:sqlite';
import SqliteConnection from '../../../../openMarket/infrastructure/service/SqliteConnection';
import SqliteShopBackupStore from '../../../../openMarket/infrastructure/backup/SqliteShopBackupStore';
import {PENDING_RESTORE_MARKER} from '../../../../openMarket/infrastructure/backup/backupFile';
import knownSchemaMigrations from '../../../../openMarket/infrastructure/service/knownSchemaMigrations';
import ErrorCode from '../../../../openMarket/domain/error/ErrorCode';
import runNow from '../../../../openMarket/infrastructure/service/runNow';

const STAGED_AT = '2024-06-15T10:15:00.000Z';

describe('stage restore', () => {
  /** @type {string} */
  let directory;
  /** @type {SqliteConnection | null} */
  let connection;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'openmarket-stage-'));
    connection = null;
  });

  afterEach(() => {
    if (connection) {
      try {
        connection.database.close();
      } catch (error) {
        // The test may already have closed it.
      }
    }
    fs.rmSync(directory, {recursive: true, force: true});
  });

  it('copies the backup beside the live file and writes the marker last', () => {
    const live = path.join(directory, 'openmarket.sqlite');
    connection = new SqliteConnection({filename: live});
    connection.database.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const backupFolder = path.join(directory, 'backups', 'manual-1');
    fs.mkdirSync(backupFolder, {recursive: true});
    fs.copyFileSync(live, path.join(backupFolder, 'openmarket.sqlite'));
    const copy = new DatabaseSync(path.join(backupFolder, 'openmarket.sqlite'));
    copy.exec('PRAGMA user_version = 7');
    copy.close();
    fs.mkdirSync(path.join(backupFolder, 'product-images'));
    fs.writeFileSync(path.join(backupFolder, 'product-images', '0001.png'), 'loaf');
    const store = storeFor(live);

    expect(runNow(store.restorePending())).to.equal(false);
    runNow(store.stageRestore({id: 'manual-1', stagedAt: STAGED_AT}));

    expect(runNow(store.restorePending())).to.equal(true);
    expect(version(path.join(directory, 'openmarket.sqlite.incoming'))).to.equal(7);
    expect(version(live)).to.equal(0);
    expect(fs.readFileSync(path.join(directory, 'product-images.incoming', '0001.png'), 'utf8')).to.equal('loaf');
    expect(fs.statSync(path.join(directory, 'category-images.incoming')).isDirectory()).to.equal(true);
    const marker = JSON.parse(fs.readFileSync(path.join(directory, PENDING_RESTORE_MARKER), 'utf8'));
    expect(marker).to.deep.equal({backupId: 'manual-1', stagedAt: STAGED_AT});
    expect(runNow(store.schemaMigrations({id: 'manual-1'})).slice().sort())
      .to.deep.equal(knownSchemaMigrations().slice().sort());

    expect(() => runNow(store.stageRestore({id: 'manual-1', stagedAt: STAGED_AT}))).to.throw()
      .with.property('code', ErrorCode.RESTORE_ALREADY_PENDING);
    expect(version(live)).to.equal(0);
  });

  it('does not leave an incoming file when the backup is damaged', () => {
    const live = path.join(directory, 'openmarket.sqlite');
    connection = new SqliteConnection({filename: live});
    const backupFolder = path.join(directory, 'backups', 'manual-1');
    fs.mkdirSync(backupFolder, {recursive: true});
    fs.writeFileSync(path.join(backupFolder, 'openmarket.sqlite'), 'not a database');
    const store = storeFor(live);

    expect(() => runNow(store.stageRestore({id: 'manual-1', stagedAt: STAGED_AT}))).to.throw()
      .with.property('code', ErrorCode.BACKUP_VERIFICATION_FAILED);
    expect(fs.existsSync(path.join(directory, 'openmarket.sqlite.incoming'))).to.equal(false);
    expect(fs.existsSync(path.join(directory, PENDING_RESTORE_MARKER))).to.equal(false);
    expect(version(live)).to.equal(0);
  });

  it('reports a missing backup', () => {
    const live = path.join(directory, 'openmarket.sqlite');
    connection = new SqliteConnection({filename: live});
    const store = storeFor(live);

    expect(() => runNow(store.schemaMigrations({id: 'missing-1'}))).to.throw()
      .with.property('code', ErrorCode.BACKUP_NOT_FOUND);
    expect(() => runNow(store.stageRestore({id: 'missing-1', stagedAt: STAGED_AT}))).to.throw()
      .with.property('code', ErrorCode.BACKUP_NOT_FOUND);
  });
});

/**
 * @param {string} live
 * @returns {SqliteShopBackupStore}
 */
function storeFor(live) {
  return new SqliteShopBackupStore({
    connection: {database: {location: () => live}},
    clock: {now: () => STAGED_AT},
    directory: path.join(path.dirname(live), 'backups'),
    appVersion: '1.30.1'
  });
}

/**
 * @param {string} file
 * @returns {number}
 */
function version(file) {
  const database = new DatabaseSync(file, {readOnly: true});
  try {
    return Number(database.prepare('PRAGMA user_version').get().user_version);
  } finally {
    database.close();
  }
}
