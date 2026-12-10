import crypto from 'node:crypto';
import fc from 'fast-check';

/**
 * fast-check settings for every property run.
 *
 * Pull requests use 100 runs. A deep run sets FC_NUM_RUNS (the nightly job
 * uses 10000). FC_SEED replays a printed seed. The seed is logged once for
 * the process and again for every assert, so a mocha retry cannot hide the
 * seed that failed. The failure text includes the error, not only the seed.
 *
 * Property specs also call `this.retries(0)`. The root hook in
 * `src/test/propertyHooks.cjs` does the same for `*.property.spec.js`.
 */

const MARK = Symbol.for('openmarket.propertyConfig');
const DEFAULT_RUNS = 100;
/** fast-check stores the seed as a signed 32-bit integer. */
const SEED_MIN = -2147483648;
const SEED_MAX = 2147483647;

/**
 * @param {string | undefined} raw
 * @returns {number}
 */
export function numRunsFrom(raw) {
  if (raw == null || raw === '') {
    return DEFAULT_RUNS;
  }
  if (!/^[1-9][0-9]*$/.test(raw)) {
    throw new Error(`FC_NUM_RUNS must be a positive integer, received ${JSON.stringify(raw)}`);
  }
  const runs = Number(raw);
  if (!Number.isSafeInteger(runs)) {
    throw new Error(`FC_NUM_RUNS is outside the safe integer range, received ${raw}`);
  }
  return runs;
}

/**
 * @param {string | undefined} raw
 * @returns {number | null} null when the caller should draw a seed
 */
export function seedFrom(raw) {
  if (raw == null || raw === '') {
    return null;
  }
  if (!/^-?(0|[1-9][0-9]*)$/.test(raw)) {
    throw new Error(`FC_SEED must be an integer from ${SEED_MIN} to ${SEED_MAX}, received ${JSON.stringify(raw)}`);
  }
  const seed = Number(raw);
  if (!Number.isSafeInteger(seed) || seed < SEED_MIN || seed > SEED_MAX) {
    throw new Error(`FC_SEED must be an integer from ${SEED_MIN} to ${SEED_MAX}, received ${raw}`);
  }
  return seed;
}

/**
 * @param {import('fast-check').RunDetails<unknown>} runDetails
 */
function reportRun(runDetails) {
  const path = runDetails.counterexamplePath == null ? '' : ` path=${runDetails.counterexamplePath}`;
  const line = `fast-check seed=${runDetails.seed} numRuns=${runDetails.numRuns} failed=${runDetails.failed}${path}`;
  console.log(line);
  if (runDetails.failed) {
    const report = fc.defaultReportMessage(runDetails);
    throw new Error(report || line);
  }
}

function configure() {
  if (globalThis[MARK]) {
    return;
  }
  const numRuns = numRunsFrom(process.env.FC_NUM_RUNS);
  const seed = seedFrom(process.env.FC_SEED) ?? crypto.randomInt(SEED_MIN, SEED_MAX + 1);
  globalThis[MARK] = {numRuns, seed};
  fc.configureGlobal({numRuns, seed, includeErrorInReport: true, reporter: reportRun});
  console.log(`fast-check seed=${seed} numRuns=${numRuns}`);
}

configure();

/**
 * Mocha suite for properties. Retries stay at 0: a second attempt would
 * draw a new seed and can hide the counterexample.
 * @param {string} title
 * @param {() => void} fn
 */
export function describeProperty(title, fn) {
  describe(title, function () {
    this.retries(0);
    fn();
  });
}
