import ErrorCode from './ErrorCode.js';
import AppError, {defined} from './AppError.js';

const MESSAGE = 'La base de datos es de una versión más reciente. Actualiza la aplicación.';

/**
 * The file records a schema migration this version of the application does not know.
 * Startup stops before any migration runs.
 */
export default class UnknownSchemaMigrationError extends AppError {

  /**
   * @param {object} [params]
   * @param {string[]} [params.names]
   */
  constructor({names = []} = {}) {
    super({
      code: ErrorCode.SCHEMA_MIGRATION_UNKNOWN,
      message: MESSAGE,
      userMessage: MESSAGE,
      context: defined({names: names.slice().sort()}),
      level: 'error'
    });
  }

}
