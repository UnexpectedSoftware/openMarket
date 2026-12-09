import {expect} from 'chai';
import shopCalendar from '../../../../../e2e/shopCalendar';
import SettableClock from '../../../../openMarket/infrastructure/dev/SettableClock';
import SystemClock from '../../../../openMarket/infrastructure/service/SystemClock';
import {rangeFor} from '../../../../openMarket/user_interface/report/ranges';

const {shopCalendarDaysAgo, displayStamp} = shopCalendar;

const DAY_MS = 24 * 60 * 60 * 1000;

describe('shop calendar days for the reports seed', () => {
  const autumn = {
    instant: '2026-11-18T22:04:00.000Z',
    drifted: '2026-10-21',
    calendar: '2026-10-20',
    stamp: '20/10/2026 23:04:00'
  };
  const spring = {
    instant: '2027-03-28T22:30:00.000Z',
    drifted: '2027-02-27',
    calendar: '2027-02-28',
    stamp: '28/02/2027 00:30:00'
  };

  it('lands on the first day of the 30-day report when 24-hour steps do not', () => {
    const reader = new SystemClock();
    [autumn, spring].forEach(sample => {
      const seeded = shopCalendarDaysAgo({days: 29, clock: fixed(sample.instant)});
      const drifted = new Date(Date.parse(sample.instant) - 29 * DAY_MS).toISOString();
      expect(reader.localDate({instant: drifted})).to.equal(sample.drifted);
      expect(seeded.isoDate).to.equal(sample.calendar);
      expect(seeded.stamp).to.equal(sample.stamp);
      expect(seeded.isoDate).to.equal(rangeFor('days30', new Date(sample.instant)).from.slice(0, 10));
    });
  });

  it('keeps today and the 7-day preset on the shop calendar', () => {
    const clock = fixed(autumn.instant);
    const today = shopCalendarDaysAgo({days: 0, clock});
    const weekStart = shopCalendarDaysAgo({days: 6, clock});
    expect(today.isoDate).to.equal('2026-11-18');
    expect(today.stamp).to.equal('18/11/2026 23:04:00');
    expect(weekStart.isoDate).to.equal(rangeFor('week', new Date(autumn.instant)).from.slice(0, 10));
  });

  it('steps across 29 February', () => {
    const seeded = shopCalendarDaysAgo({days: 1, clock: fixed('2024-03-01T11:00:00.000Z')});
    expect(seeded.isoDate).to.equal('2024-02-29');
    expect(seeded.stamp).to.equal('29/02/2024 12:00:00');
  });

  it('prints an order date from the shop wall clock', () => {
    const zoned = new SystemClock().zoned({instant: autumn.instant});
    expect(displayStamp(zoned)).to.equal('18/11/2026 23:04:00');
  });

  it('rejects an offset that is not a whole number of days', () => {
    const clock = fixed(autumn.instant);
    expect(() => shopCalendarDaysAgo({days: 1.5, clock})).to.throw('whole number');
    expect(() => shopCalendarDaysAgo({days: -1, clock})).to.throw('whole number');
  });
});

/**
 * @param {string} instant
 * @returns {SettableClock}
 */
function fixed(instant) {
  return new SettableClock().moveTo(instant);
}
