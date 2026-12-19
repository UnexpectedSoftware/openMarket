import fs from 'fs';
import os from 'os';
import path from 'path';
import {expect} from 'chai';
import {DatabaseSync} from 'node:sqlite';
import applyPendingRestore from '../../../../openMarket/infrastructure/backup/pendingRestore';
import {PENDING_RESTORE_MARKER} from '../../../../openMarket/infrastructure/backup/backupFile';
import SqliteConnection from '../../../../openMarket/infrastructure/service/SqliteConnection';
import ErrorCode from '../../../../openMarket/domain/error/ErrorCode';

describe('pending restore', () => {
  /** @type {string} */
  let directory;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'openmarket-restore-'));
  });

  afterEach(() => {
    fs.rmSync(directory, {recursive: true, force: true});
  });

  it('leaves the live database in place when no marker was written', () => {
    writeDatabase(live(directory), 1);
    writeDatabase(incoming(directory), 2);

    applyPendingRestore(directory);

    expect(version(live(directory))).to.equal(1);
    expect(fs.existsSync(incoming(directory))).to.equal(true);
  });

  it('swaps the database and the image folders, and drops the previous wal', () => {
    writeDatabase(live(directory), 1);
    writeDatabase(incoming(directory), 2);
    fs.writeFileSync(path.join(directory, 'openmarket.sqlite-wal'), 'old-wal');
    fs.mkdirSync(path.join(directory, 'product-images'));
    fs.writeFileSync(path.join(directory, 'product-images', '0001.png'), 'roll');
    fs.mkdirSync(path.join(directory, 'product-images.incoming'));
    fs.writeFileSync(path.join(directory, 'product-images.incoming', '0001.png'), 'loaf');
    fs.mkdirSync(path.join(directory, 'category-images.incoming'));
    writeMarker(directory, 'manual-1');

    applyPendingRestore(directory);

    expect(version(live(directory))).to.equal(2);
    expect(fs.readFileSync(path.join(directory, 'product-images', '0001.png'), 'utf8')).to.equal('loaf');
    expect(fs.existsSync(path.join(directory, 'category-images'))).to.equal(true);
    expect(fs.existsSync(path.join(directory, PENDING_RESTORE_MARKER))).to.equal(false);
    expect(fs.existsSync(path.join(directory, 'openmarket.sqlite.aside'))).to.equal(false);
    expect(fs.existsSync(path.join(directory, 'openmarket.sqlite-wal'))).to.equal(false);
    expect(fs.existsSync(incoming(directory))).to.equal(false);
  });

  it('finishes a swap that stopped after the live file was moved aside', () => {
    writeDatabase(live(directory), 1);
    writeDatabase(incoming(directory), 2);
    writeMarker(directory, 'manual-1');

    expect(() => applyPendingRestore(directory, {
      onStep(step) {
        if (step === 'database-aside') {
          throw new Error('simulated crash');
        }
      }
    })).to.throw('simulated crash');
    expect(fs.existsSync(live(directory))).to.equal(false);
    expect(version(path.join(directory, 'openmarket.sqlite.aside'))).to.equal(1);
    expect(version(incoming(directory))).to.equal(2);

    applyPendingRestore(directory);

    expect(version(live(directory))).to.equal(2);
    expect(fs.existsSync(path.join(directory, PENDING_RESTORE_MARKER))).to.equal(false);
    expect(fs.existsSync(path.join(directory, 'openmarket.sqlite.aside'))).to.equal(false);
  });

  it('keeps the previous database when the incoming file is not a database', () => {
    writeDatabase(live(directory), 1);
    fs.writeFileSync(incoming(directory), 'not a database');
    writeMarker(directory, 'manual-1');

    applyPendingRestore(directory);

    expect(version(live(directory))).to.equal(1);
    expect(fs.existsSync(path.join(directory, PENDING_RESTORE_MARKER))).to.equal(false);
    expect(fs.existsSync(path.join(directory, 'openmarket.sqlite.rejected'))).to.equal(false);
  });

  it('puts the aside copy back when the incoming file disappeared', () => {
    writeDatabase(path.join(directory, 'openmarket.sqlite.aside'), 1);
    writeMarker(directory, 'manual-1');

    applyPendingRestore(directory);

    expect(version(live(directory))).to.equal(1);
    expect(fs.existsSync(path.join(directory, PENDING_RESTORE_MARKER))).to.equal(false);
  });

  it('is applied by the next open, before the connection uses the file', () => {
    writeDatabase(live(directory), 1);
    writeDatabase(incoming(directory), 2);
    writeMarker(directory, 'manual-1');

    const connection = new SqliteConnection({filename: live(directory)});
    try {
      expect(versionOf(connection)).to.equal(2);
      expect(connection.database.prepare('PRAGMA quick_check').get().quick_check).to.equal('ok');
    } finally {
      connection.database.close();
    }
    expect(fs.existsSync(path.join(directory, PENDING_RESTORE_MARKER))).to.equal(false);
  });

  it('stops when neither copy can be opened', () => {
    fs.writeFileSync(live(directory), 'broken');
    writeMarker(directory, 'manual-1');

    try {
      applyPendingRestore(directory);
      expect.fail('a broken file should not be opened');
    } catch (error) {
      expect(error.code).to.equal(ErrorCode.DATABASE_DAMAGED);
    }
    expect(fs.existsSync(path.join(directory, PENDING_RESTORE_MARKER))).to.equal(true);
  });
});

/**
 * @param {string} directory
 * @returns {string}
 */
function live(directory) {
  return path.join(directory, 'openmarket.sqlite');
}

/**
 * @param {string} directory
 * @returns {string}
 */
function incoming(directory) {
  return path.join(directory, 'openmarket.sqlite.incoming');
}

/**
 * @param {string} file
 * @param {number} userVersion
 * @returns {void}
 */
function writeDatabase(file, userVersion) {
  const database = new DatabaseSync(file);
  database.exec(`PRAGMA user_version = ${userVersion}`);
  database.close();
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

/**
 * @param {SqliteConnection} connection
 * @returns {number}
 */
function versionOf(connection) {
  return Number(connection.database.prepare('PRAGMA user_version').get().user_version);
}

/**
 * @param {string} directory
 * @param {string} backupId
 * @returns {void}
 */
function writeMarker(directory, backupId) {
  const body = {backupId, stagedAt: '2024-06-15T10:15:00.000Z'};
  fs.writeFileSync(path.join(directory, PENDING_RESTORE_MARKER), `${JSON.stringify(body)}\n`);
}
