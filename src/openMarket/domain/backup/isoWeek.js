const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * UTC midnight of the Monday of the ISO week that contains `ms`.
 * Weeks start on Monday. The instant is already UTC, which is how backups store time.
 * @param {number} ms
 * @returns {number}
 */
export default function isoWeekStartMs(ms) {
  const midnight = utcMidnight(ms);
  const day = new Date(midnight).getUTCDay();
  const fromMonday = day === 0 ? 6 : day - 1;
  return midnight - fromMonday * DAY_MS;
}

/**
 * @param {number} ms
 * @returns {number}
 */
function utcMidnight(ms) {
  const date = new Date(ms);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}
