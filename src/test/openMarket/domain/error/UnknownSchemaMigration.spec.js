import {expect} from 'chai';
import AppError from '../../../../openMarket/domain/error/AppError';
import ErrorCode from '../../../../openMarket/domain/error/ErrorCode';
import UnknownSchemaMigrationError from '../../../../openMarket/domain/error/UnknownSchemaMigrationError';

const MESSAGE = 'La base de datos es de una versión más reciente. Actualiza la aplicación.';

describe('unknown schema migration', () => {
  it('stops startup when the file was written by a newer application', () => {
    const error = new UnknownSchemaMigrationError({names: ['later_step', 'ahead_step']});

    expect(error).to.be.instanceOf(AppError);
    expect(error).to.be.instanceOf(UnknownSchemaMigrationError);
    expect(error.name).to.equal('UnknownSchemaMigrationError');
    expect(error.code).to.equal(ErrorCode.SCHEMA_MIGRATION_UNKNOWN);
    expect(error.message).to.equal(MESSAGE);
    expect(error.userMessage).to.equal(MESSAGE);
    expect(error.level).to.equal('error');
    expect(error.context).to.deep.equal({names: ['ahead_step', 'later_step']});
  });

  it('reports no names when none were supplied', () => {
    const error = new UnknownSchemaMigrationError();

    expect(error.code).to.equal(ErrorCode.SCHEMA_MIGRATION_UNKNOWN);
    expect(error.level).to.equal('error');
    expect(error.context).to.deep.equal({names: []});
    expect(error.userMessage).to.equal(MESSAGE);
  });
});
