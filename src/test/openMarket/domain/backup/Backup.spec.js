import {expect} from 'chai';
import Backup from '../../../../openMarket/domain/backup/Backup';
import BackupReason from '../../../../openMarket/domain/backup/BackupReason';
import InvalidBackupError from '../../../../openMarket/domain/backup/InvalidBackupError';
import InvalidBackupReasonError from '../../../../openMarket/domain/backup/InvalidBackupReasonError';
import ErrorCode from '../../../../openMarket/domain/error/ErrorCode';

const NAMES = ['money_integer_cents', 'vat_rates_v1', 'invoice_issuer_v1', 'order_payment_v1'];

const VALID = {
  id: '20240615-121500-MANUAL',
  createdAt: '2024-06-15T10:15:00.000Z',
  reason: BackupReason.MANUAL,
  appVersion: '1.30.1',
  schemaVersion: 4,
  schemaMigrations: NAMES,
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
    expect(backup.schemaMigrations).to.deep.equal(NAMES);
    expect(backup.size).to.equal(20);
    expect(Object.isFrozen(backup)).to.equal(true);
  });

  it('returns a copy of the migration names', () => {
    const backup = new Backup(VALID);
    const names = backup.schemaMigrations;

    names.push('extra');

    expect(backup.schemaMigrations).to.deep.equal(NAMES);
  });

  it('accepts a zero schema version and a zero size', () => {
    const backup = new Backup({...VALID, schemaVersion: 0, schemaMigrations: [], size: 0});

    expect(backup.schemaVersion).to.equal(0);
    expect(backup.schemaMigrations).to.deep.equal([]);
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

  [
    ['missing', undefined],
    ['a string', 'money_integer_cents'],
    ['too short', ['only-one']],
    ['too long', NAMES.concat(['extra'])],
    ['a blank name', ['', 'b', 'c', 'd']],
    ['a number', [1, 'b', 'c', 'd']],
    ['a duplicate', ['same', 'same', 'c', 'd']]
  ].forEach(([label, schemaMigrations]) => {
    it(`rejects schema migrations that are ${label}`, () => {
      expect(() => new Backup({...VALID, schemaMigrations})).to.throw(InvalidBackupError)
        .with.property('code', ErrorCode.BACKUP_INVALID);
    });
  });
});
