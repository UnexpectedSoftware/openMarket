import fs from 'fs';
import os from 'os';
import path from 'path';
import {expect} from 'chai';
import SqliteConnection from '../../../../openMarket/infrastructure/service/SqliteConnection';
import knownSchemaMigrations from '../../../../openMarket/infrastructure/service/knownSchemaMigrations';

describe('known schema migrations', () => {
  it('names every migration a new shop database records', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'openmarket-schema-'));
    const connection = new SqliteConnection({filename: path.join(directory, 'openmarket.sqlite')});
    try {
      const recorded = connection.database.prepare('SELECT name FROM schema_migration').all()
        .map(row => String(row.name))
        .sort();
      expect(recorded).to.deep.equal(knownSchemaMigrations().slice().sort());
    } finally {
      connection.database.close();
      fs.rmSync(directory, {recursive: true, force: true});
    }
  });
});
