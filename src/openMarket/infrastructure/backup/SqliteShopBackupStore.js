import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {backup} from 'node:sqlite';
import * as Rx from 'rxjs';
import 'rxjs/add/observable/defer';
import 'rxjs/add/observable/fromPromise';
import 'rxjs/add/observable/of';
import 'rxjs/add/observable/throw';
import 'rxjs/add/operator/catch';
import 'rxjs/add/operator/map';
import AppError from '../../domain/error/AppError';
import Backup, {assertBackupId} from '../../domain/backup/Backup';
import {assertBackupReason} from '../../domain/backup/BackupReason';
import BackupFailedError from '../../domain/backup/BackupFailedError';
import BackupNotFoundError from '../../domain/backup/BackupNotFoundError';
import RestoreFailedError from '../../domain/backup/RestoreFailedError';
import observableError from '../logging/observableError';
import {raise, rethrow} from '../logging/ErrorLog';
import {
  DATABASE_FILE,
  IMAGE_FOLDERS,
  MANIFEST_FILE,
  PENDING_RESTORE_MARKER,
  SCHEMA_MIGRATIONS_SQL,
  assertIntact,
  readSchemaMigrationNames
} from './backupFile';
import stageBackup from './stageBackup';
/** @typedef {import('../../domain/backup/ShopBackupStore').default} ShopBackupStore */
/** @typedef {import('../../domain/Clock').default} Clock */
/** @typedef {import('../service/SqliteConnection').default} SqliteConnection */

/**
 * Online backup of the open shop database, plus the image folders beside it.
 * @implements {ShopBackupStore}
 */
export default class SqliteShopBackupStore {

  /**
   * @param {object} deps
   * @param {SqliteConnection} deps.connection
   * @param {Clock} deps.clock
   * @param {string} deps.directory backups folder
   * @param {string} deps.appVersion
   */
  constructor({connection, clock, directory, appVersion}) {
    if (!directory || typeof appVersion !== 'string' || appVersion.trim() === '') {
      raise(new BackupFailedError({operation: 'configure'}));
    }
    this._database = connection.database;
    this._clock = clock;
    this._directory = directory;
    this._appVersion = appVersion;
  }

  /**
   * @param {{reason: string}} params
   * @returns {import('rxjs/Observable').Observable<Backup>}
   */
  create({reason}) {
    return Rx.Observable.defer(() => this._start(reason));
  }

  /**
   * @returns {import('rxjs/Observable').Observable<Backup[]>}
   */
  list() {
    return Rx.Observable.defer(() => {
      if (!fs.existsSync(this._directory)) {
        return Rx.Observable.of([]);
      }
      const backups = fs.readdirSync(this._directory, {withFileTypes: true})
        .filter(entry => entry.isDirectory())
        .map(entry => this._read(entry.name))
        .filter(entry => entry !== null)
        .sort(byCreatedDesc);
      return Rx.Observable.of(backups);
    });
  }

  /**
   * @param {{id: string}} params
   * @returns {import('rxjs/Observable').Observable<null>}
   */
  remove({id}) {
    return Rx.Observable.defer(() => {
      const folder = this._folder(id);
      if (!fs.existsSync(folder)) {
        raise(new BackupNotFoundError({id}));
      }
      try {
        fs.rmSync(folder, {recursive: true, force: true});
      } catch (error) {
        rethrow(error, {message: 'Could not remove the backup', context: {id, operation: 'remove'}});
      }
      return Rx.Observable.of(null);
    });
  }

  /**
   * @param {{id: string}} params
   * @returns {import('rxjs/Observable').Observable<Backup>}
   */
  verify({id}) {
    return Rx.Observable.defer(() => {
      const databasePath = path.join(this._folder(id), DATABASE_FILE);
      if (!fs.existsSync(databasePath)) {
        raise(new BackupNotFoundError({id}));
      }
      assertIntact(id, databasePath);
      const stored = this._read(id);
      if (!stored) {
        raise(new BackupNotFoundError({id}));
      }
      return Rx.Observable.of(stored);
    });
  }

  /**
   * @param {{id: string}} params
   * @returns {import('rxjs/Observable').Observable<string[]>}
   */
  schemaMigrations({id}) {
    return Rx.Observable.defer(() => {
      const databasePath = path.join(this._folder(id), DATABASE_FILE);
      if (!fs.existsSync(databasePath)) {
        raise(new BackupNotFoundError({id}));
      }
      return Rx.Observable.of(readSchemaMigrationNames(id, databasePath));
    });
  }

  /**
   * @returns {import('rxjs/Observable').Observable<boolean>}
   */
  restorePending() {
    return Rx.Observable.defer(() => {
      const marker = path.join(databaseDirectoryOf(this._database), PENDING_RESTORE_MARKER);
      return Rx.Observable.of(fs.existsSync(marker));
    });
  }

  /**
   * @param {{id: string, stagedAt: string}} params
   * @returns {import('rxjs/Observable').Observable<null>}
   */
  stageRestore({id, stagedAt}) {
    return Rx.Observable.defer(() => {
      try {
        stageBackup({
          backupFolder: this._folder(id),
          shopDirectory: databaseDirectoryOf(this._database),
          backupId: id,
          stagedAt
        });
      } catch (error) {
        if (error instanceof AppError) {
          throw error;
        }
        raise(new RestoreFailedError({id, operation: 'stage', cause: error}));
      }
      return Rx.Observable.of(null);
    });
  }

  /**
   * @param {string} reason
   * @returns {import('rxjs/Observable').Observable<Backup>}
   */
  _start(reason) {
    assertBackupReason(reason);
    const createdAt = this._clock.now();
    const id = folderName(this._clock.zoned({instant: createdAt}), reason);
    const folder = this._folder(id);
    prepareFolder(this._directory, folder, id);
    const databaseDirectory = databaseDirectoryOf(this._database);
    const destination = path.join(folder, DATABASE_FILE);
    return Rx.Observable.fromPromise(backup(this._database, destination))
      .map(() => this._finish({id, reason, createdAt, folder, databaseDirectory}))
      .catch(error => fail(folder, id, error));
  }

  /**
   * @param {object} params
   * @param {string} params.id
   * @param {string} params.reason
   * @param {string} params.createdAt
   * @param {string} params.folder
   * @param {string} params.databaseDirectory
   * @returns {Backup}
   */
  _finish({id, reason, createdAt, folder, databaseDirectory}) {
    copyImageFolders(databaseDirectory, folder);
    const files = hashFiles(folder);
    const schema = schemaSnapshot(this._database);
    const size = files.reduce((sum, file) => sum + file.bytes, 0);
    const stored = new Backup({
      id,
      createdAt,
      reason,
      appVersion: this._appVersion,
      schemaVersion: schema.schemaVersion,
      schemaMigrations: schema.schemaMigrations,
      size
    });
    writeManifest({folder, stored, schemaMigrations: schema.schemaMigrations, files});
    return stored;
  }

  /**
   * @param {string} id
   * @returns {Backup | null}
   */
  _read(id) {
    const manifestPath = path.join(this._folder(id), MANIFEST_FILE);
    if (!fs.existsSync(manifestPath)) {
      return null;
    }
    return backupFromManifest(readManifest(manifestPath, id), id);
  }

  /**
   * @param {string} id
   * @returns {string}
   */
  _folder(id) {
    return path.join(this._directory, assertBackupId(id));
  }

}

/**
 * @typedef {object} ManifestBody
 * @property {string} id
 * @property {string} createdAt
 * @property {string} reason
 * @property {string} appVersion
 * @property {number} schemaVersion
 * @property {string[]} schemaMigrations
 * @property {number} size
 */

/**
 * @param {string} manifestPath
 * @param {string} id
 * @returns {ManifestBody | null}
 */
function readManifest(manifestPath, id) {
  try {
    return JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    rethrow(error, {message: 'Could not read the backup manifest', context: {id, operation: 'list'}});
  }
}

/**
 * @param {ManifestBody} parsed
 * @param {string} id
 * @returns {Backup}
 */
function backupFromManifest(parsed, id) {
  if (!parsed || parsed.id !== id) {
    raise(new BackupFailedError({id, operation: 'list'}));
  }
  return new Backup({
    id: parsed.id,
    createdAt: parsed.createdAt,
    reason: parsed.reason,
    appVersion: parsed.appVersion,
    schemaVersion: parsed.schemaVersion,
    schemaMigrations: parsed.schemaMigrations,
    size: parsed.size
  });
}

/**
 * Shop-local stamp yyyyMMdd-HHmmss plus the reason. `zoned.local` is
 * `YYYY-MM-DDTHH:mm:ss±HH:MM` from the clock.
 * @param {{local: string}} zoned
 * @param {string} reason
 * @returns {string}
 */
function folderName(zoned, reason) {
  const local = zoned.local;
  const date = local.slice(0, 10).replace(/-/g, '');
  const time = local.slice(11, 19).replace(/:/g, '');
  return `${date}-${time}-${reason}`;
}

/**
 * @param {string} root
 * @param {string} folder
 * @param {string} id
 * @returns {void}
 */
function prepareFolder(root, folder, id) {
  fs.mkdirSync(root, {recursive: true});
  if (fs.existsSync(folder)) {
    raise(new BackupFailedError({id, operation: 'create'}));
  }
  fs.mkdirSync(folder);
}

/**
 * @param {import('node:sqlite').DatabaseSync} database
 * @returns {string}
 */
function databaseDirectoryOf(database) {
  const databasePath = database.location();
  if (!databasePath) {
    raise(new BackupFailedError({operation: 'create'}));
  }
  return path.dirname(databasePath);
}

/**
 * @param {string} folder
 * @param {string} id
 * @param {*} error
 * @returns {import('rxjs/Observable').Observable<any>}
 */
function fail(folder, id, error) {
  fs.rmSync(folder, {recursive: true, force: true});
  if (error instanceof AppError) {
    return Rx.Observable.throw(error);
  }
  return observableError(new BackupFailedError({id, operation: 'create', cause: error}));
}

/**
 * @param {string} databaseDirectory
 * @param {string} folder
 * @returns {void}
 */
function copyImageFolders(databaseDirectory, folder) {
  IMAGE_FOLDERS.forEach(name => {
    const source = path.join(databaseDirectory, name);
    if (!fs.existsSync(source) || !fs.statSync(source).isDirectory()) {
      return;
    }
    fs.cpSync(source, path.join(folder, name), {recursive: true, dereference: true});
  });
}

/**
 * @param {import('node:sqlite').DatabaseSync} database
 * @returns {{schemaVersion: number, schemaMigrations: string[]}}
 */
function schemaSnapshot(database) {
  try {
    const schemaMigrations = database.prepare(SCHEMA_MIGRATIONS_SQL).all().map(row => String(row.name));
    return {schemaVersion: schemaMigrations.length, schemaMigrations};
  } catch (error) {
    rethrow(error, {message: 'Could not read schema migrations', context: {operation: 'create'}});
  }
}

/**
 * @param {object} params
 * @param {string} params.folder
 * @param {Backup} params.stored
 * @param {string[]} params.schemaMigrations
 * @param {Array<{path: string, sha256: string, bytes: number}>} params.files
 * @returns {void}
 */
function writeManifest({folder, stored, schemaMigrations, files}) {
  const body = {
    id: stored.id,
    createdAt: stored.createdAt,
    reason: stored.reason,
    appVersion: stored.appVersion,
    schemaVersion: stored.schemaVersion,
    schemaMigrations,
    size: stored.size,
    files
  };
  fs.writeFileSync(path.join(folder, MANIFEST_FILE), `${JSON.stringify(body, null, 2)}\n`);
}

/**
 * @param {string} folder
 * @returns {Array<{path: string, sha256: string, bytes: number}>}
 */
function hashFiles(folder) {
  return walkFiles(folder).map(file => ({
    path: path.relative(folder, file).split(path.sep).join('/'),
    sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
    bytes: fs.statSync(file).size
  })).sort(byPath);
}

/**
 * @param {string} folder
 * @returns {string[]}
 */
function walkFiles(folder) {
  /** @type {string[]} */
  const found = [];
  fs.readdirSync(folder, {withFileTypes: true}).forEach(entry => {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full).forEach(file => found.push(file));
      return;
    }
    if (entry.isFile()) {
      found.push(full);
    }
  });
  return found;
}

/**
 * @param {Backup} left
 * @param {Backup} right
 * @returns {number}
 */
function byCreatedDesc(left, right) {
  return Date.parse(right.createdAt) - Date.parse(left.createdAt);
}

/**
 * @param {{path: string}} left
 * @param {{path: string}} right
 * @returns {number}
 */
function byPath(left, right) {
  if (left.path < right.path) {
    return -1;
  }
  if (left.path > right.path) {
    return 1;
  }
  return 0;
}
