import ErrorCode from '../error/ErrorCode.js';
import AppError, {defined} from '../error/AppError.js';

/**
 * A restore is already staged. Another one would mix two copies on disk.
 * The shop has to restart so the waiting restore can be applied.
 */
export default class RestoreAlreadyPendingError extends AppError {

  /**
   * @param {{id?: string}} [params]
   */
  constructor({id} = {}) {
    super({
      code: ErrorCode.RESTORE_ALREADY_PENDING,
      message: 'A restore is already waiting for the next start',
      userMessage: 'Restart OpenMarket to finish the restore already waiting',
      context: defined({id}),
      level: 'warn'
    });
  }

}
