import ErrorCode from '../error/ErrorCode.js';
import AppError, {defined} from '../error/AppError.js';

/**
 * No backup folder exists for this id.
 */
export default class BackupNotFoundError extends AppError {

  /**
   * @param {{id?: string}} [params]
   */
  constructor({id} = {}) {
    super({
      code: ErrorCode.BACKUP_NOT_FOUND,
      message: `Backup ${id} was not found`,
      userMessage: 'backup not found',
      context: defined({id}),
      level: 'warn'
    });
  }

}
