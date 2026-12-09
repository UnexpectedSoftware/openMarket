/**
 * Shop-calendar dates for the e2e seed. A day is a date in the clock's
 * zone, so a clock change inside the span stays on the same report day.
 */

/**
 * @param {{days: number, clock: {now: () => string, zoned: (query: {instant: string}) => {date: string, local: string}}}} shift
 * @returns {{isoDate: string, stamp: string}}
 */
function shopCalendarDaysAgo({days, clock}) {
  if (!Number.isInteger(days) || days < 0) {
    throw new Error('Calendar day offset must be a whole number');
  }
  const zoned = clock.zoned({instant: clock.now()});
  const isoDate = shiftIsoDate(zoned.date, days);
  return {
    isoDate,
    stamp: displayDate(isoDate) + ' ' + wallClock(zoned.local)
  };
}

/**
 * `DD/MM/YYYY HH:mm:ss` for one zoned instant.
 * @param {{date: string, local: string}} zoned
 * @returns {string}
 */
function displayStamp(zoned) {
  return displayDate(zoned.date) + ' ' + wallClock(zoned.local);
}

/**
 * @param {string} isoDate `YYYY-MM-DD`
 * @param {number} days
 * @returns {string}
 */
function shiftIsoDate(isoDate, days) {
  const parts = dateParts(isoDate);
  const utc = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  utc.setUTCDate(utc.getUTCDate() - days);
  const month = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const day = String(utc.getUTCDate()).padStart(2, '0');
  return utc.getUTCFullYear() + '-' + month + '-' + day;
}

/**
 * @param {string} isoDate `YYYY-MM-DD`
 * @returns {string} `DD/MM/YYYY`
 */
function displayDate(isoDate) {
  const parts = dateParts(isoDate);
  const month = String(parts.month).padStart(2, '0');
  const day = String(parts.day).padStart(2, '0');
  return day + '/' + month + '/' + parts.year;
}

/**
 * @param {string} isoDate
 * @returns {{year: number, month: number, day: number}}
 */
function dateParts(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) {
    throw new Error('Shop calendar date is not YYYY-MM-DD');
  }
  return {year: Number(match[1]), month: Number(match[2]), day: Number(match[3])};
}

/**
 * @param {string} local Offset timestamp from the shop clock.
 * @returns {string} `HH:mm:ss`
 */
function wallClock(local) {
  const match = /T(\d{2}):(\d{2}):(\d{2})/.exec(local);
  if (!match) {
    throw new Error('Shop clock did not return a local time');
  }
  return match[1] + ':' + match[2] + ':' + match[3];
}

export default {
  shopCalendarDaysAgo,
  displayStamp
};
