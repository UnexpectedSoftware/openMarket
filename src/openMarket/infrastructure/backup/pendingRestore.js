import fs from 'fs';
import path from 'path';
import DatabaseDamagedError from '../../domain/error/DatabaseDamagedError';
import BackupVerificationFailedError from '../../domain/backup/BackupVerificationFailedError';
import {raise, record} from '../logging/ErrorLog';
import {
  ASIDE_DATABASE,
  DATABASE_FILE,
  IMAGE_FOLDERS,
  INCOMING_DATABASE,
  PENDING_RESTORE_MARKER,
  assertIntact
} from './backupFile';

const WAL = `${DATABASE_FILE}-wal`;
const SHM = `${DATABASE_FILE}-shm`;
const WAL_ASIDE = `${WAL}.aside`;
const SHM_ASIDE = `${SHM}.aside`;
const REJECTED = `${DATABASE_FILE}.rejected`;

/**
 * Applies a pending restore before the shop database is opened.
 * The marker is written only after the incoming files are complete, and each
 * rename keeps one intact copy: the live file moves aside before the incoming
 * file takes its name. A crash in the middle is finished on the next call.
 * Without a marker the incoming files are left untouched.
 * @param {string} directory shop user-data directory
 * @param {{onStep?: (step: string) => void}} [options] `onStep` runs after each rename so a test can stop halfway
 * @returns {void}
 */
export default function applyPendingRestore(directory, {onStep} = {}) {
  if (!fs.existsSync(path.join(directory, PENDING_RESTORE_MARKER))) {
    return;
  }
  const step = typeof onStep === 'function' ? onStep : () => {};
  swapDatabase(directory, step);
  IMAGE_FOLDERS.forEach(name => swapEntry(
    path.join(directory, name),
    path.join(directory, `${name}.incoming`),
    path.join(directory, `${name}.aside`),
    step,
    name
  ));
  finish(directory, step);
}

/**
 * @param {string} directory
 * @param {(step: string) => void} step
 * @returns {void}
 */
function swapDatabase(directory, step) {
  const incoming = path.join(directory, INCOMING_DATABASE);
  if (fs.existsSync(incoming)) {
    parkSidecars(directory);
    step('sidecars-parked');
  }
  swapEntry(
    path.join(directory, DATABASE_FILE),
    incoming,
    path.join(directory, ASIDE_DATABASE),
    step,
    'database'
  );
}

/**
 * The previous wal belongs to the file that is about to move aside.
 * Left in place, it would be replayed onto the restored database.
 * @param {string} directory
 * @returns {void}
 */
function parkSidecars(directory) {
  moveAside(path.join(directory, WAL), path.join(directory, WAL_ASIDE));
  moveAside(path.join(directory, SHM), path.join(directory, SHM_ASIDE));
}

/**
 * @param {string} from
 * @param {string} to
 * @returns {void}
 */
function moveAside(from, to) {
  if (!fs.existsSync(from)) {
    return;
  }
  fs.rmSync(to, {force: true});
  fs.renameSync(from, to);
}

/**
 * @param {string} directory
 * @returns {void}
 */
function restoreSidecars(directory) {
  moveBack(path.join(directory, WAL_ASIDE), path.join(directory, WAL));
  moveBack(path.join(directory, SHM_ASIDE), path.join(directory, SHM));
}

/**
 * @param {string} from
 * @param {string} to
 * @returns {void}
 */
function moveBack(from, to) {
  if (!fs.existsSync(from) || fs.existsSync(to)) {
    return;
  }
  fs.renameSync(from, to);
}

/**
 * One file or directory. The live path is never deleted: it is renamed aside,
 * and the only good copy is put back when the incoming copy is gone.
 * @param {string} live
 * @param {string} incoming
 * @param {string} aside
 * @param {(step: string) => void} step
 * @param {string} label
 * @returns {void}
 */
function swapEntry(live, incoming, aside, step, label) {
  const hasLive = fs.existsSync(live);
  const hasIncoming = fs.existsSync(incoming);
  if (!hasIncoming && hasLive) {
    return;
  }
  if (hasIncoming && hasLive) {
    if (fs.existsSync(aside)) {
      return;
    }
    fs.renameSync(live, aside);
    step(`${label}-aside`);
    fs.renameSync(incoming, live);
    step(`${label}-incoming`);
    return;
  }
  if (hasIncoming) {
    fs.renameSync(incoming, live);
    step(`${label}-incoming`);
    return;
  }
  if (fs.existsSync(aside)) {
    fs.renameSync(aside, live);
    if (label === 'database') {
      restoreSidecars(path.dirname(live));
    }
    step(`${label}-reverted`);
  }
}

/**
 * @param {string} directory
 * @param {(step: string) => void} step
 * @returns {void}
 */
function finish(directory, step) {
  const live = path.join(directory, DATABASE_FILE);
  if (!intact(live)) {
    recover(directory, live);
  }
  if (!intact(live)) {
    raise(new DatabaseDamagedError());
  }
  removeLeftovers(directory);
  step('finished');
}

/**
 * @param {string} databasePath
 * @returns {boolean}
 */
function intact(databasePath) {
  if (!fs.existsSync(databasePath)) {
    return false;
  }
  try {
    assertIntact('pending-restore', databasePath);
    return true;
  } catch (error) {
    return false;
  }
}

/**
 * Puts the aside copy back when the file now at the live path does not check out.
 * @param {string} directory
 * @param {string} live
 * @returns {void}
 */
function recover(directory, live) {
  const aside = path.join(directory, ASIDE_DATABASE);
  const rejected = path.join(directory, REJECTED);
  if (fs.existsSync(live) && fs.existsSync(aside)) {
    fs.rmSync(rejected, {force: true});
    fs.renameSync(live, rejected);
  }
  if (!fs.existsSync(live) && fs.existsSync(aside)) {
    fs.renameSync(aside, live);
    restoreSidecars(directory);
  }
  record(new BackupVerificationFailedError({id: markerBackupId(directory)}));
}

/**
 * @param {string} directory
 * @returns {string}
 */
function markerBackupId(directory) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(directory, PENDING_RESTORE_MARKER), 'utf8'));
    if (parsed && typeof parsed.backupId === 'string' && parsed.backupId !== '') {
      return parsed.backupId;
    }
  } catch (error) {
    return 'pending-restore';
  }
  return 'pending-restore';
}

/**
 * The live database has already passed the integrity check.
 * @param {string} directory
 * @returns {void}
 */
function removeLeftovers(directory) {
  const names = [
    ASIDE_DATABASE,
    WAL_ASIDE,
    SHM_ASIDE,
    INCOMING_DATABASE,
    `${INCOMING_DATABASE}.partial`,
    REJECTED,
    PENDING_RESTORE_MARKER,
    `${PENDING_RESTORE_MARKER}.partial`
  ];
  IMAGE_FOLDERS.forEach(name => {
    names.push(`${name}.aside`);
    names.push(`${name}.incoming`);
    names.push(`${name}.incoming.partial`);
  });
  names.forEach(name => {
    if (name === PENDING_RESTORE_MARKER) {
      return;
    }
    fs.rmSync(path.join(directory, name), {recursive: true, force: true});
  });
  fs.rmSync(path.join(directory, PENDING_RESTORE_MARKER), {force: true});
}
