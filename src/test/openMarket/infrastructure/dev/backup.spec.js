import {expect} from 'chai';
import * as Rx from 'rxjs';
import 'rxjs/add/observable/of';
import 'rxjs/add/observable/throw';
import Backup from '../../../../openMarket/domain/backup/Backup';
import BackupReason from '../../../../openMarket/domain/backup/BackupReason';
import {main} from '../../../../openMarket/infrastructure/dev/backup';

describe('backup command', () => {
  it('asks for a manual backup and prints the id, size, and directory', async () => {
    const lines = [];
    let reason = '';
    let closed = false;
    const code = await main({
      out: {write: line => lines.push(line)},
      err: {write: () => {}},
      openShop: () => ({
        createBackup: {
          createBackup: command => {
            reason = command.reason;
            return Rx.Observable.of(sample());
          }
        },
        directory: '/tmp/shop/backups',
        close: () => {
          closed = true;
        }
      })
    });

    expect(code).to.equal(0);
    expect(reason).to.equal('MANUAL');
    expect(lines.join('')).to.equal('Backup manual-1 (40 bytes) in /tmp/shop/backups\n');
    expect(closed).to.equal(true);
    expect(BackupReason.MANUAL).to.equal('MANUAL');
  });

  it('returns 1 and still closes the shop when the backup fails', async () => {
    const errors = [];
    let closed = false;
    const code = await main({
      out: {write: () => {}},
      err: {write: line => errors.push(line)},
      openShop: () => ({
        createBackup: {
          createBackup: () => Rx.Observable.throw(new Error('disk full'))
        },
        close: () => {
          closed = true;
        }
      })
    });

    expect(code).to.equal(1);
    expect(closed).to.equal(true);
    expect(errors.join('')).to.match(/disk full/);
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
