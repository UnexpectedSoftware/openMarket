const fs = require('fs');

const VERSION = /^\d+\.\d+\.\d+$/;

/**
 * @param {unknown} value
 * @param {string} label
 * @returns {string}
 */
function asString(value, label) {
  if (typeof value !== 'string') {
    throw new Error(`${label} must be a string`);
  }
  return value.trim();
}

/**
 * Whether this push should build installers and publish a GitHub release.
 * True only for a master push whose package.json version changed and whose
 * tag v<version> is not already on the remote.
 * @param {{event: string, ref: string, beforeVersion: string, headVersion: string, tagExists: boolean}} input
 * @returns {{needed: boolean, reason: string}}
 */
function releaseNeeded(input) {
  const event = asString(input.event, 'event');
  const ref = asString(input.ref, 'ref');
  if (event !== 'push' || ref !== 'refs/heads/master') {
    return {needed: false, reason: 'Not a master push; release not needed'};
  }
  const head = asString(input.headVersion, 'headVersion');
  if (!VERSION.test(head)) {
    throw new Error(`Version must be major.minor.patch, got ${head || '(empty)'}`);
  }
  const before = asString(input.beforeVersion, 'beforeVersion');
  if (!before) {
    return {needed: false, reason: 'No previous package.json version; not publishing'};
  }
  if (before === head) {
    return {needed: false, reason: `Version ${head} is unchanged; not publishing`};
  }
  if (typeof input.tagExists !== 'boolean') {
    throw new Error('tagExists must be a boolean');
  }
  if (input.tagExists) {
    return {needed: false, reason: `Tag v${head} already exists; skipping publish`};
  }
  return {
    needed: true,
    reason: `Version changed from ${before} to ${head}; publishing v${head}`
  };
}

/**
 * git ls-remote --exit-code: 0 when the tag exists, 2 when it does not.
 * Any other status is a failed lookup, not proof that the tag is absent.
 * @param {number} status
 * @returns {'yes'|'no'}
 */
function tagFlag(status) {
  if (status === 0) {
    return 'yes';
  }
  if (status === 2) {
    return 'no';
  }
  throw new Error(`Could not look up the release tag (git ls-remote exit ${status})`);
}

/**
 * @param {string} json
 * @returns {string}
 */
function readVersion(json) {
  if (typeof json !== 'string') {
    throw new Error('package.json is not valid JSON');
  }
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('package.json is not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || typeof parsed.version !== 'string') {
    throw new Error('package.json has no version string');
  }
  return parsed.version.trim();
}

/**
 * @param {string[]} argv
 * @returns {number}
 */
function run(argv) {
  if (argv[0] === '--read-version') {
    try {
      process.stdout.write(readVersion(fs.readFileSync(0, 'utf8')));
      return 0;
    } catch (error) {
      console.error(error.message);
      return 1;
    }
  }
  if (argv[0] === '--tag-status') {
    if (argv.length !== 2) {
      console.error('usage: release-needed.js --tag-status <exit-code>');
      return 1;
    }
    try {
      process.stdout.write(tagFlag(Number(argv[1])));
      return 0;
    } catch (error) {
      console.error(error.message);
      return 1;
    }
  }
  if (argv.length !== 5) {
    console.error('usage: release-needed.js <event> <ref> <beforeVersion> <headVersion> <tagExists:yes|no>');
    return 1;
  }
  const tagArg = argv[4];
  if (tagArg !== 'yes' && tagArg !== 'no') {
    console.error('tagExists must be yes or no');
    return 1;
  }
  try {
    const result = releaseNeeded({
      event: argv[0],
      ref: argv[1],
      beforeVersion: argv[2],
      headVersion: argv[3],
      tagExists: tagArg === 'yes'
    });
    console.error(result.reason);
    process.stdout.write(`needed=${result.needed ? 'true' : 'false'}\n`);
    return 0;
  } catch (error) {
    console.error(error.message);
    return 1;
  }
}

if (require.main === module) {
  process.exit(run(process.argv.slice(2)));
}

module.exports = {releaseNeeded, tagFlag, readVersion, run};
