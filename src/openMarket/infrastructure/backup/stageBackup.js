import fs from 'fs';
import path from 'path';
import BackupNotFoundError from '../../domain/backup/BackupNotFoundError';
import RestoreAlreadyPendingError from '../../domain/backup/RestoreAlreadyPendingError';
import {raise} from '../logging/ErrorLog';
import {
  DATABASE_FILE,
  IMAGE_FOLDERS,
  INCOMING_DATABASE,
  PENDING_RESTORE_MARKER,
  assertIntact
} from './backupFile';

/**
 * Copies a verified backup beside the live shop and writes the marker last.
 * A failure removes the staged files and leaves the open database in place.
 * @param {object} params
 * @param {string} params.backupFolder
 * @param {string} params.shopDirectory
 * @param {string} params.backupId
 * @param {string} params.stagedAt
 * @returns {void}
 */
export default function stageBackup({backupFolder, shopDirectory, backupId, stagedAt}) {
  if (fs.existsSync(markerPath(shopDirectory))) {
    raise(new RestoreAlreadyPendingError({id: backupId}));
  }
  const source = path.join(backupFolder, DATABASE_FILE);
  if (!fs.existsSync(source)) {
    raise(new BackupNotFoundError({id: backupId}));
  }
  assertIntact(backupId, source);
  try {
    copyDurable(source, path.join(shopDirectory, INCOMING_DATABASE));
    assertIntact(backupId, path.join(shopDirectory, INCOMING_DATABASE));
    stageImageFolders(backupFolder, shopDirectory);
    writeMarker(shopDirectory, {backupId, stagedAt});
  } catch (error) {
    removeStaging(shopDirectory);
    throw error;
  }
}

/**
 * @param {string} shopDirectory
 * @returns {string}
 */
function markerPath(shopDirectory) {
  return path.join(shopDirectory, PENDING_RESTORE_MARKER);
}

/**
 * @param {string} source
 * @param {string} destination
 * @returns {void}
 */
function copyDurable(source, destination) {
  const partial = `${destination}.partial`;
  fs.rmSync(partial, {force: true});
  fs.copyFileSync(source, partial);
  fsyncFile(partial);
  fs.renameSync(partial, destination);
}

/**
 * @param {string} file
 * @returns {void}
 */
function fsyncFile(file) {
  const fd = fs.openSync(file, 'r+');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Every image folder is staged, including an empty one, so the next start
 * replaces the live folder instead of keeping pictures the backup does not have.
 * @param {string} backupFolder
 * @param {string} shopDirectory
 * @returns {void}
 */
function stageImageFolders(backupFolder, shopDirectory) {
  IMAGE_FOLDERS.forEach(name => {
    const partial = path.join(shopDirectory, `${name}.incoming.partial`);
    const incoming = path.join(shopDirectory, `${name}.incoming`);
    fs.rmSync(partial, {recursive: true, force: true});
    fs.rmSync(incoming, {recursive: true, force: true});
    const source = path.join(backupFolder, name);
    if (fs.existsSync(source) && fs.statSync(source).isDirectory()) {
      fs.cpSync(source, partial, {recursive: true, dereference: true});
    } else {
      fs.mkdirSync(partial);
    }
    fs.renameSync(partial, incoming);
  });
}

/**
 * @param {string} shopDirectory
 * @param {{backupId: string, stagedAt: string}} body
 * @returns {void}
 */
function writeMarker(shopDirectory, body) {
  const partial = `${markerPath(shopDirectory)}.partial`;
  fs.writeFileSync(partial, `${JSON.stringify(body)}\n`);
  fsyncFile(partial);
  fs.renameSync(partial, markerPath(shopDirectory));
}

/**
 * Staged files only. The live database and the live image folders stay.
 * @param {string} shopDirectory
 * @returns {void}
 */
function removeStaging(shopDirectory) {
  const names = [
    INCOMING_DATABASE,
    `${INCOMING_DATABASE}.partial`,
    PENDING_RESTORE_MARKER,
    `${PENDING_RESTORE_MARKER}.partial`
  ];
  IMAGE_FOLDERS.forEach(name => {
    names.push(`${name}.incoming`);
    names.push(`${name}.incoming.partial`);
  });
  names.forEach(name => fs.rmSync(path.join(shopDirectory, name), {recursive: true, force: true}));
}
