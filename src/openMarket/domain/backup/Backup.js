import {assertBackupReason} from './BackupReason';
import InvalidBackupError from './InvalidBackupError';

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,120}$/;

/**
 * One finished backup. The id is the folder name under the backups directory.
 */
export default class Backup {

  /**
   * @param {object} params
   * @param {string} params.id
   * @param {string} params.createdAt ISO-8601 UTC instant
   * @param {string} params.reason
   * @param {string} params.appVersion
   * @param {number} params.schemaVersion count of applied schema migrations
   * @param {number} params.size bytes of the copied database and images
   */
  constructor({id, createdAt, reason, appVersion, schemaVersion, size}) {
    assertBackupReason(reason);
    this._id = assertBackupId(id);
    this._createdAt = requireInstant(createdAt);
    this._reason = reason;
    this._appVersion = requireVersion(appVersion);
    this._schemaVersion = requireCount(schemaVersion, 'schemaVersion');
    this._size = requireCount(size, 'size');
    Object.freeze(this);
  }

  /** @returns {string} */
  get id() {
    return this._id;
  }

  /** @returns {string} */
  get createdAt() {
    return this._createdAt;
  }

  /** @returns {string} */
  get reason() {
    return this._reason;
  }

  /** @returns {string} */
  get appVersion() {
    return this._appVersion;
  }

  /** @returns {number} */
  get schemaVersion() {
    return this._schemaVersion;
  }

  /** @returns {number} */
  get size() {
    return this._size;
  }

}

/**
 * A single path segment. Rejects anything that could leave the backups folder.
 * @param {string} id
 * @returns {string}
 */
export function assertBackupId(id) {
  if (typeof id !== 'string' || !ID.test(id)) {
    throw new InvalidBackupError({field: 'id'});
  }
  return id;
}

/**
 * @param {string} value
 * @returns {string}
 */
function requireInstant(value) {
  if (typeof value !== 'string' || !INSTANT.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new InvalidBackupError({field: 'createdAt'});
  }
  return value;
}

/**
 * @param {string} value
 * @returns {string}
 */
function requireVersion(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new InvalidBackupError({field: 'appVersion'});
  }
  return value;
}

/**
 * @param {number} value
 * @param {string} field
 * @returns {number}
 */
function requireCount(value, field) {
  if (!Number.isInteger(value) || value < 0) {
    throw new InvalidBackupError({field});
  }
  return value;
}
