const fs = require('fs');

const FLAKY_LIMIT = 2;

/**
 * @param {object} node
 * @param {string} key
 * @returns {object[]}
 */
function listOf(node, key) {
  const value = node && node[key];
  return Array.isArray(value) ? value : [];
}

/**
 * @param {string[]} prefix
 * @param {string} title
 * @returns {string[]}
 */
function extendTitle(prefix, title) {
  return title ? prefix.concat(title) : prefix.slice();
}

/**
 * @param {object} node
 * @returns {string}
 */
function titleOf(node) {
  return node && node.title ? node.title : '';
}

/**
 * Tests that reached a pass only on a later attempt.
 * @param {object} report Playwright JSON report.
 * @returns {string[]}
 */
function flakyNames(report) {
  const names = [];
  listOf(report, 'suites').forEach(suite => collectSuite(suite, [], names));
  return names;
}

/**
 * @param {object} suite
 * @param {string[]} prefix
 * @param {string[]} names
 */
function collectSuite(suite, prefix, names) {
  const title = extendTitle(prefix, titleOf(suite));
  listOf(suite, 'specs').forEach(spec => collectSpec(spec, title, names));
  listOf(suite, 'suites').forEach(child => collectSuite(child, title, names));
}

/**
 * @param {object} spec
 * @param {string[]} title
 * @param {string[]} names
 */
function collectSpec(spec, title, names) {
  const label = extendTitle(title, titleOf(spec)).filter(Boolean).join(' › ');
  listOf(spec, 'tests').forEach(test => rememberFlaky(names, label, test));
}

/**
 * @param {string[]} names
 * @param {string} label
 * @param {object} test
 */
function rememberFlaky(names, label, test) {
  if (passedAfterRetry(test)) {
    names.push(label);
  }
}

/**
 * @param {object} result
 * @returns {string}
 */
function statusOf(result) {
  return result && result.status ? result.status : '';
}

/**
 * @param {string} status
 * @returns {boolean}
 */
function isFailure(status) {
  return status !== '' && status !== 'skipped' && status !== 'passed';
}

/**
 * @param {object[]} results
 * @param {number} index
 * @returns {boolean}
 */
function hadFailureBefore(results, index) {
  return results.slice(0, index).some(result => isFailure(statusOf(result)));
}

/**
 * @param {object} test
 * @returns {boolean}
 */
function markedFlaky(test) {
  return Boolean(test) && test.status === 'flaky';
}

/**
 * A pass that follows a failed or timed-out attempt. A skip does not count.
 * @param {object} test
 * @returns {boolean}
 */
function passedAfterRetry(test) {
  const results = listOf(test, 'results');
  const index = results.findIndex(result => statusOf(result) === 'passed');
  if (index > 0) {
    return hadFailureBefore(results, index);
  }
  return index < 0 && markedFlaky(test);
}

/**
 * @param {string[]} names
 * @param {number} limit
 * @returns {string} Empty when the budget holds.
 */
function flakyFailure(names, limit) {
  if (names.length <= limit) {
    return '';
  }
  const lines = [
    `Flaky budget exceeded: ${names.length} tests passed only after a retry (limit ${limit}).`
  ];
  names.forEach(name => lines.push(`- ${name}`));
  return lines.join('\n');
}

/**
 * @param {string} file
 */
function main(file) {
  if (!fs.existsSync(file)) {
    console.error(`Missing Playwright report: ${file}`);
    process.exit(1);
  }
  let report;
  try {
    report = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    console.error(`Could not read Playwright report: ${file}`);
    process.exit(1);
  }
  const names = flakyNames(report);
  const failure = flakyFailure(names, FLAKY_LIMIT);
  if (failure) {
    console.error(failure);
    process.exit(1);
  }
  console.log(`Flaky tests: ${names.length} (limit ${FLAKY_LIMIT}).`);
  names.forEach(name => console.log(`- ${name}`));
}

if (require.main === module) {
  main(process.argv[2] || 'test-results/results.json');
}

module.exports = {flakyNames, flakyFailure, FLAKY_LIMIT};
