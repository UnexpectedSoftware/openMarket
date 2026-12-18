import ErrorCode from '../error/ErrorCode.js';
import AppError, {defined} from '../error/AppError.js';

/**
 * The copy could not be written or read back.
 */
export default class BackupFailedError extends AppError {

  /**
   * @param {{id?: string, operation?: string, cause?: Error}} [params]
   */
  constructor({id, operation, cause} = {}) {
    super({
      code: ErrorCode.BACKUP_FAILED,
      message: 'The backup could not be written',
      userMessage: 'The backup could not be written',
      context: defined({id, operation}),
      cause,
      level: 'error'
    });
  }

}
