import os from 'os';
import container from '../dic/Container';
import {electronUserDataDirectory} from './fixtures';
import {userDataDirectory} from '../service/sqliteDatabasePath';
import backupsDirectory from '../backup/backupsDirectory';
import BackupReason from '../../domain/backup/BackupReason';
/** @typedef {import('../../application/service/backup/CreateBackup').default} CreateBackup */
/** @typedef {import('../../domain/backup/Backup').default} Backup */

/**
 * Subscribes and resolves with the last value. The SQLite backup API is a promise,
 * so the copy is not finished when subscribe returns.
 * @param {{subscribe: Function}} observable
 * @returns {Promise<*>}
 */
export function whenDone(observable) {
  return new Promise((resolve, reject) => {
    let value;
    observable.subscribe(
      next => {
        value = next;
      },
      reject,
      () => resolve(value)
    );
  });
}

/**
 * Runs CreateBackup for a manual copy and prints the folder id.
 * @param {object} params
 * @param {CreateBackup} params.createBackup
 * @param {{write: Function}} params.out
 * @param {string} [params.directory]
 * @returns {Promise<Backup>}
 */
export async function runBackup({createBackup, out, directory}) {
  /** @type {Backup} */
  const backup = await whenDone(createBackup.createBackup({reason: BackupReason.MANUAL}));
  const where = directory ? ` in ${directory}` : '';
  out.write(`Backup ${backup.id} (${backup.size} bytes)${where}\n`);
  return backup;
}

/**
 * @param {object} [params]
 * @param {{write: Function}} [params.out]
 * @param {{write: Function}} [params.err]
 * @param {() => {createBackup: CreateBackup, directory?: string, close?: Function}} [params.openShop]
 * @returns {Promise<number>}
 */
export async function main({out = process.stdout, err = process.stderr, openShop} = {}) {
  const open = openShop || openDefaultShop;
  /** @type {{createBackup: CreateBackup, directory?: string, close?: Function} | null} */
  let opened = null;
  try {
    opened = open();
    await runBackup({createBackup: opened.createBackup, out, directory: opened.directory});
    return 0;
  } catch (error) {
    err.write(`Backup not written: ${error && error.stack ? error.stack : error}\n`);
    return 1;
  } finally {
    if (opened && typeof opened.close === 'function') {
      opened.close();
    }
  }
}

/**
 * The same user-data directory `npm run dev` uses, then the app container.
 * @returns {{createBackup: CreateBackup, directory: string, close: Function}}
 */
function openDefaultShop() {
  if (!userDataDirectory()) {
    process.env.OPENMARKET_USER_DATA = electronUserDataDirectory({
      platform: process.platform,
      env: process.env,
      home: os.homedir()
    });
  }
  const createBackup = container.getInstance({key: 'createBackup'});
  const connection = container.getInstance({key: 'sqliteConnection'});
  return {
    createBackup,
    directory: backupsDirectory(),
    close: () => connection.database.close()
  };
}

if (require.main === module) {
  main().then(code => {
    process.exitCode = code;
  });
}
