import ErrorCode from './ErrorCode.js';
import AppError, {defined} from './AppError.js';

/**
 * Existing rows already break a foreign key, so enforcement stays off
 * and the shop keeps running. `tables` names those tables and nothing else.
 */
export default class ForeignKeysNotEnforcedError extends AppError {

  /**
   * @param {object} [params]
   * @param {string[]} [params.tables]
   */
  constructor({tables = []} = {}) {
    super({
      code: ErrorCode.FOREIGN_KEYS_NOT_ENFORCED,
      message: 'Foreign keys stay off because existing rows violate a constraint',
      userMessage: 'Foreign keys stay off because existing rows violate a constraint',
      context: defined({tables}),
      level: 'warn'
    });
  }

}
