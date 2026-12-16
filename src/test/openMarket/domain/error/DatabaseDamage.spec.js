import {expect} from 'chai';
import AppError from '../../../../openMarket/domain/error/AppError';
import ErrorCode from '../../../../openMarket/domain/error/ErrorCode';
import DatabaseDamagedError from '../../../../openMarket/domain/error/DatabaseDamagedError';
import ForeignKeysNotEnforcedError from '../../../../openMarket/domain/error/ForeignKeysNotEnforcedError';

const DAMAGED_MESSAGE = 'La base de datos está dañada. Restaura una copia de seguridad.';

describe('database damage errors', () => {
  it('tells the cashier the database is damaged and to restore a backup', () => {
    const cause = new Error('file is not a database');
    const error = new DatabaseDamagedError({cause, detail: 'database disk image is malformed'});

    expect(error).to.be.instanceOf(AppError);
    expect(error.name).to.equal('DatabaseDamagedError');
    expect(error.code).to.equal(ErrorCode.DATABASE_DAMAGED);
    expect(error.message).to.equal(DAMAGED_MESSAGE);
    expect(error.userMessage).to.equal(DAMAGED_MESSAGE);
    expect(error.level).to.equal('error');
    expect(error.context).to.deep.equal({detail: 'database disk image is malformed'});
    expect(error.cause).to.equal(cause);
  });

  it('omits a missing quick_check detail', () => {
    const error = new DatabaseDamagedError();

    expect(error.context).to.deep.equal({});
    expect(error.cause).to.equal(undefined);
    expect(error.userMessage).to.equal(DAMAGED_MESSAGE);
  });

  it('warns with the table names and no row data', () => {
    const error = new ForeignKeysNotEnforcedError({tables: ['child', 'line']});

    expect(error).to.be.instanceOf(AppError);
    expect(error.name).to.equal('ForeignKeysNotEnforcedError');
    expect(error.code).to.equal(ErrorCode.FOREIGN_KEYS_NOT_ENFORCED);
    expect(error.level).to.equal('warn');
    expect(error.context).to.deep.equal({tables: ['child', 'line']});
    expect(JSON.stringify(error.context)).to.not.include('rowid');
  });

  it('warns with an empty table list when none were supplied', () => {
    const error = new ForeignKeysNotEnforcedError();

    expect(error.level).to.equal('warn');
    expect(error.context).to.deep.equal({tables: []});
    expect(error.message).to.equal('Foreign keys stay off because existing rows violate a constraint');
  });
});
