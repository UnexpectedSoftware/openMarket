import {expect} from 'chai';
import ShopBackupStore from '../../../../openMarket/domain/backup/ShopBackupStore';
import InvalidBackupReasonError from '../../../../openMarket/domain/backup/InvalidBackupReasonError';
import InvalidBackupError from '../../../../openMarket/domain/backup/InvalidBackupError';
import BackupNotFoundError from '../../../../openMarket/domain/backup/BackupNotFoundError';
import BackupVerificationFailedError from '../../../../openMarket/domain/backup/BackupVerificationFailedError';
import BackupFailedError from '../../../../openMarket/domain/backup/BackupFailedError';
import ErrorCode from '../../../../openMarket/domain/error/ErrorCode';

describe('ShopBackupStore port', () => {
  const store = new ShopBackupStore();
  ['create', 'list', 'remove', 'verify'].forEach(method => {
    it(`requires ${method}()`, () => {
      const call = method === 'list' ? () => store.list() : () => store[method]({});
      expect(call).to.throw(`ShopBackupStore#${method} must be implemented`);
    });
  });
});

describe('backup errors', () => {
  it('describes an unknown reason without storing a non-string', () => {
    const error = new InvalidBackupReasonError({reason: 1});

    expect(error.code).to.equal(ErrorCode.BACKUP_REASON_INVALID);
    expect(error.message).to.equal('Backup reason 1 is not valid');
    expect(error.userMessage).to.equal('invalid backup reason');
    expect(error.level).to.equal('warn');
    expect(error.context).to.deep.equal({});
  });

  it('names the field that made a backup invalid', () => {
    const error = new InvalidBackupError({field: 'size'});

    expect(error.code).to.equal(ErrorCode.BACKUP_INVALID);
    expect(error.message).to.equal('Backup size is not valid');
    expect(error.userMessage).to.equal('invalid backup');
    expect(error.level).to.equal('warn');
    expect(error.context).to.deep.equal({field: 'size'});
  });

  it('names a missing backup', () => {
    const error = new BackupNotFoundError({id: 'gone'});

    expect(error.code).to.equal(ErrorCode.BACKUP_NOT_FOUND);
    expect(error.message).to.equal('Backup gone was not found');
    expect(error.userMessage).to.equal('backup not found');
    expect(error.level).to.equal('warn');
    expect(error.context).to.deep.equal({id: 'gone'});
  });

  it('keeps a short integrity detail and clips a long one', () => {
    const short = new BackupVerificationFailedError({id: 'copy', detail: 'row missing'});
    const blank = new BackupVerificationFailedError({id: 'copy', detail: ''});
    const long = new BackupVerificationFailedError({id: 'copy', detail: 'x'.repeat(250)});

    expect(short.code).to.equal(ErrorCode.BACKUP_VERIFICATION_FAILED);
    expect(short.message).to.equal('Backup copy failed the integrity check');
    expect(short.userMessage).to.equal('The backup failed the integrity check');
    expect(short.level).to.equal('error');
    expect(short.context).to.deep.equal({id: 'copy', detail: 'row missing'});
    expect(blank.context).to.deep.equal({id: 'copy'});
    expect(long.context.detail).to.have.length(200);
    expect(long.context.detail).to.equal('x'.repeat(200));
  });

  it('describes a copy that could not be written', () => {
    const cause = new Error('disk full');
    const error = new BackupFailedError({id: 'copy', operation: 'create', cause});

    expect(error.code).to.equal(ErrorCode.BACKUP_FAILED);
    expect(error.message).to.equal('The backup could not be written');
    expect(error.userMessage).to.equal('The backup could not be written');
    expect(error.level).to.equal('error');
    expect(error.context).to.deep.equal({id: 'copy', operation: 'create'});
    expect(error.cause).to.equal(cause);
  });
});
