import {expect} from 'chai';
import Backup from '../../../../openMarket/domain/backup/Backup';
import BackupReason from '../../../../openMarket/domain/backup/BackupReason';
import InvalidBackupError from '../../../../openMarket/domain/backup/InvalidBackupError';
import InvalidBackupReasonError from '../../../../openMarket/domain/backup/InvalidBackupReasonError';
import ErrorCode from '../../../../openMarket/domain/error/ErrorCode';

const VALID = {
  id: '20240615-121500-MANUAL',
  createdAt: '2024-06-15T10:15:00.000Z',
  reason: BackupReason.MANUAL,
  appVersion: '1.30.1',
  schemaVersion: 4,
  size: 20
};

describe('Backup', () => {
  it('keeps the fields it was given', () => {
    const backup = new Backup(VALID);

    expect(backup.id).to.equal(VALID.id);
    expect(backup.createdAt).to.equal(VALID.createdAt);
    expect(backup.reason).to.equal('MANUAL');
    expect(backup.appVersion).to.equal('1.30.1');
    expect(backup.schemaVersion).to.equal(4);
    expect(backup.size).to.equal(20);
    expect(Object.isFrozen(backup)).to.equal(true);
  });

  it('accepts a zero schema version and a zero size', () => {
    const backup = new Backup({...VALID, schemaVersion: 0, size: 0});

    expect(backup.schemaVersion).to.equal(0);
    expect(backup.size).to.equal(0);
  });

  const rejected = [
    ['id', ''],
    ['id', '../secret'],
    ['id', 'nested/name'],
    ['id', 'has.dot'],
    ['createdAt', '2024-06-15T10:15:00Z'],
    ['createdAt', '2024-06-15T10:15:00.000+02:00'],
    ['createdAt', '2024-13-40T00:00:00.000Z'],
    ['createdAt', 'not-a-date'],
    ['appVersion', ''],
    ['appVersion', '   '],
    ['schemaVersion', -1],
    ['schemaVersion', 1.5],
    ['size', -1],
    ['size', 1.5]
  ];

  rejected.forEach(([field, value]) => {
    it(`rejects ${field} ${JSON.stringify(value)}`, () => {
      expect(() => new Backup({...VALID, [field]: value})).to.throw(InvalidBackupError)
        .with.property('code', ErrorCode.BACKUP_INVALID);
    });
  });

  it('rejects an unknown reason before the other fields', () => {
    expect(() => new Backup({...VALID, reason: 'WEEKLY'})).to.throw(InvalidBackupReasonError);
  });
});
