import fs from 'fs';
import os from 'os';
import path from 'path';
import {expect} from 'chai';
import appVersion from '../../../../openMarket/infrastructure/backup/appVersion';

describe('appVersion', () => {
  const previous = process.env.OPENMARKET_VERSION;

  afterEach(() => {
    if (previous === undefined) {
      delete process.env.OPENMARKET_VERSION;
    } else {
      process.env.OPENMARKET_VERSION = previous;
    }
  });

  it('prefers the packaged version', () => {
    process.env.OPENMARKET_VERSION = '9.9.9';
    expect(appVersion()).to.equal('9.9.9');
  });

  it('reads package.json when the packaged version is unset', () => {
    delete process.env.OPENMARKET_VERSION;
    expect(appVersion()).to.equal('1.30.1');
  });

  it('uses 0.0.0 when package.json is missing or has no version text', () => {
    delete process.env.OPENMARKET_VERSION;
    const cwd = process.cwd();
    const missing = fs.mkdtempSync(path.join(os.tmpdir(), 'openmarket-version-'));
    const blank = fs.mkdtempSync(path.join(os.tmpdir(), 'openmarket-version-'));
    fs.writeFileSync(path.join(blank, 'package.json'), '{"version":"  "}');
    try {
      process.chdir(missing);
      expect(appVersion()).to.equal('0.0.0');
      process.chdir(blank);
      expect(appVersion()).to.equal('0.0.0');
    } finally {
      process.chdir(cwd);
    }
  });
});
