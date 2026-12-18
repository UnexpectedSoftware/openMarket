/**
 * A backup was written and passed the integrity check.
 * Recorded live. The folder is the durable copy, so this event is not stored
 * in the database that was just snapshotted.
 */
export default class BackupCreated {

  static get type() {
    return 'BackupCreated';
  }

  /**
   * @param {object} params
   * @param {string} params.id
   * @param {string} params.reason
   * @param {string} params.createdAt
   * @param {number} params.size
   */
  constructor({id, reason, createdAt, size}) {
    this.id = id;
    this.reason = reason;
    this.createdAt = createdAt;
    this.size = size;
  }

}
