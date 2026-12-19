/**
 * A restore was verified, a BEFORE_RESTORE copy was kept, and the files were
 * staged for the next start. Recorded live. The swap has not happened yet,
 * so this event is not stored in the database that is about to be replaced.
 */
export default class BackupRestoreScheduled {

  static get type() {
    return 'BackupRestoreScheduled';
  }

  /**
   * @param {object} params
   * @param {string} params.backupId
   * @param {string} params.safetyBackupId
   * @param {string} params.stagedAt
   */
  constructor({backupId, safetyBackupId, stagedAt}) {
    this.backupId = backupId;
    this.safetyBackupId = safetyBackupId;
    this.stagedAt = stagedAt;
  }

}
