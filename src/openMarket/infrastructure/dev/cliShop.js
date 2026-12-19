import os from 'os';
import container from '../dic/Container';
import {electronUserDataDirectory} from './fixtures';
import {userDataDirectory} from '../service/sqliteDatabasePath';
import backupsDirectory from '../backup/backupsDirectory';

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
 * The same user-data directory `npm run dev` uses, then the app container.
 * @returns {{get: (key: string) => *, directory: string, close: Function}}
 */
export function openCliShop() {
  if (!userDataDirectory()) {
    process.env.OPENMARKET_USER_DATA = electronUserDataDirectory({
      platform: process.platform,
      env: process.env,
      home: os.homedir()
    });
  }
  const connection = container.getInstance({key: 'sqliteConnection'});
  return {
    get(key) {
      return container.getInstance({key});
    },
    directory: backupsDirectory(),
    close: () => connection.database.close()
  };
}
