import {expect} from 'chai';
import {execFileSync} from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import guard from '../../../../.github/scripts/real-data-guard';

const {
  evaluateRealDataGuard,
  parseNameStatus,
  parseDumpHeaders,
  createLineBuffer,
  scan,
  ONE_MB
} = guard;

const HEADER = '-- SYNTHETIC FIXTURE: generated, contains no real shop data';

function evaluate(diff) {
  return evaluateRealDataGuard(diff);
}

describe('real data guard', () => {
  it('publishes the synthetic fixture header', () => {
    expect(guard.SYNTHETIC_FIXTURE_HEADER).to.equal(HEADER);
  });

  it('accepts an empty diff', () => {
    expect(evaluate()).to.deep.equal([]);
    expect(evaluate({})).to.deep.equal([]);
  });

  it('accepts an allowlisted sql fixture whose first line is the synthetic header', () => {
    const violations = evaluate({
      addedFiles: [{
        path: 'src/itest/legacy/fixtures/products.sql',
        content: `${HEADER}\nINSERT INTO product (name) VALUES ('Sample');\n`
      }]
    });
    expect(violations).to.deep.equal([]);
  });

  it('accepts the header when the fixture uses CRLF', () => {
    const violations = evaluate({
      addedFiles: [{
        path: 'src/itest/legacy/fixtures/products.sql',
        content: `${HEADER}\r\nSELECT 1;\r\n`
      }]
    });
    expect(violations).to.deep.equal([]);
  });

  it('rejects an allowlisted sql fixture with any other first line', () => {
    const violations = evaluate({
      addedFiles: [{
        path: 'src/itest/legacy/fixtures/products.sql',
        content: `${HEADER} \nSELECT 1;\n`
      }]
    });
    expect(violations).to.deep.equal([
      'sql file missing synthetic fixture header: src/itest/legacy/fixtures/products.sql'
    ]);
  });

  it('rejects an empty allowlisted sql fixture', () => {
    const violations = evaluate({
      addedFiles: [{path: 'src/itest/legacy/fixtures/products.sql', content: ''}]
    });
    expect(violations).to.deep.equal([
      'sql file missing synthetic fixture header: src/itest/legacy/fixtures/products.sql'
    ]);
  });

  it('uses an explicit firstLine when the body is not in memory', () => {
    const violations = evaluate({
      addedFiles: [{
        path: 'src/itest/legacy/fixtures/products.sql',
        firstLine: HEADER,
        size: 40
      }]
    });
    expect(violations).to.deep.equal([]);
  });

  it('rejects a staged dumps/x.sql even when the synthetic header is present', () => {
    const violations = evaluate({
      addedFiles: [{path: 'dumps/x.sql', content: `${HEADER}\nSELECT 1;\n`}]
    });
    expect(violations).to.deep.equal([
      'forbidden shop data file: dumps/x.sql'
    ]);
  });

  it('rejects each ignored shop-data pattern outside the allowlist', () => {
    const paths = [
      'shop.sql',
      'nested/shop.sql.gz',
      'export.dump',
      'data.sqlite',
      'data.sqlite-wal',
      'data.sqlite-shm',
      'shop.db',
      'products.csv',
      'backups/nightly.txt',
      'var/backups/shop.sqlite',
      'src/itest/legacy/fixtures/nested/products.sql',
      'src/itest/legacy/fixtures/products.sql.gz',
      'src/itest/legacy/fixtures/products.csv'
    ];
    const violations = evaluate({
      addedFiles: paths.map(filePath => ({path: filePath, content: 'x\n', size: 2}))
    });
    expect(violations).to.deep.equal([
      'forbidden shop data file: shop.sql',
      'sql file missing synthetic fixture header: shop.sql',
      'forbidden shop data file: nested/shop.sql.gz',
      'forbidden shop data file: export.dump',
      'forbidden shop data file: data.sqlite',
      'forbidden shop data file: data.sqlite-wal',
      'forbidden shop data file: data.sqlite-shm',
      'forbidden shop data file: shop.db',
      'forbidden shop data file: products.csv',
      'forbidden shop data file: backups/nightly.txt',
      'forbidden shop data file: var/backups/shop.sqlite',
      'forbidden shop data file: src/itest/legacy/fixtures/nested/products.sql',
      'sql file missing synthetic fixture header: src/itest/legacy/fixtures/nested/products.sql',
      'forbidden shop data file: src/itest/legacy/fixtures/products.sql.gz',
      'forbidden shop data file: src/itest/legacy/fixtures/products.csv'
    ]);
  });

  it('does not treat a normal source file as shop data', () => {
    expect(evaluate({
      addedFiles: [{path: 'src/openMarket/domain/product/Product.js', content: 'export default class Product {}\n', size: 32}]
    })).to.deep.equal([]);
  });

  it('rejects an added line that starts with a MySQL dump header', () => {
    const violations = evaluate({
      addedLines: [
        {path: 'leak.txt', line: '-- MySQL dump 10.13  Distrib 8.0.36, for Linux (x86_64)'},
        {path: 'leak.txt', line: '-- Server version\t8.0.36'}
      ]
    });
    expect(violations).to.deep.equal([
      'dump header in leak.txt: -- MySQL dump 10.13  Distrib 8.0.36, for Linux (x86_64)',
      'dump header in leak.txt: -- Server version\t8.0.36'
    ]);
  });

  it('ignores dump wording that does not start the line', () => {
    expect(evaluate({
      addedLines: [{path: 'docs/notes.md', line: 'The old header began "-- MySQL dump" and "-- Server version".'}]
    })).to.deep.equal([]);
  });

  it('rejects a dump header inside an otherwise synthetic fixture', () => {
    const violations = evaluate({
      addedFiles: [{
        path: 'src/itest/legacy/fixtures/products.sql',
        content: `${HEADER}\n-- MySQL dump 10.13\n`
      }]
    });
    expect(violations).to.deep.equal([
      'dump header in src/itest/legacy/fixtures/products.sql: -- MySQL dump 10.13'
    ]);
  });

  it('allows a file of exactly 1 MB and rejects one byte more', () => {
    expect(evaluate({addedFiles: [{path: 'e2e/clip.bin', size: ONE_MB}]})).to.deep.equal([]);
    expect(evaluate({addedFiles: [{path: 'e2e/clip.bin', size: ONE_MB + 1}]})).to.deep.equal([
      `file over 1 MB: e2e/clip.bin (${ONE_MB + 1} bytes)`
    ]);
  });

  it('measures size from content when size is omitted', () => {
    const content = 'x'.repeat(ONE_MB + 1);
    expect(evaluate({addedFiles: [{path: 'e2e/clip.bin', content}]})).to.deep.equal([
      `file over 1 MB: e2e/clip.bin (${ONE_MB + 1} bytes)`
    ]);
  });

  it('allows files over 1 MB under snapshot directories and docs/design', () => {
    const size = ONE_MB + 5;
    expect(evaluate({
      addedFiles: [
        {path: 'e2e/sell-snapshots/home.png', size},
        {path: 'e2e/sell-snapshots/nested/home.png', size},
        {path: 'docs/design/home.png', size}
      ]
    })).to.deep.equal([]);
  });

  it('still rejects oversized files next to those directories', () => {
    const size = ONE_MB + 5;
    const paths = [
      'e2e/home.png',
      'e2e/sell-snapshots',
      'e2e/sell-snapshots-extra/home.png',
      'docs/design-notes/home.png',
      'docs/design'
    ];
    expect(evaluate({
      addedFiles: paths.map(filePath => ({path: filePath, size}))
    })).to.deep.equal(paths.map(filePath => `file over 1 MB: ${filePath} (${size} bytes)`));
  });

  it('still rejects a sql file inside a snapshot directory', () => {
    const violations = evaluate({
      addedFiles: [{path: 'e2e/sell-snapshots/shop.sql', content: 'SELECT 1;\n', size: ONE_MB + 1}]
    });
    expect(violations).to.deep.equal([
      'forbidden shop data file: e2e/sell-snapshots/shop.sql',
      'sql file missing synthetic fixture header: e2e/sell-snapshots/shop.sql'
    ]);
  });

  it('normalizes backslashes and a leading ./', () => {
    expect(evaluate({
      addedFiles: [{path: '.\\dumps\\x.sql', content: 'SELECT 1;\n'}]
    })).to.deep.equal([
      'forbidden shop data file: dumps/x.sql',
      'sql file missing synthetic fixture header: dumps/x.sql'
    ]);
  });

  it('reads added, copied and renamed paths from name-status', () => {
    const text = [
      'A', 'dumps/x.sql',
      'M', 'README.md',
      'D', 'old.txt',
      'R100', 'before.txt', 'backups/after.txt',
      'C075', 'src/a.png', 'shots/a.png',
      ''
    ].join('\0');
    expect(parseNameStatus(text)).to.deep.equal([
      'dumps/x.sql',
      'backups/after.txt',
      'shots/a.png'
    ]);
  });

  it('keeps dump headers from a unified diff and drops other lines', () => {
    const diff = [
      'diff --git a/leak.txt b/leak.txt',
      '--- /dev/null',
      '+++ b/leak.txt',
      '@@ -0,0 +1,3 @@',
      '+hello',
      '+-- MySQL dump 10.13',
      '-+-- Server version kept on a deleted line',
      '+-- Server version\t8.0.36',
      'diff --git a/gone.txt b/gone.txt',
      '--- a/gone.txt',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '--- MySQL dump should not count'
    ].join('\n');
    expect(parseDumpHeaders(diff)).to.deep.equal([
      {path: 'leak.txt', line: '-- MySQL dump 10.13'},
      {path: 'leak.txt', line: '-- Server version\t8.0.36'}
    ]);
  });

  it('reads a quoted diff path', () => {
    const diff = [
      'diff --git "a/my notes.txt" "b/my notes.txt"',
      '--- /dev/null',
      '+++ "b/my notes.txt"',
      '@@ -0,0 +1 @@',
      '+-- Server version 1'
    ].join('\n');
    expect(parseDumpHeaders(diff)).to.deep.equal([
      {path: 'my notes.txt', line: '-- Server version 1'}
    ]);
  });

  it('reassembles a diff that arrives in chunks', () => {
    const lines = [];
    const buffer = createLineBuffer(line => lines.push(line));
    const diff = '+++ b/leak.txt\n@@ -0,0 +1 @@\n+-- MySQL dump 10.13\n';
    buffer.push(diff.slice(0, 7));
    buffer.push(diff.slice(7, 20));
    buffer.push(diff.slice(20));
    buffer.end();
    expect(parseDumpHeaders(`${lines.join('\n')}\n`)).to.deep.equal([
      {path: 'leak.txt', line: '-- MySQL dump 10.13'}
    ]);
  });

  it('rejects a staged dumps/x.sql and a MySQL dump header in a git index', async () => {
    await withRepo(async (cwd, git) => {
      fs.mkdirSync(path.join(cwd, 'dumps'));
      fs.writeFileSync(path.join(cwd, 'dumps', 'x.sql'), 'SELECT 1;\n');
      fs.writeFileSync(path.join(cwd, 'leak.txt'), '-- MySQL dump 10.13\n');
      git(['add', '-f', 'dumps/x.sql', 'leak.txt']);
      const violations = await scan({base: 'HEAD', cwd});
      expect(violations).to.include('forbidden shop data file: dumps/x.sql');
      expect(violations).to.include('sql file missing synthetic fixture header: dumps/x.sql');
      expect(violations).to.include('dump header in leak.txt: -- MySQL dump 10.13');
    });
  });

  it('accepts a staged synthetic fixture in a git index', async () => {
    await withRepo(async (cwd, git) => {
      const fixture = path.join(cwd, 'src/itest/legacy/fixtures');
      fs.mkdirSync(fixture, {recursive: true});
      fs.writeFileSync(path.join(fixture, 'products.sql'), `${HEADER}\nSELECT 1;\n`);
      git(['add', 'src/itest/legacy/fixtures/products.sql']);
      expect(await scan({base: 'HEAD', cwd})).to.deep.equal([]);
    });
  });
});

async function withRepo(run) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'real-data-guard-'));
  const git = args => execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {...process.env, GIT_CONFIG_NOSYSTEM: '1'}
  });
  try {
    git(['-c', 'init.defaultBranch=master', 'init', '-q']);
    git(['config', 'user.email', 'guard@example.com']);
    git(['config', 'user.name', 'Guard']);
    git(['config', 'commit.gpgsign', 'false']);
    fs.writeFileSync(path.join(cwd, 'README.md'), 'base\n');
    git(['add', 'README.md']);
    git(['commit', '-q', '-m', 'base']);
    await run(cwd, git);
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
}
