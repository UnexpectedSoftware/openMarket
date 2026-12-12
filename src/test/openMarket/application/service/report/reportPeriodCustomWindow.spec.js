import fc from 'fast-check';
import {eachDay, previousRange} from '../../../../../openMarket/application/service/report/reportPeriod';
import {customRange} from '../../../../../openMarket/user_interface/report/ranges';
import {describeProperty} from '../../../support/propertyConfig';
import {shiftShopDate, shopDateSpan} from '../../../support/arbitraries';
import FrozenClock from '../../../support/FrozenClock';

/**
 * Custom report windows are calendar days on the shop clock.
 * The comparison window has the same calendar-day count, ends before the
 * current window, and the next calendar day starts it. A clock change inside
 * the span does not add or drop a day.
 *
 * This file keeps the property in the regular unit suite at a fixed 100 runs.
 * It is not a *.property.spec.js file, so the deep nightly run
 * (npm run test:property, FC_NUM_RUNS=10000) does not pick it up.
 */

describeProperty('report period custom window', () => {
  // The same length and contiguity for any custom range, including a clock change inside it.
  it('keeps a custom window the same length and contiguous', () => {
    fc.assert(fc.property(shopDateSpan(), span => {
      const range = customRange(span.from, span.to);
      return ordered(range)
        && eachDay(range).length === span.days
        && sameLengthAndAbutting(range);
    }), {numRuns: 100, examples: spanExamples()});
  });
});

/**
 * @returns {Array<[{clock: FrozenClock, from: string, to: string, days: number}]>}
 */
function spanExamples() {
  return [
    [spanOf('2027-03-22T12:00:00.000Z', 6)],
    [spanOf('2026-10-19T12:00:00.000Z', 6)],
    [spanOf('2026-10-01T12:00:00.000Z', 29)],
    [spanOf('2027-03-01T12:00:00.000Z', 30)],
    [spanOf('2026-01-01T12:00:00.000Z', 180)],
    [spanOf('2024-02-28T12:00:00.000Z', 2)]
  ];
}

/**
 * @param {string} instant
 * @param {number} offset Calendar days after the clock's shop date. The count includes both ends.
 * @returns {{clock: FrozenClock, from: string, to: string, days: number}}
 */
function spanOf(instant, offset) {
  const frozen = new FrozenClock(instant);
  const from = frozen.localDate({instant: frozen.now()});
  return {clock: frozen, from, to: shiftShopDate(from, offset), days: offset + 1};
}

/**
 * @param {{from: string, to: string}} range
 * @returns {boolean}
 */
function ordered(range) {
  return range.from <= range.to
    && range.from.endsWith(' 00:00:00')
    && range.to.endsWith(' 23:59:59');
}

/**
 * Same calendar-day count, previous ends strictly before current, and the days abut.
 * @param {{from: string, to: string}} range
 * @returns {boolean}
 */
function sameLengthAndAbutting(range) {
  const previous = previousRange(range);
  const currentDays = eachDay(range);
  const previousDays = eachDay(previous);
  if (!ordered(previous) || previous.to >= range.from) {
    return false;
  }
  if (currentDays.length === 0 || previousDays.length !== currentDays.length) {
    return false;
  }
  return shiftShopDate(previousDays[previousDays.length - 1], 1) === currentDays[0];
}
