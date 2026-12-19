import {expect} from 'chai';
import PendingRestore from '../../../../openMarket/domain/backup/PendingRestore';
import InvalidBackupError from '../../../../openMarket/domain/backup/InvalidBackupError';
import ErrorCode from '../../../../openMarket/domain/error/ErrorCode';

const VALID = {
  backupId: '20240615-121500-MANUAL',
  safetyBackupId: '20240615-121500-BEFORE_RESTORE',
  stagedAt: '2024-06-15T10:15:00.000Z'
};

describe('PendingRestore', () => {
  it('keeps the backup that will be applied and the safety copy', () => {
    const pending = new PendingRestore(VALID);

    expect(pending.backupId).to.equal(VALID.backupId);
    expect(pending.safetyBackupId).to.equal(VALID.safetyBackupId);
    expect(pending.stagedAt).to.equal(VALID.stagedAt);
    expect(Object.isFrozen(pending)).to.equal(true);
  });

  it('rejects a safety copy that is the same folder as the backup', () => {
    expect(() => new PendingRestore({...VALID, safetyBackupId: VALID.backupId})).to.throw(InvalidBackupError)
      .with.property('code', ErrorCode.BACKUP_INVALID);
  });

  it('rejects a staged time that is not a UTC instant', () => {
    expect(() => new PendingRestore({...VALID, stagedAt: '2024-06-15'})).to.throw(InvalidBackupError)
      .with.property('code', ErrorCode.BACKUP_INVALID);
  });

  it('rejects an id that leaves the backups folder', () => {
    expect(() => new PendingRestore({...VALID, backupId: '../openmarket.sqlite'})).to.throw(InvalidBackupError)
      .with.property('code', ErrorCode.BACKUP_INVALID);
  });
});
