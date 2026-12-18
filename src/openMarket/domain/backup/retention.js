import BackupReason from './BackupReason';
import InvalidBackupError from './InvalidBackupError';
import isoWeekStartMs from './isoWeek';

const DAY_MS = 24 * 60 * 60 * 1000;
const LAST_ROUTINE = 7;
const WEEKLY_WEEKS = 8;
const BEFORE_DAYS = 180;

/** @type {Set<string>} */
const ROUTINE = new Set([BackupReason.DAILY, BackupReason.STARTUP]);
/** @type {Set<string>} */
const BEFORE = new Set([
  BackupReason.BEFORE_MIGRATION,
  BackupReason.BEFORE_IMPORT,
  BackupReason.BEFORE_RESTORE
]);

/**
 * Backups to delete. A backup is kept when any rule keeps it:
 * the 7 newest DAILY or STARTUP, the newest DAILY or STARTUP in each of the
 * last 8 ISO weeks (Monday, UTC, including the week of `now`), every MANUAL,
 * and every BEFORE_* backup that is at most 180 days old.
 * @param {Array<{id: string, createdAt: string, reason: string}>} backups
 * @param {string} now ISO-8601 UTC instant
 * @returns {Array<{id: string, createdAt: string, reason: string}>}
 */
export default function retention(backups, now) {
  const nowMs = requireInstant(now);
  const kept = new Set();
  const routine = backups.filter(backup => ROUTINE.has(backup.reason));
  newest(routine, LAST_ROUTINE).forEach(backup => kept.add(backup.id));
  weekly(routine, nowMs).forEach(backup => kept.add(backup.id));
  backups.forEach(backup => {
    if (backup.reason === BackupReason.MANUAL || keptBefore(backup, nowMs)) {
      kept.add(backup.id);
    }
  });
  return backups.filter(backup => !kept.has(backup.id));
}

/**
 * @param {string} now
 * @returns {number}
 */
function requireInstant(now) {
  const ms = Date.parse(now);
  if (!Number.isFinite(ms)) {
    throw new InvalidBackupError({field: 'now'});
  }
  return ms;
}

/**
 * @param {Array<{id: string, createdAt: string}>} backups
 * @param {number} count
 * @returns {Array<{id: string, createdAt: string}>}
 */
function newest(backups, count) {
  return backups.slice().sort(byCreatedDesc).slice(0, count);
}

/**
 * @param {{createdAt: string}} left
 * @param {{createdAt: string}} right
 * @returns {number}
 */
function byCreatedDesc(left, right) {
  return Date.parse(right.createdAt) - Date.parse(left.createdAt);
}

/**
 * @param {Array<{id: string, createdAt: string}>} backups
 * @param {number} nowMs
 * @returns {Array<{id: string, createdAt: string}>}
 */
function weekly(backups, nowMs) {
  const current = isoWeekStartMs(nowMs);
  const oldest = current - (WEEKLY_WEEKS - 1) * 7 * DAY_MS;
  /** @type {Map<number, {id: string, createdAt: string}>} */
  const chosen = new Map();
  backups.forEach(backup => {
    const start = isoWeekStartMs(Date.parse(backup.createdAt));
    if (start < oldest || start > current) {
      return;
    }
    const existing = chosen.get(start);
    if (!existing || Date.parse(backup.createdAt) > Date.parse(existing.createdAt)) {
      chosen.set(start, backup);
    }
  });
  return Array.from(chosen.values());
}

/**
 * @param {{reason: string, createdAt: string}} backup
 * @param {number} nowMs
 * @returns {boolean}
 */
function keptBefore(backup, nowMs) {
  if (!BEFORE.has(backup.reason)) {
    return false;
  }
  return nowMs - Date.parse(backup.createdAt) <= BEFORE_DAYS * DAY_MS;
}
