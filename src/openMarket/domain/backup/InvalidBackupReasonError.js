import ErrorCode from '../error/ErrorCode.js';
import AppError, {defined} from '../error/AppError.js';

/**
 * The caller asked for a backup reason this shop does not know.
 */
export default class InvalidBackupReasonError extends AppError {

  /**
   * @param {{reason?: string}} [params]
   */
  constructor({reason} = {}) {
    super({
      code: ErrorCode.BACKUP_REASON_INVALID,
      message: `Backup reason ${reason} is not valid`,
      userMessage: 'invalid backup reason',
      context: defined({reason: typeof reason === 'string' ? reason : undefined}),
      level: 'warn'
    });
  }

}
