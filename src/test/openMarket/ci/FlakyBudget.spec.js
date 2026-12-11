import {expect} from 'chai';
import {createRequire} from 'module';

const {flakyNames, flakyFailure, FLAKY_LIMIT} = createRequire(__filename)(
  '../../../../.github/scripts/flaky-budget.js'
);

function report(specs) {
  return {suites: [{title: 'e2e/sell.spec.js', specs}]};
}

function spec(title, test) {
  return {title, tests: [test]};
}

describe('Playwright flaky budget', () => {
  it('ignores a test that passed on the first attempt', () => {
    const names = flakyNames(report([
      spec('sells milk', {status: 'expected', results: [{status: 'passed'}]})
    ]));
    expect(names).to.deep.equal([]);
  });

  it('lists a test that passed only after a failed attempt', () => {
    const names = flakyNames(report([
      spec('sells milk', {
        status: 'flaky',
        results: [{status: 'failed'}, {status: 'passed'}]
      })
    ]));
    expect(names).to.deep.equal(['e2e/sell.spec.js › sells milk']);
  });

  it('lists a test that passed only after a timeout', () => {
    const names = flakyNames(report([
      spec('opens the till', {
        results: [{status: 'timedOut'}, {status: 'passed'}]
      })
    ]));
    expect(names).to.deep.equal(['e2e/sell.spec.js › opens the till']);
  });

  it('ignores a skip before a pass', () => {
    const names = flakyNames(report([
      spec('optional', {results: [{status: 'skipped'}, {status: 'passed'}]})
    ]));
    expect(names).to.deep.equal([]);
  });

  it('keeps a nested suite title in the name', () => {
    const names = flakyNames({
      suites: [{
        title: 'e2e/orders.spec.js',
        suites: [{
          title: 'editing',
          specs: [spec('changes quantity', {
            results: [{status: 'failed'}, {status: 'passed'}]
          })]
        }]
      }]
    });
    expect(names).to.deep.equal(['e2e/orders.spec.js › editing › changes quantity']);
  });

  it('counts a flaky status when the report has no attempt list', () => {
    const names = flakyNames(report([
      spec('sells milk', {status: 'flaky'})
    ]));
    expect(names).to.deep.equal(['e2e/sell.spec.js › sells milk']);
  });

  it('allows two retried passes and fails on the third', () => {
    const names = ['a', 'b'];
    expect(FLAKY_LIMIT).to.equal(2);
    expect(flakyFailure(names, FLAKY_LIMIT)).to.equal('');
    const over = flakyFailure(names.concat('c'), FLAKY_LIMIT);
    expect(over).to.contain('Flaky budget exceeded: 3 tests passed only after a retry (limit 2).');
    expect(over).to.contain('- a');
    expect(over).to.contain('- b');
    expect(over).to.contain('- c');
  });

  it('reads an empty report as no flakes', () => {
    expect(flakyNames(null)).to.deep.equal([]);
    expect(flakyNames({})).to.deep.equal([]);
  });
});
