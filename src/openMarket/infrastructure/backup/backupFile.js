import fs from 'fs';
import {DatabaseSync} from 'node:sqlite';
import AppError from '../../domain/error/AppError';
import BackupVerificationFailedError from '../../domain/backup/BackupVerificationFailedError';
import {raise} from '../logging/ErrorLog';

export const DATABASE_FILE = 'openmarket.sqlite';
export const MANIFEST_FILE = 'manifest.json';
export const IMAGE_FOLDERS = ['category-images', 'product-images'];
export const PENDING_RESTORE_MARKER = 'pending-restore.json';
export const INCOMING_DATABASE = `${DATABASE_FILE}.incoming`;
export const ASIDE_DATABASE = `${DATABASE_FILE}.aside`;

const INTEGRITY_SQL = 'PRAGMA integrity_check';
export const SCHEMA_MIGRATIONS_SQL = 'SELECT name FROM schema_migration ORDER BY name';
const MIGRATION_TABLE_SQL = "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migration'";

/**
 * @param {string} id
 * @param {string} databasePath
 * @returns {void}
 */
export function assertIntact(id, databasePath) {
  /** @type {DatabaseSync | null} */
  let copy = null;
  try {
    copy = new DatabaseSync(databasePath, {readOnly: true});
    const rows = copy.prepare(INTEGRITY_SQL).all();
    if (!integrityOk(rows)) {
      raise(new BackupVerificationFailedError({id, detail: integrityDetail(rows)}));
    }
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    raise(new BackupVerificationFailedError({id, cause: error}));
  } finally {
    closeQuietly(copy);
  }
}

/**
 * Names recorded in the backup file. A file with no schema_migration table has none.
 * @param {string} id
 * @param {string} databasePath
 * @returns {string[]}
 */
export function readSchemaMigrationNames(id, databasePath) {
  /** @type {DatabaseSync | null} */
  let copy = null;
  try {
    copy = new DatabaseSync(databasePath, {readOnly: true});
    const table = copy.prepare(MIGRATION_TABLE_SQL).get();
    if (!table) {
      return [];
    }
    return copy.prepare(SCHEMA_MIGRATIONS_SQL).all().map(row => String(row.name));
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    raise(new BackupVerificationFailedError({id, cause: error}));
  } finally {
    closeQuietly(copy);
  }
}

/**
 * @param {Array<{integrity_check?: string}>} rows
 * @returns {boolean}
 */
function integrityOk(rows) {
  return rows.length === 1 && rows[0].integrity_check === 'ok';
}

/**
 * @param {Array<{integrity_check?: string}>} rows
 * @returns {string}
 */
function integrityDetail(rows) {
  return rows.map(row => row.integrity_check).filter(value => typeof value === 'string').join('; ');
}

/**
 * @param {DatabaseSync | null} copy
 * @returns {void}
 */
function closeQuietly(copy) {
  if (!copy) {
    return;
  }
  try {
    copy.close();
  } catch (error) {
    // A damaged file can refuse close. The typed error is already on its way out.
  }
}
