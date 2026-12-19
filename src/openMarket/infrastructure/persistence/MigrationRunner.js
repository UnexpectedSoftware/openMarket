import UnknownSchemaMigrationError from '../../domain/error/UnknownSchemaMigrationError';
import {raise} from '../logging/ErrorLog';
import MIGRATIONS from './migrations/index';

const SCHEMA_MIGRATION_SQL = `CREATE TABLE IF NOT EXISTS schema_migration (
  name TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
)`;

const RECORD_MIGRATION_SQL = 'INSERT INTO schema_migration (name, applied_at) VALUES (?, ?)';
const APPLIED_NAMES_SQL = 'SELECT name FROM schema_migration';
const TABLE_PRESENT_SQL =
  "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'schema_migration'";

function noBackup() {}

/**
 * Applies schema migrations in order. Each pending migration runs in its own
 * transaction and is recorded with the clock. A name this version does not
 * know refuses the open before any migration runs.
 */
export default class MigrationRunner {

  /**
   * @param {object} deps
   * @param {import('node:sqlite').DatabaseSync} deps.database
   * @param {import('../../domain/Clock').default} deps.clock
   * @param {Array<{name: string, up: Function}>} [deps.migrations]
   * @param {(pending: Array<{name: string, up: Function}>) => void} [deps.beforeMigrations]
   */
  constructor({database, clock, migrations, beforeMigrations}) {
    this._database = database;
    this._clock = clock;
    this._migrations = migrations || MIGRATIONS;
    this._beforeMigrations = beforeMigrations || noBackup;
  }

  run() {
    const recorded = new Set(appliedNames(this._database));
    assertKnown(recorded, this._migrations);
    const pending = this._migrations.filter(migration => !recorded.has(migration.name));
    if (pending.length > 0) {
      this._beforeMigrations(pending.slice());
      this._database.exec(SCHEMA_MIGRATION_SQL);
    }
    this._migrations.forEach(migration => {
      this._apply(migration, recorded);
    });
  }

  /**
   * A recorded migration still runs, so the column checks at the top of its
   * body keep working. Only a missing name is recorded, and only that run
   * sits in a transaction.
   * @param {{name: string, up: Function}} migration
   * @param {Set<string>} recorded
   */
  _apply(migration, recorded) {
    if (recorded.has(migration.name)) {
      migration.up(this._database);
      return;
    }
    const database = this._database;
    runInTransaction(database, () => {
      migration.up(database);
      database.prepare(RECORD_MIGRATION_SQL).run(migration.name, this._clock.now());
    });
    recorded.add(migration.name);
  }

}

/**
 * @param {import('node:sqlite').DatabaseSync} database
 * @returns {string[]}
 */
function appliedNames(database) {
  const present = database.prepare(TABLE_PRESENT_SQL).get();
  if (!present) {
    return [];
  }
  return database.prepare(APPLIED_NAMES_SQL).all().map(row => String(row.name));
}

/**
 * @param {Set<string>} recorded
 * @param {Array<{name: string}>} migrations
 */
function assertKnown(recorded, migrations) {
  const known = new Set(migrations.map(migration => migration.name));
  const unknown = Array.from(recorded).filter(name => !known.has(name));
  if (unknown.length > 0) {
    raise(new UnknownSchemaMigrationError({names: unknown}));
  }
}

/**
 * @param {import('node:sqlite').DatabaseSync} database
 * @param {() => void} work
 */
function runInTransaction(database, work) {
  database.exec('BEGIN');
  try {
    work();
    database.exec('COMMIT');
  } catch (error) {
    try {
      database.exec('ROLLBACK');
    } catch (rollbackError) {
      // A failed statement can already have ended the transaction.
    }
    throw error;
  }
}
