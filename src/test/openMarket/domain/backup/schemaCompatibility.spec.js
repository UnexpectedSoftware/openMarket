import {expect} from 'chai';
import {
  combinedSchemaMigrations,
  unknownSchemaMigrations
} from '../../../../openMarket/domain/backup/schemaCompatibility';
import InvalidBackupError from '../../../../openMarket/domain/backup/InvalidBackupError';
import ErrorCode from '../../../../openMarket/domain/error/ErrorCode';

describe('schema compatibility', () => {
  it('keeps manifest order and appends names that are only in the file', () => {
    const names = combinedSchemaMigrations(
      ['vat_rates_v1', 'money_integer_cents'],
      ['money_integer_cents', 'future_v1']
    );

    expect(names).to.deep.equal(['vat_rates_v1', 'money_integer_cents', 'future_v1']);
  });

  it('returns an empty list when both sides are empty', () => {
    expect(combinedSchemaMigrations([], [])).to.deep.equal([]);
  });

  it('rejects a side that is not a list', () => {
    expect(() => combinedSchemaMigrations('vat_rates_v1', [])).to.throw(InvalidBackupError)
      .with.property('code', ErrorCode.BACKUP_INVALID);
    expect(() => combinedSchemaMigrations([], 'vat_rates_v1')).to.throw(InvalidBackupError)
      .with.property('code', ErrorCode.BACKUP_INVALID);
  });

  it('returns only the names this version does not know, in the same order', () => {
    const unknown = unknownSchemaMigrations(
      ['money_integer_cents', 'future_v1', 'later_v2'],
      ['money_integer_cents', 'vat_rates_v1']
    );

    expect(unknown).to.deep.equal(['future_v1', 'later_v2']);
  });

  it('accepts an older backup that uses a subset of the known names', () => {
    expect(unknownSchemaMigrations(['money_integer_cents'], ['money_integer_cents', 'vat_rates_v1']))
      .to.deep.equal([]);
  });

  it('treats every name as unknown when this version knows none', () => {
    expect(unknownSchemaMigrations(['money_integer_cents'], [])).to.deep.equal(['money_integer_cents']);
  });

  it('returns nothing when the backup names nothing', () => {
    expect(unknownSchemaMigrations([], ['money_integer_cents'])).to.deep.equal([]);
  });

  it('rejects a value that is not a list', () => {
    expect(() => unknownSchemaMigrations('money_integer_cents', [])).to.throw(InvalidBackupError)
      .with.property('code', ErrorCode.BACKUP_INVALID);
    expect(() => unknownSchemaMigrations([], null)).to.throw(InvalidBackupError)
      .with.property('code', ErrorCode.BACKUP_INVALID);
  });
});
