import fc from 'fast-check';
import {describeProperty} from './propertyConfig';
import {clock} from './arbitraries';

/**
 * Time in a property is a Clock built from a generated instant.
 * `now()` does not move and does not read the system clock.
 */
describeProperty('FrozenClock properties', () => {
  it('reports the generated instant on every read', () => {
    fc.assert(fc.property(clock(), frozen => {
      const instant = frozen.now();
      const zoned = frozen.zonedNow();
      const date = frozen.localDate({instant});
      return frozen.now() === instant
        && zoned.instant === instant
        && zoned.date === date
        && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(instant)
        && /^\d{4}-\d{2}-\d{2}$/.test(date)
        && zoned.local.startsWith(date + 'T');
    }));
  });
});
