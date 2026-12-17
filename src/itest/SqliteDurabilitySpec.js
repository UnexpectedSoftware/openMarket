import fs from 'fs';
import os from 'os';
import path from 'path';
import {expect} from 'chai';
import 'rxjs/add/operator/mergeMap';
import {DatabaseSync} from 'node:sqlite';
import SqliteConnection from '../openMarket/infrastructure/service/SqliteConnection';
import SqliteOrderRepository from '../openMarket/infrastructure/order/SqliteOrderRepository';
import SqlOrderMapper from '../openMarket/infrastructure/order/SqlOrderMapper';
import Order from '../openMarket/domain/order/Order';
import Money from '../openMarket/domain/money/Money';
import ErrorCode from '../openMarket/domain/error/ErrorCode';
import DatabaseDamagedError from '../openMarket/domain/error/DatabaseDamagedError';
import {resetForTest, start} from '../openMarket/infrastructure/logging/ErrorLog';

const DAMAGED_MESSAGE = 'La base de datos está dañada. Restaura una copia de seguridad.';

describe('SQLite durability', () => {
  let file;

  afterEach(() => {
    resetForTest();
    removeDatabase(file);
    file = undefined;
  });

  it('sets WAL, synchronous FULL, foreign keys and a busy timeout, and a sale survives reopen', done => {
    file = tempFile('om-durable');
    const opened = new SqliteConnection({filename: file});
    const database = opened.database;

    expect(database.prepare('PRAGMA journal_mode').get().journal_mode).to.equal('wal');
    expect(database.prepare('PRAGMA synchronous').get().synchronous).to.equal(2);
    expect(database.prepare('PRAGMA foreign_keys').get().foreign_keys).to.equal(1);
    expect(database.prepare('PRAGMA busy_timeout').get().timeout).to.equal(5000);
    expect(fs.existsSync(`${file}-wal`)).to.equal(true);
    expect(fs.existsSync(`${file}-shm`)).to.equal(true);

    const sale = placedSale('sale-1');
    repository(opened).save({order: sale})
      .subscribe(
        () => {
          database.close();
          const reopened = new SqliteConnection({filename: file});
          repository(reopened).findById({id: 'sale-1'}).subscribe(
            found => {
              expect(found.id).to.equal('sale-1');
              expect(found.total.cents).to.equal(sale.total.cents);
              expect(found.lines[0].name).to.equal('Ham');
              expect(found.lines[0].barcode).to.equal('0001');
              reopened.database.close();
            },
            error => {
              try { reopened.database.close(); } catch (closeError) { /* already closed */ }
              done(error);
            },
            () => done()
          );
        },
        error => {
          try { database.close(); } catch (closeError) { /* already closed */ }
          done(error);
        }
      );
  });

  it('stops with a typed error when the file header is corrupt and writes nothing', () => {
    file = tempFile('om-corrupt');
    const bytes = Buffer.from('not a sqlite database header garbage!!!!');
    fs.writeFileSync(file, bytes);

    let thrown;
    try {
      new SqliteConnection({filename: file});
    } catch (error) {
      thrown = error;
    }

    expect(thrown).to.be.instanceOf(DatabaseDamagedError);
    expect(thrown.code).to.equal(ErrorCode.DATABASE_DAMAGED);
    expect(thrown.message).to.equal(DAMAGED_MESSAGE);
    expect(thrown.userMessage).to.equal(DAMAGED_MESSAGE);
    expect(thrown.cause && thrown.cause.message).to.equal('file is not a database');
    expect(fs.readFileSync(file).equals(bytes)).to.equal(true);
    expect(fs.existsSync(`${file}-wal`)).to.equal(false);
    expect(fs.existsSync(`${file}-shm`)).to.equal(false);
  });

  it('leaves foreign keys off and logs only the table names when existing rows already violate a constraint', done => {
    file = tempFile('om-fk');
    plantForeignKeyViolations(file);
    const lines = [];
    start({write: line => lines.push(line)});

    const opened = new SqliteConnection({filename: file});
    const database = opened.database;
    expect(database.prepare('PRAGMA foreign_keys').get().foreign_keys).to.equal(0);
    expect(database.prepare('PRAGMA journal_mode').get().journal_mode).to.equal('wal');
    expect(database.prepare('SELECT parent_id FROM child WHERE id = 1').get().parent_id).to.equal(99);

    const warnings = lines.map(line => JSON.parse(line))
      .filter(entry => entry.code === ErrorCode.FOREIGN_KEYS_NOT_ENFORCED);
    expect(warnings).to.have.length(1);
    expect(warnings[0].level).to.equal('warn');
    expect(warnings[0].context).to.deep.equal({tables: ['child', 'grandchild']});
    expect(JSON.stringify(warnings[0].context)).to.not.match(/99|98|50/);

    const sale = placedSale('sale-fk');
    repository(opened).save({order: sale})
      .flatMap(() => repository(opened).findById({id: 'sale-fk'}))
      .subscribe(
        found => {
          expect(found.lines[0].name).to.equal('Ham');
          database.close();
        },
        error => {
          try { database.close(); } catch (closeError) { /* already closed */ }
          done(error);
        },
        () => done()
      );
  });
});

/**
 * @param {string} prefix
 * @returns {string}
 */
function tempFile(prefix) {
  return path.join(os.tmpdir(), `${prefix}-${Date.now()}-${process.pid}.sqlite`);
}

/**
 * @param {string} filename
 */
function removeDatabase(filename) {
  if (!filename) {
    return;
  }
  fs.rmSync(filename, {force: true});
  fs.rmSync(`${filename}-wal`, {force: true});
  fs.rmSync(`${filename}-shm`, {force: true});
}

/**
 * @param {SqliteConnection} connection
 * @returns {SqliteOrderRepository}
 */
function repository(connection) {
  return new SqliteOrderRepository({
    connection,
    objectMapper: new SqlOrderMapper(),
    queryService: {}
  });
}

/**
 * @param {string} id
 * @returns {Order}
 */
function placedSale(id) {
  return Order.draft({id, date: '16/12/2026 10:00:00'})
    .addLine({barcode: '0001', name: 'Ham', price: Money.ofCents(150), quantity: 1})
    .place();
}

/**
 * A file that already contains foreign-key violations. The shop schema has
 * none, so this fixture is the only way to exercise the startup check.
 * @param {string} filename
 */
function plantForeignKeyViolations(filename) {
  const database = new DatabaseSync(filename);
  database.exec('PRAGMA foreign_keys = OFF');
  database.exec(`
    CREATE TABLE child (
      id INTEGER PRIMARY KEY,
      parent_id INTEGER REFERENCES parent(id)
    );
    CREATE TABLE grandchild (
      id INTEGER PRIMARY KEY,
      child_id INTEGER REFERENCES child(id)
    );
    CREATE TABLE parent (id INTEGER PRIMARY KEY);
    INSERT INTO child (id, parent_id) VALUES (1, 99);
    INSERT INTO child (id, parent_id) VALUES (2, 98);
    INSERT INTO grandchild (id, child_id) VALUES (1, 50);
  `);
  database.close();
}
