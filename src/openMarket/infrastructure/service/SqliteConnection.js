import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import DatabaseDamagedError from '../../domain/error/DatabaseDamagedError';
import ForeignKeysNotEnforcedError from '../../domain/error/ForeignKeysNotEnforcedError';
import {raise, record} from '../logging/ErrorLog';
import MigrationRunner from '../persistence/MigrationRunner';
import {dropInvoiceGuards, installInvoiceGuards} from '../persistence/migrations/invoiceGuards';
import SystemClock from './SystemClock';
import sqliteDatabasePath from './sqliteDatabasePath';

const BUSY_TIMEOUT_MS = 5000;
const SQLITE_CORRUPT = 11;
const SQLITE_NOTADB = 26;

/**
 * A file database gets WAL, a full sync, a busy timeout and foreign keys.
 * `:memory:` stays as the driver opened it; unit tests use that path.
 * @param {string} databasePath
 * @returns {import('node:sqlite').DatabaseSync}
 */
function openDatabase(databasePath) {
  const database = openHandle(databasePath);
  if (databasePath === ':memory:') {
    return database;
  }
  try {
    configureFileDatabase(database);
    return database;
  } catch (error) {
    closeQuietly(database);
    throw error;
  }
}

/**
 * @param {string} databasePath
 * @returns {import('node:sqlite').DatabaseSync}
 */
function openHandle(databasePath) {
  try {
    return new DatabaseSync(databasePath);
  } catch (error) {
    if (databasePath !== ':memory:' && isCorruptDatabase(error)) {
      raise(new DatabaseDamagedError({cause: error}));
    }
    throw error;
  }
}

/**
 * Integrity first, then durability, then foreign keys. `quick_check` runs
 * before WAL because switching the journal writes the file header.
 * @param {import('node:sqlite').DatabaseSync} database
 */
function configureFileDatabase(database) {
  assertIntact(database);
  database.exec('PRAGMA journal_mode = WAL');
  database.exec('PRAGMA synchronous = FULL');
  database.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
  applyForeignKeys(database);
}

/**
 * @param {import('node:sqlite').DatabaseSync} database
 */
function assertIntact(database) {
  let status;
  try {
    const row = database.prepare('PRAGMA quick_check').get();
    status = row && row.quick_check;
  } catch (error) {
    raise(new DatabaseDamagedError({cause: error}));
  }
  if (status !== 'ok') {
    raise(new DatabaseDamagedError({detail: status}));
  }
}

/**
 * `node:sqlite` enables foreign keys on open. A file that already has
 * violations is turned off, or the next write fails and the shop stops.
 * @param {import('node:sqlite').DatabaseSync} database
 */
function applyForeignKeys(database) {
  const violations = database.prepare('PRAGMA foreign_key_check').all();
  if (violations.length === 0) {
    database.exec('PRAGMA foreign_keys = ON');
    return;
  }
  database.exec('PRAGMA foreign_keys = OFF');
  record(new ForeignKeysNotEnforcedError({tables: violatedTables(violations)}));
}

/**
 * Table names only. Row ids and parent keys stay out of the log.
 * @param {Array<{table?: string}>} rows
 * @returns {string[]}
 */
function violatedTables(rows) {
  const names = rows.map(row => row.table);
  return Array.from(new Set(names)).sort();
}

/**
 * @param {*} error
 * @returns {boolean}
 */
function isCorruptDatabase(error) {
  const code = error && error.errcode;
  return code === SQLITE_CORRUPT || code === SQLITE_NOTADB;
}

/**
 * @param {{close: Function}} database
 */
function closeQuietly(database) {
  try {
    database.close();
  } catch (error) {
    // A damaged file can refuse close. The typed error is already on its way out.
  }
}

export default class SqliteConnection {
  /**
   * Opens the shop file, checks it, then runs pending schema migrations.
   * `migrations` defaults to the shipped list. `beforeMigrations` runs first
   * when any name is not yet recorded, so a backup can be taken only then.
   * @param {object} [options]
   * @param {string} [options.filename]
   * @param {import('../../domain/Clock').default} [options.clock]
   * @param {Array<{name: string, up: Function}>} [options.migrations]
   * @param {(pending: Array<{name: string, up: Function}>) => void} [options.beforeMigrations]
   */
  constructor({filename, clock, migrations, beforeMigrations} = {}) {
    const databasePath = filename || sqliteDatabasePath();
    if (databasePath !== ':memory:') {
      fs.mkdirSync(path.dirname(databasePath), {recursive: true});
    }
    this._database = openDatabase(databasePath);
    try {
      new MigrationRunner({
        database: this._database,
        clock: clock || new SystemClock(),
        migrations,
        beforeMigrations
      }).run();
      dropInvoiceGuards(this._database);
      installInvoiceGuards(this._database);
    } catch (error) {
      closeQuietly(this._database);
      throw error;
    }
  }

  get database() {
    return this._database;
  }
}
