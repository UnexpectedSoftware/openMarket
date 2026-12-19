import ErrorCode from './ErrorCode.js';
import AppError, {defined} from './AppError.js';

const DAMAGED_MESSAGE = 'La base de datos está dañada. Restaura una copia de seguridad.';

/**
 * Startup integrity check failed. The shop stops before any write.
 * A pending restore is applied before this check. The text names the backups folder.
 */
export default class DatabaseDamagedError extends AppError {

  /**
   * @param {object} [params]
   * @param {Error} [params.cause]
   * @param {string} [params.detail] `quick_check` text when the driver returned a row.
   */
  constructor({cause, detail} = {}) {
    super({
      code: ErrorCode.DATABASE_DAMAGED,
      message: DAMAGED_MESSAGE,
      userMessage: DAMAGED_MESSAGE,
      context: defined({detail}),
      cause,
      level: 'error'
    });
  }

}
