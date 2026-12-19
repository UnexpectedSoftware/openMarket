import InvalidBackupError from './InvalidBackupError';

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * A UTC instant with milliseconds, the form the shop clock writes.
 * @param {string} value
 * @param {string} field
 * @returns {string}
 */
export default function assertInstant(value, field) {
  if (typeof value !== 'string' || !INSTANT.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new InvalidBackupError({field});
  }
  return value;
}
