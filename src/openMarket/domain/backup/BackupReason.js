import InvalidBackupReasonError from './InvalidBackupReasonError';

/**
 * Why a backup was taken. The folder name ends with this token.
 * Automatic triggers are a later change; the values exist so retention can tell them apart.
 */
const BackupReason = Object.freeze({
  MANUAL: 'MANUAL',
  STARTUP: 'STARTUP',
  DAILY: 'DAILY',
  BEFORE_MIGRATION: 'BEFORE_MIGRATION',
  BEFORE_IMPORT: 'BEFORE_IMPORT',
  BEFORE_RESTORE: 'BEFORE_RESTORE'
});

const ALL = new Set(Object.keys(BackupReason).map(key => BackupReason[key]));

/**
 * @param {string} reason
 * @returns {void}
 */
export function assertBackupReason(reason) {
  if (!ALL.has(reason)) {
    throw new InvalidBackupReasonError({reason});
  }
}

export default BackupReason;
