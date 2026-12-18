import {expect} from 'chai';
import BackupReason, {assertBackupReason} from '../../../../openMarket/domain/backup/BackupReason';
import InvalidBackupReasonError from '../../../../openMarket/domain/backup/InvalidBackupReasonError';
import ErrorCode from '../../../../openMarket/domain/error/ErrorCode';

describe('BackupReason', () => {
  it('names the six reasons retention knows', () => {
    expect(BackupReason.MANUAL).to.equal('MANUAL');
    expect(BackupReason.STARTUP).to.equal('STARTUP');
    expect(BackupReason.DAILY).to.equal('DAILY');
    expect(BackupReason.BEFORE_MIGRATION).to.equal('BEFORE_MIGRATION');
    expect(BackupReason.BEFORE_IMPORT).to.equal('BEFORE_IMPORT');
    expect(BackupReason.BEFORE_RESTORE).to.equal('BEFORE_RESTORE');
    expect(Object.keys(BackupReason)).to.have.length(6);
    expect(Object.isFrozen(BackupReason)).to.equal(true);
  });

  it('accepts a known reason and rejects any other', () => {
    expect(() => assertBackupReason(BackupReason.MANUAL)).not.to.throw();
    ['manual', 'WEEKLY', '', undefined].forEach(reason => {
      expect(() => assertBackupReason(reason)).to.throw(InvalidBackupReasonError)
        .with.property('code', ErrorCode.BACKUP_REASON_INVALID);
    });
  });
});
