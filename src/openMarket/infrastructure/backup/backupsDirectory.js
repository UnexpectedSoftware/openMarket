import path from 'path';
import sqliteDatabasePath, {userDataDirectory} from '../service/sqliteDatabasePath';

/**
 * Folder that holds backup snapshots. Uses the shop user-data directory when
 * one is set, otherwise the directory that contains the database file.
 * @returns {string}
 */
export default function backupsDirectory() {
  const root = userDataDirectory() || path.dirname(sqliteDatabasePath());
  return path.join(root, 'backups');
}
