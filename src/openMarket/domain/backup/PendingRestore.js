import {assertBackupId} from './Backup';
import assertInstant from './instant';
import InvalidBackupError from './InvalidBackupError';

/**
 * A restore that is staged and waits for the next start.
 * The open database has not been replaced yet.
 */
export default class PendingRestore {

  /**
   * @param {object} params
   * @param {string} params.backupId the backup that will be applied
   * @param {string} params.safetyBackupId the BEFORE_RESTORE copy of the current shop
   * @param {string} params.stagedAt ISO-8601 UTC instant
   */
  constructor({backupId, safetyBackupId, stagedAt}) {
    this._backupId = assertBackupId(backupId);
    this._safetyBackupId = assertBackupId(safetyBackupId);
    if (this._backupId === this._safetyBackupId) {
      throw new InvalidBackupError({field: 'safetyBackupId'});
    }
    this._stagedAt = assertInstant(stagedAt, 'stagedAt');
    Object.freeze(this);
  }

  /** @returns {string} */
  get backupId() {
    return this._backupId;
  }

  /** @returns {string} */
  get safetyBackupId() {
    return this._safetyBackupId;
  }

  /** @returns {string} */
  get stagedAt() {
    return this._stagedAt;
  }

}
