import ErrorCode from '../error/ErrorCode.js';
import AppError, {defined} from '../error/AppError.js';

/**
 * The restored files could not be staged beside the live shop.
 * The open database was not replaced.
 */
export default class RestoreFailedError extends AppError {

  /**
   * @param {{id?: string, operation?: string, cause?: Error}} [params]
   */
  constructor({id, operation, cause} = {}) {
    super({
      code: ErrorCode.RESTORE_FAILED,
      message: 'The restore could not be prepared',
      userMessage: 'The restore could not be prepared',
      context: defined({id, operation}),
      cause,
      level: 'error'
    });
  }

}
