import {expect} from 'chai';
import * as Rx from 'rxjs';
import 'rxjs/add/observable/of';
import 'rxjs/add/observable/throw';
import Backup from '../../../../openMarket/domain/backup/Backup';
import BackupReason from '../../../../openMarket/domain/backup/BackupReason';
import PendingRestore from '../../../../openMarket/domain/backup/PendingRestore';
import {main} from '../../../../openMarket/infrastructure/dev/restore';

describe('restore command', () => {
  it('lists the backups and where they are', async () => {
    const lines = [];
    let closed = false;
    const code = await main({
      argv: ['node', 'restore.js', '--list'],
      out: {write: line => lines.push(line)},
      err: {write: () => {}},
      openShop: () => ({
        listBackups: {listBackups: () => Rx.Observable.of([sample()])},
        restoreBackup: {restoreBackup: () => Rx.Observable.throw(new Error('should not restore'))},
        directory: '/tmp/shop/backups',
        close: () => {
          closed = true;
        }
      })
    });

    expect(code).to.equal(0);
    expect(lines.join('')).to.equal(
      'Backups in /tmp/shop/backups\nmanual-1 MANUAL 2024-06-15T10:15:00.000Z 40\n'
    );
    expect(closed).to.equal(true);
  });

  it('stages the named backup and tells the shop to restart', async () => {
    const lines = [];
    /** @type {string} */
    let restored = '';
    const code = await main({
      argv: ['node', 'restore.js', '--', 'manual-1'],
      out: {write: line => lines.push(line)},
      err: {write: () => {}},
      openShop: () => ({
        restoreBackup: {
          restoreBackup({id}) {
            restored = id;
            return Rx.Observable.of(new PendingRestore({
              backupId: id,
              safetyBackupId: 'before-1',
              stagedAt: '2024-06-15T10:20:00.000Z'
            }));
          }
        },
        listBackups: {listBackups: () => Rx.Observable.of([])},
        close: () => {}
      })
    });

    expect(code).to.equal(0);
    expect(restored).to.equal('manual-1');
    expect(lines.join('')).to.equal(
      'Restore of manual-1 is ready. Restart OpenMarket to apply it.\nSafety copy before-1.\n'
    );
  });

  it('prints usage when no backup id is given', async () => {
    const errors = [];
    let closed = false;
    const code = await main({
      argv: ['node', 'restore.js'],
      out: {write: () => {}},
      err: {write: line => errors.push(line)},
      openShop: () => ({
        close: () => {
          closed = true;
        }
      })
    });

    expect(code).to.equal(1);
    expect(closed).to.equal(true);
    expect(errors.join('')).to.equal(
      'Usage: npm run restore -- <backup-id>\n       npm run restore -- --list\n'
    );
  });

  it('returns 1 and still closes the shop when the restore fails', async () => {
    const errors = [];
    let closed = false;
    const code = await main({
      argv: ['node', 'restore.js', 'missing-1'],
      out: {write: () => {}},
      err: {write: line => errors.push(line)},
      openShop: () => ({
        restoreBackup: {
          restoreBackup: () => Rx.Observable.throw(new Error('missing'))
        },
        close: () => {
          closed = true;
        }
      })
    });

    expect(code).to.equal(1);
    expect(closed).to.equal(true);
    expect(errors.join('')).to.match(/missing/);
  });
});

/**
 * @returns {Backup}
 */
function sample() {
  return new Backup({
    id: 'manual-1',
    createdAt: '2024-06-15T10:15:00.000Z',
    reason: BackupReason.MANUAL,
    appVersion: '1.30.1',
    schemaVersion: 1,
    schemaMigrations: ['money_integer_cents'],
    size: 40
  });
}
