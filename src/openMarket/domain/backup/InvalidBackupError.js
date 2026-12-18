import ErrorCode from '../error/ErrorCode.js';
import AppError, {defined} from '../error/AppError.js';

/**
 * A backup value was built with a field that cannot be stored.
 */
export default class InvalidBackupError extends AppError {

  /**
   * @param {{field?: string}} [params]
   */
  constructor({field} = {}) {
    super({
      code: ErrorCode.BACKUP_INVALID,
      message: `Backup ${field} is not valid`,
      userMessage: 'invalid backup',
      context: defined({field}),
      level: 'warn'
    });
  }

}
