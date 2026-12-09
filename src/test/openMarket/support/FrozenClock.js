import SystemClock from '../../../openMarket/infrastructure/service/SystemClock';
/** @typedef {import('../../../openMarket/domain/Clock').default} Clock */

/**
 * A Clock fixed at one generated instant. `now()` returns that instant and
 * does not read the system time. Calendar dates use the application clock's
 * zone rules, so a property sees the same local date the shop clock would.
 * @implements {Clock}
 */
export default class FrozenClock {

  /**
   * @param {string} instant ISO-8601 UTC timestamp
   */
  constructor(instant) {
    /** @private */
    this._instant = instant;
    /** @private */
    this._zones = new SystemClock();
  }

  /** @returns {string} */
  now() {
    return this._instant;
  }

  /**
   * @param {{instant: string}} params
   * @returns {string}
   */
  localDate({instant}) {
    return this._zones.localDate({instant});
  }

  /** @returns {{instant: string, local: string, date: string}} */
  zonedNow() {
    return this.zoned({instant: this.now()});
  }

  /**
   * @param {{instant: string}} params
   * @returns {{instant: string, local: string, date: string}}
   */
  zoned({instant}) {
    return this._zones.zoned({instant});
  }

}
