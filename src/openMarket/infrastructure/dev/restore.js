import {openCliShop, whenDone} from './cliShop';
/** @typedef {import('../../application/service/backup/RestoreBackup').default} RestoreBackup */
/** @typedef {import('../../application/service/backup/ListBackups').default} ListBackups */
/** @typedef {import('../../domain/backup/PendingRestore').default} PendingRestore */
/** @typedef {import('../../domain/backup/Backup').default} Backup */

/**
 * @param {object} params
 * @param {ListBackups} params.listBackups
 * @param {{write: Function}} params.out
 * @param {string} [params.directory]
 * @returns {Promise<void>}
 */
export async function printBackups({listBackups, out, directory}) {
  /** @type {Backup[]} */
  const listed = await whenDone(listBackups.listBackups());
  const where = directory ? ` in ${directory}` : '';
  out.write(`Backups${where}\n`);
  listed.forEach(backup => {
    out.write(`${backup.id} ${backup.reason} ${backup.createdAt} ${backup.size}\n`);
  });
}

/**
 * @param {object} params
 * @param {RestoreBackup} params.restoreBackup
 * @param {string} params.id
 * @param {{write: Function}} params.out
 * @returns {Promise<PendingRestore>}
 */
export async function runRestore({restoreBackup, id, out}) {
  /** @type {PendingRestore} */
  const pending = await whenDone(restoreBackup.restoreBackup({id}));
  out.write(`Restore of ${pending.backupId} is ready. Restart OpenMarket to apply it.\n`);
  out.write(`Safety copy ${pending.safetyBackupId}.\n`);
  return pending;
}

/**
 * @param {object} [params]
 * @param {string[]} [params.argv]
 * @param {{write: Function}} [params.out]
 * @param {{write: Function}} [params.err]
 * @param {() => {restoreBackup: RestoreBackup, listBackups: ListBackups, directory?: string, close?: Function}} [params.openShop]
 * @returns {Promise<number>}
 */
export async function main({argv = process.argv, out = process.stdout, err = process.stderr, openShop} = {}) {
  const args = argv.slice(2).filter(arg => arg !== '--');
  const open = openShop || openDefaultShop;
  /** @type {{restoreBackup: RestoreBackup, listBackups: ListBackups, directory?: string, close?: Function} | null} */
  let opened = null;
  try {
    opened = open();
    if (args.includes('--list')) {
      await printBackups({listBackups: opened.listBackups, out, directory: opened.directory});
      return 0;
    }
    const id = args.find(arg => !arg.startsWith('--'));
    if (!id) {
      err.write('Usage: npm run restore -- <backup-id>\n       npm run restore -- --list\n');
      return 1;
    }
    await runRestore({restoreBackup: opened.restoreBackup, id, out});
    return 0;
  } catch (error) {
    err.write(`Restore not started: ${error && error.stack ? error.stack : error}\n`);
    return 1;
  } finally {
    if (opened && typeof opened.close === 'function') {
      opened.close();
    }
  }
}

/**
 * @returns {{restoreBackup: RestoreBackup, listBackups: ListBackups, directory: string, close: Function}}
 */
function openDefaultShop() {
  const opened = openCliShop();
  return {
    restoreBackup: opened.get('restoreBackup'),
    listBackups: opened.get('listBackups'),
    directory: opened.directory,
    close: opened.close
  };
}

if (require.main === module) {
  main().then(code => {
    process.exitCode = code;
  });
}
