import ErrorCode from '../error/ErrorCode.js';
import AppError, {defined} from '../error/AppError.js';

/**
 * The backup names schema migrations this version of the application does not know.
 * Restoring it could leave a shop the running code cannot open.
 */
export default class UnknownBackupSchemaError extends AppError {

  /**
   * @param {{id?: string, migrations?: string[]}} [params]
   */
  constructor({id, migrations} = {}) {
    super({
      code: ErrorCode.BACKUP_SCHEMA_UNKNOWN,
      message: `Backup ${id} has schema migrations this version does not know`,
      userMessage: 'This backup was made by a newer version',
      context: defined({id, migrations}),
      level: 'warn'
    });
  }

}
