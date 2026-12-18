import ErrorCode from '../error/ErrorCode.js';
import AppError, {defined} from '../error/AppError.js';

/**
 * The copied database did not pass PRAGMA integrity_check.
 */
export default class BackupVerificationFailedError extends AppError {

  /**
   * @param {{id?: string, detail?: string, cause?: Error}} [params]
   */
  constructor({id, detail, cause} = {}) {
    super({
      code: ErrorCode.BACKUP_VERIFICATION_FAILED,
      message: `Backup ${id} failed the integrity check`,
      userMessage: 'The backup failed the integrity check',
      context: defined({id, detail: clip(detail)}),
      cause,
      level: 'error'
    });
  }

}

/**
 * @param {string} [detail]
 * @returns {string | undefined}
 */
function clip(detail) {
  if (typeof detail !== 'string' || detail === '') {
    return undefined;
  }
  return detail.length > 200 ? detail.slice(0, 200) : detail;
}
