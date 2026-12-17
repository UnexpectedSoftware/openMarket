import {execFileSync} from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {expect} from 'chai';
import {DatabaseSync} from 'node:sqlite';
import SqliteConnection from '../openMarket/infrastructure/service/SqliteConnection';
import SqliteOrderRepository from '../openMarket/infrastructure/order/SqliteOrderRepository';
import SqlOrderMapper from '../openMarket/infrastructure/order/SqlOrderMapper';
import Order from '../openMarket/domain/order/Order';
import Money from '../openMarket/domain/money/Money';
import ErrorCode from '../openMarket/domain/error/ErrorCode';
import UnknownSchemaMigrationError from '../openMarket/domain/error/UnknownSchemaMigrationError';

const NAMES = [
  'base_schema',
  'invoice_line_amount_v1',
  'money_integer_cents',
  'vat_rates_v1',
  'invoice_issuer_v1',
  'invoice_corrective_snapshot_v1',
  'order_line_kind_v1',
  'order_payment_v1',
  'invoice_order_unique_v1'
];

const HISTORICAL = [
  'money_integer_cents',
  'vat_rates_v1',
  'invoice_issuer_v1',
  'order_line_kind_v1',
  'order_payment_v1'
];

describe('schema migrations', () => {
  let file;

  afterEach(() => {
    removeDatabase(file);
    file = undefined;
  });

  it('records every migration on a fresh database and does nothing the second time', () => {
    file = tempFile('om-migrate');
    const clock = new StepClock();
    const seen = [];
    const opened = new SqliteConnection({
      filename: file,
      clock,
      beforeMigrations(pending) {
        seen.push(pending.map(migration => migration.name));
      }
    });

    expect(seen).to.deep.equal([NAMES]);
    expect(migrationRows(opened.database)).to.deep.equal(NAMES.map((name, index) => ({
      name,
      applied_at: stamp(index + 1)
    })));
    expect(opened.database.prepare('PRAGMA journal_mode').get().journal_mode).to.equal('wal');
    expect(triggerNames(opened.database)).to.include('invoice_forbid_rewrite');

    saveOrder(opened, placedSale('sale-1'));
    opened.database.close();

    const again = new SqliteConnection({
      filename: file,
      clock,
      beforeMigrations(pending) {
        seen.push(pending.map(migration => migration.name));
      }
    });
    expect(seen).to.deep.equal([NAMES]);
    expect(migrationRows(again.database)).to.deep.equal(NAMES.map((name, index) => ({
      name,
      applied_at: stamp(index + 1)
    })));
    const found = readOrder(again, 'sale-1');
    expect(found.id).to.equal('sale-1');
    expect(found.total.cents).to.equal(150);
    expect(found.lines[0].name).to.equal('Ham');
    again.database.close();
  });

  it('refuses a migration name this version does not know and leaves the file unmigrated', () => {
    file = tempFile('om-unknown');
    const opened = new SqliteConnection({filename: file, clock: new StepClock()});
    // schema_migration is the runner's own bookkeeping. No use case writes it.
    opened.database.prepare('DELETE FROM schema_migration WHERE name = ?').run('order_payment_v1');
    opened.database.prepare(
      'INSERT INTO schema_migration (name, applied_at) VALUES (?, ?)'
    ).run('from_a_newer_app', '2026-01-01T00:00:00.000Z');
    opened.database.close();

    let thrown;
    try {
      new SqliteConnection({filename: file, clock: new StepClock()});
    } catch (error) {
      thrown = error;
    }

    expect(thrown).to.be.instanceOf(UnknownSchemaMigrationError);
    expect(thrown.code).to.equal(ErrorCode.SCHEMA_MIGRATION_UNKNOWN);
    expect(thrown.context).to.deep.equal({names: ['from_a_newer_app']});

    const database = new DatabaseSync(file);
    expect(database.prepare(
      'SELECT name FROM schema_migration WHERE name = ?'
    ).get('order_payment_v1')).to.equal(undefined);
    expect(database.prepare(
      'SELECT applied_at FROM schema_migration WHERE name = ?'
    ).get('from_a_newer_app').applied_at).to.equal('2026-01-01T00:00:00.000Z');
    expect(database.prepare(
      'SELECT COUNT(*) AS total FROM schema_migration WHERE name = ?'
    ).get('money_integer_cents').total).to.equal(1);
    database.close();
  });

  it('rolls back only the migration that fails', () => {
    file = tempFile('om-rollback');
    let thrown;
    try {
      new SqliteConnection({
        filename: file,
        clock: new StepClock(),
        migrations: [
          {
            name: 'kept_step',
            up(database) {
              database.exec('CREATE TABLE kept_step (id INTEGER)');
              database.prepare('INSERT INTO kept_step (id) VALUES (1)').run();
            }
          },
          {
            name: 'lost_step',
            up(database) {
              database.exec('CREATE TABLE lost_step (id INTEGER)');
              database.prepare('INSERT INTO lost_step (id) VALUES (1)').run();
              throw new Error('migration failed');
            }
          }
        ]
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown && thrown.message).to.equal('migration failed');
    const database = new DatabaseSync(file);
    expect(database.prepare('SELECT id FROM kept_step').get().id).to.equal(1);
    expect(database.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'lost_step'"
    ).get()).to.equal(undefined);
    expect(database.prepare('SELECT name FROM schema_migration').all().map(row => row.name))
      .to.deep.equal(['kept_step']);
    database.close();
  });

  it('does not change the schema when the backup hook fails', () => {
    file = tempFile('om-hook');
    expect(() => new SqliteConnection({
      filename: file,
      beforeMigrations() {
        throw new Error('backup failed');
      }
    })).to.throw(/backup failed/);

    const database = new DatabaseSync(file);
    expect(database.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'product'"
    ).get()).to.equal(undefined);
    expect(database.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migration'"
    ).get()).to.equal(undefined);
    database.close();
  });

  it('still adds a column that shipped after its migration name was recorded', () => {
    file = tempFile('om-column');
    const opened = new SqliteConnection({filename: file, clock: new StepClock()});
    opened.database.exec('ALTER TABLE "order" DROP COLUMN payment_parts');
    opened.database.close();

    const again = new SqliteConnection({filename: file, clock: new StepClock()});
    const names = again.database.prepare('PRAGMA table_info("order")').all().map(column => column.name);
    expect(names).to.include('payment_parts');
    expect(again.database.prepare(
      'SELECT COUNT(*) AS total FROM schema_migration WHERE name = ?'
    ).get('order_payment_v1').total).to.equal(1);
    again.database.close();
  });

  it('opens a database created by v1.30.0 without rewriting its shop rows', function () {
    this.timeout(60000);
    file = tempFile('om-v130');
    buildV130Shop(file);

    const before = new DatabaseSync(file);
    const orders = rowsOf(before, 'SELECT * FROM "order"');
    const lines = rowsOf(before, 'SELECT * FROM line');
    const historical = historicalRows(before);
    expect(orders).to.have.length(1);
    expect(orders[0].id).to.equal('sale-v130');
    expect(before.prepare('PRAGMA table_info(invoice)').all().map(column => column.name))
      .to.not.include('corrects_invoice_number');
    before.close();

    const opened = new SqliteConnection({filename: file});
    expect(rowsOf(opened.database, 'SELECT * FROM "order"')).to.deep.equal(orders);
    expect(rowsOf(opened.database, 'SELECT * FROM line')).to.deep.equal(lines);
    expect(historicalRows(opened.database)).to.deep.equal(historical);
    expect(opened.database.prepare('SELECT COUNT(*) AS total FROM invoice').get().total).to.equal(0);
    expect(opened.database.prepare('PRAGMA table_info(invoice)').all().map(column => column.name))
      .to.include('corrects_invoice_number');
    const afterUpgrade = migrationRows(opened.database);
    opened.database.close();

    const again = new SqliteConnection({filename: file});
    expect(migrationRows(again.database)).to.deep.equal(afterUpgrade);
    expect(rowsOf(again.database, 'SELECT * FROM "order"')).to.deep.equal(orders);
    expect(rowsOf(again.database, 'SELECT * FROM line')).to.deep.equal(lines);
    again.database.close();
  });
});

class StepClock {
  constructor() {
    this._step = 0;
  }

  now() {
    this._step += 1;
    return stamp(this._step);
  }
}

/**
 * @param {number} step
 * @returns {string}
 */
function stamp(step) {
  return `2026-04-01T00:00:${String(step).padStart(2, '0')}.000Z`;
}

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
 * @param {import('node:sqlite').DatabaseSync} database
 * @returns {Array<{name: string, applied_at: string}>}
 */
function migrationRows(database) {
  return rowsOf(database, 'SELECT name, applied_at FROM schema_migration ORDER BY applied_at, name');
}

/**
 * @param {import('node:sqlite').DatabaseSync} database
 * @returns {Array<{name: string, applied_at: string}>}
 */
function historicalRows(database) {
  return HISTORICAL.map(name => {
    const row = database.prepare(
      'SELECT name, applied_at FROM schema_migration WHERE name = ?'
    ).get(name);
    return {name: row.name, applied_at: row.applied_at};
  });
}

/**
 * @param {import('node:sqlite').DatabaseSync} database
 * @param {string} sql
 * @returns {Array<Record<string, any>>}
 */
function rowsOf(database, sql) {
  return database.prepare(sql).all().map(row => Object.assign({}, row));
}

/**
 * @param {import('node:sqlite').DatabaseSync} database
 * @returns {string[]}
 */
function triggerNames(database) {
  return database.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'trigger'"
  ).all().map(row => row.name);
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
 * @param {SqliteConnection} connection
 * @param {Order} order
 */
function saveOrder(connection, order) {
  let failure;
  repository(connection).save({order}).subscribe(
    () => {},
    error => {
      failure = error;
    }
  );
  if (failure) {
    throw failure;
  }
}

/**
 * @param {SqliteConnection} connection
 * @param {string} id
 * @returns {Order}
 */
function readOrder(connection, id) {
  let found;
  let failure;
  repository(connection).findById({id}).subscribe(
    order => {
      found = order;
    },
    error => {
      failure = error;
    }
  );
  if (failure) {
    throw failure;
  }
  return found;
}

/**
 * Builds the file with the v1.30.0 application: its connection creates the
 * schema, then its order repository saves one sale. The current use cases
 * cannot produce that older schema. CI checks out one commit, so the tag is
 * fetched when this clone does not have it.
 * @param {string} filename
 */
function buildV130Shop(filename) {
  const source = v130Source();
  const script = path.join(source, '_build_v130_shop.js');
  fs.writeFileSync(script, V130_SCRIPT);
  runV130Script(source, script, filename);
}

/**
 * @returns {string}
 */
function v130Source() {
  const repo = path.resolve(__dirname, '../..');
  const source = path.join(os.tmpdir(), 'openmarket-v1.30.0-src');
  const marker = path.join(source, 'src/openMarket/infrastructure/service/SqliteConnection.js');
  if (fs.existsSync(marker)) {
    return source;
  }
  ensureV130Tag(repo);
  git(repo, ['worktree', 'prune']);
  fs.rmSync(source, {recursive: true, force: true});
  git(repo, ['worktree', 'add', '--detach', source, 'v1.30.0']);
  return source;
}

/**
 * @param {string} repo
 */
function ensureV130Tag(repo) {
  if (tagExists(repo)) {
    return;
  }
  git(repo, ['fetch', '--depth', '1', 'origin', 'tag', 'v1.30.0']);
}

/**
 * @param {string} repo
 * @returns {boolean}
 */
function tagExists(repo) {
  try {
    git(repo, ['rev-parse', '--verify', '--quiet', 'v1.30.0^{commit}']);
    return true;
  } catch (error) {
    return false;
  }
}

/**
 * @param {string} repo
 * @param {string[]} args
 */
function git(repo, args) {
  execFileSync('git', args, {
    cwd: repo,
    stdio: 'pipe',
    env: Object.assign({}, process.env, {GIT_TERMINAL_PROMPT: '0'})
  });
}

/**
 * @param {string} source
 * @param {string} script
 * @param {string} filename
 */
function runV130Script(source, script, filename) {
  const repo = path.resolve(__dirname, '../..');
  try {
    execFileSync(process.execPath, [
      '-r', path.join(repo, 'node_modules/@babel/register'),
      script,
      filename
    ], {
      cwd: source,
      env: Object.assign({}, process.env, {
        NODE_PATH: path.join(repo, 'node_modules'),
        NODE_OPTIONS: '--no-experimental-detect-module',
        BABEL_DISABLE_CACHE: '1'
      }),
      stdio: 'pipe'
    });
  } catch (error) {
    const stderr = error.stderr ? error.stderr.toString() : '';
    const stdout = error.stdout ? error.stdout.toString() : '';
    throw new Error(`v1.30.0 shop failed\n${stdout}\n${stderr}`);
  }
}

const V130_SCRIPT = `
import SqliteConnection from './src/openMarket/infrastructure/service/SqliteConnection';
import SqliteOrderRepository from './src/openMarket/infrastructure/order/SqliteOrderRepository';
import SqlOrderMapper from './src/openMarket/infrastructure/order/SqlOrderMapper';
import Order from './src/openMarket/domain/order/Order';
import Money from './src/openMarket/domain/money/Money';

const filename = process.argv[2];
const connection = new SqliteConnection({filename});
const repository = new SqliteOrderRepository({
  connection,
  objectMapper: new SqlOrderMapper(),
  queryService: {}
});
const sale = Order.draft({id: 'sale-v130', date: '16/12/2026 10:00:00'})
  .addLine({barcode: '0001', name: 'Ham', price: Money.ofCents(150), quantity: 1})
  .place();

repository.save({order: sale}).subscribe(
  () => {
    connection.database.close();
  },
  error => {
    console.error(error && error.stack ? error.stack : error);
    try { connection.database.close(); } catch (closeError) { /* already closed */ }
    process.exit(1);
  }
);
`;
