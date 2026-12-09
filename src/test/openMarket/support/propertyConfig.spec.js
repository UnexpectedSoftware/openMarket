import {expect} from 'chai';
import {numRunsFrom, seedFrom} from './propertyConfig';

describe('property config', () => {
  it('defaults to 100 runs and reads a positive FC_NUM_RUNS', () => {
    expect(numRunsFrom(undefined)).to.equal(100);
    expect(numRunsFrom('')).to.equal(100);
    expect(numRunsFrom('10000')).to.equal(10000);
    expect(() => numRunsFrom('0')).to.throw(/FC_NUM_RUNS/);
    expect(() => numRunsFrom('-5')).to.throw(/FC_NUM_RUNS/);
    expect(() => numRunsFrom('10.5')).to.throw(/FC_NUM_RUNS/);
    expect(() => numRunsFrom('many')).to.throw(/FC_NUM_RUNS/);
  });

  it('draws a seed when FC_SEED is empty and keeps a signed 32-bit seed', () => {
    expect(seedFrom(undefined)).to.equal(null);
    expect(seedFrom('')).to.equal(null);
    expect(seedFrom('0')).to.equal(0);
    expect(seedFrom('42')).to.equal(42);
    expect(seedFrom('-1')).to.equal(-1);
    expect(seedFrom('-2147483648')).to.equal(-2147483648);
    expect(seedFrom('2147483647')).to.equal(2147483647);
    expect(() => seedFrom('2147483648')).to.throw(/FC_SEED/);
    expect(() => seedFrom('-2147483649')).to.throw(/FC_SEED/);
    expect(() => seedFrom('seed')).to.throw(/FC_SEED/);
  });
});
