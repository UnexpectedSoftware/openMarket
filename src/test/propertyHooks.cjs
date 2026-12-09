/**
 * Property files opt out of the retries: 2 in .mocharc.cjs.
 * A retry runs the property again with a new seed and can pass after a real
 * counterexample. The suite calls this.retries(0) before its tests are defined.
 * This hook sets the same value on the test itself, for a file that does not.
 */
exports.mochaHooks = {
  beforeEach() {
    const test = this.currentTest;
    const file = test && test.file;
    if (!test || typeof file !== 'string') {
      return;
    }
    if (file.endsWith('.property.spec.js') || file.endsWith('PropertySpec.js')) {
      test.retries(0);
    }
  }
};
