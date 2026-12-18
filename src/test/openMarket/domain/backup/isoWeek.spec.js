import {expect} from 'chai';
import isoWeekStartMs from '../../../../openMarket/domain/backup/isoWeek';

describe('iso week', () => {
  const cases = [
    ['a Monday is the start of its week', '2024-06-17T00:00:00.000Z', '2024-06-17T00:00:00.000Z'],
    ['a Sunday belongs to the Monday six days earlier', '2024-06-16T12:00:00.000Z', '2024-06-10T00:00:00.000Z'],
    ['the last millisecond of Sunday stays in that week', '2024-06-16T23:59:59.999Z', '2024-06-10T00:00:00.000Z'],
    ['the first Monday of a year that begins on Friday is in December', '2021-01-01T00:00:00.000Z', '2020-12-28T00:00:00.000Z'],
    ['22 April 2024 is a Monday', '2024-04-22T00:00:00.000Z', '2024-04-22T00:00:00.000Z'],
    ['21 April 2024 is the Sunday before', '2024-04-21T12:00:00.000Z', '2024-04-15T00:00:00.000Z']
  ];

  cases.forEach(([name, instant, monday]) => {
    it(name, () => {
      expect(isoWeekStartMs(Date.parse(instant))).to.equal(Date.parse(monday));
    });
  });
});
