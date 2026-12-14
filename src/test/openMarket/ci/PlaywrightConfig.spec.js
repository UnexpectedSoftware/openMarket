import {expect} from 'chai';
import {createRequire} from 'module';

const requireFromHere = createRequire(__filename);
const configPath = requireFromHere.resolve('../../../../playwright.config.js');

function loadConfig(ci) {
  const previous = process.env.CI;
  if (ci == null) {
    delete process.env.CI;
  } else {
    process.env.CI = ci;
  }
  delete require.cache[configPath];
  const config = requireFromHere(configPath);
  if (previous == null) {
    delete process.env.CI;
  } else {
    process.env.CI = previous;
  }
  return config;
}

describe('Playwright config', () => {
  const previous = process.env.CI;

  after(() => {
    if (previous == null) {
      delete process.env.CI;
    } else {
      process.env.CI = previous;
    }
    delete require.cache[configPath];
  });

  it('retries once on CI and not locally', () => {
    expect(loadConfig('true').retries).to.equal(1);
    expect(loadConfig(undefined).retries).to.equal(0);
  });

  it('keeps a trace and a screenshot when a test fails', () => {
    const config = loadConfig(undefined);
    expect(config.use.trace).to.equal('retain-on-failure');
    expect(config.use.screenshot).to.equal('only-on-failure');
    expect(config.expect.timeout).to.equal(10000);
  });

  it('stores visual baselines next to the spec and diffs in test-results', () => {
    const config = loadConfig(undefined);
    expect(config.outputDir).to.equal('test-results');
    expect(config.snapshotPathTemplate).to.equal(
      '{testDir}/{testFileName}-snapshots/{arg}-linux{ext}'
    );
  });

  it('writes the list, html, and json reports', () => {
    expect(loadConfig(undefined).reporter).to.deep.equal([
      ['list'],
      ['html', {open: 'never'}],
      ['json', {outputFile: 'test-results/results.json'}]
    ]);
  });
});
