import {expect} from 'chai';
import {spawnSync} from 'child_process';
import fs from 'fs';
import path from 'path';
import {createRequire} from 'module';

const require = createRequire(__filename);
const {releaseNeeded, tagFlag, readVersion} = require('../../../../.github/scripts/release-needed.js');
const scriptPath = path.resolve(__dirname, '../../../../.github/scripts/release-needed.js');
const workflowPath = path.resolve(__dirname, '../../../../.github/workflows/ci.yml');

/**
 * @param {object} overrides
 * @returns {{event: string, ref: string, beforeVersion: string, headVersion: string, tagExists: boolean}}
 */
function masterPush(overrides) {
  return Object.assign({
    event: 'push',
    ref: 'refs/heads/master',
    beforeVersion: '1.30.1',
    headVersion: '1.30.1',
    tagExists: false
  }, overrides);
}

/**
 * @param {string[]} args
 * @param {string} input
 */
function runScript(args, input) {
  return spawnSync(process.execPath, [scriptPath].concat(args), {
    input: input || '',
    encoding: 'utf8'
  });
}

/**
 * @param {string} yaml
 * @param {string} name
 * @returns {string}
 */
function job(yaml, name) {
  const lines = yaml.split('\n');
  const start = lines.findIndex(line => line === `  ${name}:`);
  if (start < 0) {
    throw new Error(`missing job ${name}`);
  }
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^  [A-Za-z0-9-]+:$/.test(lines[index])) {
      end = index;
      break;
    }
  }
  return lines.slice(start, end).join('\n');
}

describe('Release needed', () => {
  it('publishes when a master push changes the version and the tag is new', () => {
    const result = releaseNeeded(masterPush({headVersion: '1.31.0'}));
    expect(result.needed).to.equal(true);
    expect(result.reason).to.equal('Version changed from 1.30.1 to 1.31.0; publishing v1.31.0');
  });

  it('does not publish when the version is unchanged', () => {
    const same = releaseNeeded(masterPush({tagExists: true}));
    expect(same.needed).to.equal(false);
    expect(same.reason).to.equal('Version 1.30.1 is unchanged; not publishing');
    const spaced = releaseNeeded(masterPush({headVersion: ' 1.30.1 '}));
    expect(spaced.needed).to.equal(false);
    expect(spaced.reason).to.contain('unchanged');
  });

  it('does not publish when the new tag already exists', () => {
    const result = releaseNeeded(masterPush({headVersion: '1.31.0', tagExists: true}));
    expect(result.needed).to.equal(false);
    expect(result.reason).to.equal('Tag v1.31.0 already exists; skipping publish');
  });

  it('does not publish without a previous version to compare', () => {
    const result = releaseNeeded(masterPush({beforeVersion: '   ', headVersion: '1.31.0'}));
    expect(result.needed).to.equal(false);
    expect(result.reason).to.equal('No previous package.json version; not publishing');
  });

  it('does not publish a pull request, a branch push, or a tag push', () => {
    const pull = releaseNeeded(masterPush({
      event: 'pull_request',
      ref: 'refs/pull/1/merge',
      headVersion: '1.31.0'
    }));
    const branch = releaseNeeded(masterPush({ref: 'refs/heads/feature', headVersion: '1.31.0'}));
    const tag = releaseNeeded(masterPush({ref: 'refs/tags/v1.31.0', headVersion: '1.31.0'}));
    expect(pull.needed).to.equal(false);
    expect(branch.needed).to.equal(false);
    expect(tag.needed).to.equal(false);
    expect(pull.reason).to.equal('Not a master push; release not needed');
  });

  it('rejects a version that is not major.minor.patch', () => {
    expect(() => releaseNeeded(masterPush({headVersion: '1.31'}))).to.throw('major.minor.patch');
    expect(() => releaseNeeded(masterPush({headVersion: ''}))).to.throw('major.minor.patch');
  });

  it('rejects a non-string version or tag flag', () => {
    expect(() => releaseNeeded(masterPush({headVersion: 131}))).to.throw('headVersion must be a string');
    expect(() => releaseNeeded(masterPush({event: 1}))).to.throw('event must be a string');
    expect(() => releaseNeeded(masterPush({headVersion: '1.31.0', tagExists: 'no'}))).to.throw('boolean');
    expect(() => readVersion(null)).to.throw('not valid JSON');
    expect(() => readVersion('[]')).to.throw('no version string');
  });

  it('maps git ls-remote exit codes to a tag flag', () => {
    expect(tagFlag(0)).to.equal('yes');
    expect(tagFlag(2)).to.equal('no');
    expect(() => tagFlag(1)).to.throw('git ls-remote exit 1');
    expect(() => tagFlag(Number.NaN)).to.throw('git ls-remote exit NaN');
  });

  it('reads a version string from package.json text', () => {
    expect(readVersion('{"version":" 1.2.3 "}\n')).to.equal('1.2.3');
    expect(() => readVersion('not-json')).to.throw('not valid JSON');
    expect(() => readVersion('{"name":"OpenMarket"}')).to.throw('no version string');
    expect(() => readVersion('null')).to.throw('no version string');
  });

  it('writes needed=true only for a new master version', () => {
    const publish = runScript(['push', 'refs/heads/master', '1.30.1', '1.31.0', 'no']);
    expect(publish.status).to.equal(0);
    expect(publish.stdout).to.equal('needed=true\n');
    expect(publish.stderr).to.contain('publishing v1.31.0');

    const stay = runScript(['push', 'refs/heads/master', '1.30.1', '1.30.1', 'no']);
    expect(stay.status).to.equal(0);
    expect(stay.stdout).to.equal('needed=false\n');

    const pull = runScript(['pull_request', 'refs/pull/1/merge', '', '', 'no']);
    expect(pull.status).to.equal(0);
    expect(pull.stdout).to.equal('needed=false\n');
  });

  it('fails closed when the tag lookup did not succeed', () => {
    const missing = runScript(['--tag-status']);
    expect(missing.status).to.equal(1);
    const failed = runScript(['--tag-status', '128']);
    expect(failed.status).to.equal(1);
    expect(failed.stdout).to.equal('');
    const absent = runScript(['--tag-status', '2']);
    expect(absent.status).to.equal(0);
    expect(absent.stdout).to.equal('no');
    const present = runScript(['--tag-status', '0']);
    expect(present.stdout).to.equal('yes');
  });

  it('reads a version on stdin and rejects a broken package.json', () => {
    const ok = runScript(['--read-version'], '{"version":"1.30.1"}\n');
    expect(ok.status).to.equal(0);
    expect(ok.stdout).to.equal('1.30.1');
    const bad = runScript(['--read-version'], '{');
    expect(bad.status).to.equal(1);
    expect(bad.stdout).to.equal('');
  });
});

describe('CI release gate', () => {
  const yaml = fs.readFileSync(workflowPath, 'utf8');
  const releaseOnMaster = "(github.ref == 'refs/heads/master' && needs.release-needed.result == 'success' && needs.release-needed.outputs.needed == 'true')";

  it('does not upload over an existing release', () => {
    expect(yaml).to.not.contain('--clobber');
    expect(yaml).to.not.contain('gh release upload');
    expect(yaml).to.contain('Tag ${TAG} already exists; skipping publish');
    expect(yaml).to.contain('gh release create');
  });

  it('runs the three-OS package jobs on master only when a release is needed', () => {
    expect(yaml.split(releaseOnMaster).length - 1).to.equal(3);
    expect(yaml).to.not.match(/github\.ref == 'refs\/heads\/master' \|\|/);
    const linux = job(yaml, 'package-linux');
    const matrix = job(yaml, 'package');
    const publish = job(yaml, 'publish');
    expect(linux).to.contain('needs: [changes, test-and-build, release-needed]');
    expect(linux).to.contain("github.event_name == 'pull_request'");
    expect(linux).to.contain('smoke-launch.js');
    expect(linux).to.contain(releaseOnMaster);
    expect(matrix).to.contain('needs: [changes, test-and-build, release-needed]');
    expect(matrix).to.contain("github.event_name != 'pull_request'");
    expect(matrix).to.contain('smoke-launch.js');
    expect(matrix).to.contain(releaseOnMaster);
    expect(publish).to.contain('needs: [release-needed, package-linux, package]');
    expect(publish).to.contain(releaseOnMaster);
    expect(publish).to.contain("needs.package-linux.result == 'success'");
    expect(publish).to.contain("needs.package.result == 'success'");
    expect(yaml.split('--tag-status').length - 1).to.equal(2);
  });

  it('keeps ci-ok as the single required check over the same jobs', () => {
    const ok = job(yaml, 'ci-ok');
    const needs = ok.split('\n').find(line => line.startsWith('    needs:'));
    expect(needs).to.equal('    needs: [changes, test-and-build, quality, version-decision, package-linux]');
  });
});
