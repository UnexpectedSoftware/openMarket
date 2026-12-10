import fc from 'fast-check';
import {bucketSales, eachDay, previousRange} from '../../../../../openMarket/application/service/report/reportPeriod';
import {customRange, rangeFor} from '../../../../../openMarket/user_interface/report/ranges';
import {describeProperty} from '../../../support/propertyConfig';
import {clock, reportPeriodKind, shiftShopDate, shopDateSpan} from '../../../support/arbitraries';
import FrozenClock from '../../../support/FrozenClock';

/**
 * Report windows are calendar days on the shop clock.
 * `today` is one day, `week` is today and the six days before, and `days30`
 * is today and the twenty-nine days before. The comparison window has that
 * same count, ends before the current window, and the next calendar day
 * starts it. A clock change inside the span does not add or drop a day.
 * `bucketSales` shows the sum of the days inside the columns it keeps.
 * A column before the first sale or after the last sale is dropped.
 * Empty days inside a kept column stay, and a day outside the window is ignored.
 * The instant comes from a frozen Clock, not from the system clock.
 */

/** @type {Record<'today'|'week'|'days30', number>} */
const PRESET_DAYS = {today: 1, week: 7, days30: 30};

const SHARE_MAX = 1_000_000;

/** Instants on or just after a Europe/Madrid clock change, plus a leap day. */
const EDGE_CLOCKS = [
  new FrozenClock('2027-03-28T00:30:00.000Z'),
  new FrozenClock('2027-03-28T12:00:00.000Z'),
  new FrozenClock('2027-04-10T22:30:00.000Z'),
  new FrozenClock('2026-10-25T00:30:00.000Z'),
  new FrozenClock('2026-10-25T12:00:00.000Z'),
  new FrozenClock('2026-11-05T12:00:00.000Z'),
  new FrozenClock('2026-11-18T22:04:00.000Z'),
  new FrozenClock('2024-02-29T11:00:00.000Z'),
  new FrozenClock('2024-03-01T11:00:00.000Z')
];

describeProperty('report period properties', () => {
  // A preset spans that many shop calendar days, and it starts at or before it ends.
  it('gives a preset exactly that many calendar days at any instant', () => {
    fc.assert(fc.property(clock(), reportPeriodKind(), (frozen, kind) => {
      const range = rangeFor(kind, instantOf(frozen));
      return ordered(range) && eachDay(range).length === PRESET_DAYS[kind];
    }), {examples: presetExamples()});
  });

  // The previous preset window has the same length, does not overlap, and the days touch.
  it('keeps the previous preset window the same length and contiguous', () => {
    fc.assert(fc.property(clock(), reportPeriodKind(), (frozen, kind) => {
      return sameLengthAndAbutting(rangeFor(kind, instantOf(frozen)));
    }), {examples: presetExamples()});
  });

  // The same length and contiguity for any custom range, including a clock change inside it.
  it('keeps a custom window the same length and contiguous', () => {
    fc.assert(fc.property(shopDateSpan(), span => {
      const range = customRange(span.from, span.to);
      return ordered(range)
        && eachDay(range).length === span.days
        && sameLengthAndAbutting(range);
    }), {examples: spanExamples()});
  });

  // Each bucket's cents are the sum of the days it covers. The chart total is the sum of those days.
  it('sums each bucket from the sales it covers', () => {
    fc.assert(fc.property(salesWindow(), sample => {
      const range = customRange(sample.span.from, sample.span.to);
      const view = bucketSales({
        from: range.from,
        to: range.to,
        currentDays: sample.current,
        previousDays: sample.previous
      });
      return bucketsMatchParts(range, sample.current, sample.previous, view);
    }), {examples: salesExamples()});
  });
});

/**
 * @param {FrozenClock} frozen
 * @returns {Date}
 */
function instantOf(frozen) {
  return new Date(frozen.now());
}

/**
 * @returns {Array<[FrozenClock, 'today'|'week'|'days30']>}
 */
function presetExamples() {
  const examples = [];
  EDGE_CLOCKS.forEach(frozen => {
    examples.push([frozen, 'today']);
    examples.push([frozen, 'week']);
    examples.push([frozen, 'days30']);
  });
  return examples;
}

/**
 * @returns {Array<[{clock: FrozenClock, from: string, to: string, days: number}]>}
 */
function spanExamples() {
  return [
    [spanOf('2027-03-22T12:00:00.000Z', 6)],
    [spanOf('2026-10-19T12:00:00.000Z', 6)],
    [spanOf('2026-10-01T12:00:00.000Z', 29)],
    [spanOf('2027-03-01T12:00:00.000Z', 30)],
    [spanOf('2026-01-01T12:00:00.000Z', 180)],
    [spanOf('2024-02-28T12:00:00.000Z', 2)]
  ];
}

/**
 * @param {string} instant
 * @param {number} offset Calendar days after the clock's shop date. The count includes both ends.
 * @returns {{clock: FrozenClock, from: string, to: string, days: number}}
 */
function spanOf(instant, offset) {
  const frozen = new FrozenClock(instant);
  const from = frozen.localDate({instant: frozen.now()});
  return {clock: frozen, from, to: shiftShopDate(from, offset), days: offset + 1};
}

/**
 * @param {{from: string, to: string}} range
 * @returns {boolean}
 */
function ordered(range) {
  return range.from <= range.to
    && range.from.endsWith(' 00:00:00')
    && range.to.endsWith(' 23:59:59');
}

/**
 * Same calendar-day count, previous ends strictly before current, and the days abut.
 * @param {{from: string, to: string}} range
 * @returns {boolean}
 */
function sameLengthAndAbutting(range) {
  const previous = previousRange(range);
  const currentDays = eachDay(range);
  const previousDays = eachDay(previous);
  if (!ordered(previous) || previous.to >= range.from) {
    return false;
  }
  if (currentDays.length === 0 || previousDays.length !== currentDays.length) {
    return false;
  }
  return shiftShopDate(previousDays[previousDays.length - 1], 1) === currentDays[0];
}

/**
 * @returns {fc.Arbitrary<number>}
 */
function shareCents() {
  return fc.integer({min: 0, max: SHARE_MAX});
}

/**
 * @returns {fc.Arbitrary<{cashCents: number, cardCents: number, bizumCents: number}>}
 */
function share() {
  return fc.record({
    cashCents: shareCents(),
    cardCents: shareCents(),
    bizumCents: shareCents()
  });
}

/**
 * @param {string} soldOn
 * @returns {fc.Arbitrary<{soldOn: string, cashCents: number, cardCents: number, bizumCents: number}>}
 */
function dayRow(soldOn) {
  return fc.record({
    soldOn: fc.constant(soldOn),
    cashCents: shareCents(),
    cardCents: shareCents(),
    bizumCents: shareCents()
  });
}

/**
 * @param {string[]} soldOns
 * @returns {fc.Arbitrary<Array<{soldOn: string, cashCents: number, cardCents: number, bizumCents: number}>>}
 */
function rowsFor(soldOns) {
  if (soldOns.length === 0) {
    return fc.constant([]);
  }
  return fc.tuple(...soldOns.map(dayRow)).map(rows => rows);
}

/**
 * @param {number[]} indexes
 * @returns {fc.Arbitrary<Array<{cashCents: number, cardCents: number, bizumCents: number}>>}
 */
function previousFor(indexes) {
  if (indexes.length === 0) {
    return fc.constant([]);
  }
  return fc.tuple(...indexes.map(() => share())).map(shares => {
    const previous = [];
    indexes.forEach((index, position) => {
      previous[index] = shares[position];
    });
    return previous;
  });
}

/**
 * Days inside a shop span, plus sometimes one day that falls outside it.
 * Previous shares sit on indexes of that span.
 * @returns {fc.Arbitrary<{span: {clock: FrozenClock, from: string, to: string, days: number}, current: Array<{soldOn: string, cashCents: number, cardCents: number, bizumCents: number}>, previous: Array<{cashCents: number, cardCents: number, bizumCents: number}>}>}
 */
function salesWindow() {
  return shopDateSpan({maxDays: 220}).chain(span => {
    const dates = eachDay(customRange(span.from, span.to));
    return fc.tuple(
      fc.subarray(dates, {maxLength: Math.min(24, dates.length)}),
      fc.array(fc.integer({min: 0, max: dates.length - 1}), {maxLength: 12}),
      fc.boolean()
    ).chain(([picked, indexes, outside]) => {
      const soldOns = outside ? picked.concat(['1999-01-01']) : picked;
      return fc.tuple(rowsFor(soldOns), previousFor(indexes)).map(([current, previous]) => ({
        span,
        current,
        previous
      }));
    });
  });
}

/**
 * @returns {Array<[object]>}
 */
function salesExamples() {
  const spring = spanOf('2027-03-22T12:00:00.000Z', 6);
  const autumn = spanOf('2026-10-19T12:00:00.000Z', 6);
  const months = spanOf('2026-01-01T12:00:00.000Z', 180);
  const weeks = spanOf('2026-08-03T12:00:00.000Z', 45);
  return [
    [{
      span: spring,
      current: [
        paid(spring.from, 100, 0, 0),
        paid(spring.to, 0, 40, 5)
      ],
      previous: [{cashCents: 10, cardCents: 1, bizumCents: 0}]
    }],
    [{
      span: autumn,
      current: [paid(autumn.from, 8, 0, 0), paid(autumn.to, 0, 0, 3)],
      previous: autumnPrevious()
    }],
    [{
      span: months,
      current: [
        paid('2026-01-15', 60, 40, 15),
        paid(months.to, 7, 0, 0)
      ],
      previous: []
    }],
    [{
      span: weeks,
      current: [paid(weeks.from, 1, 0, 0), paid(weeks.to, 2, 3, 0)],
      previous: [{cashCents: 9, cardCents: 0, bizumCents: 0}]
    }],
    [{
      span: spanOf('2026-11-01T12:00:00.000Z', 0),
      current: [paid('1999-01-01', 50, 0, 0)],
      previous: [{cashCents: 5, cardCents: 0, bizumCents: 0}]
    }]
  ];
}

/**
 * A previous share on the first day and another two days later.
 * The day between them has no earlier sales.
 * @returns {Array<{cashCents: number, cardCents: number, bizumCents: number}>}
 */
function autumnPrevious() {
  const previous = [];
  previous[0] = {cashCents: 4, cardCents: 0, bizumCents: 0};
  previous[2] = {cashCents: 0, cardCents: 2, bizumCents: 1};
  return previous;
}

/**
 * @param {string} soldOn
 * @param {number} cashCents
 * @param {number} cardCents
 * @param {number} bizumCents
 */
function paid(soldOn, cashCents, cardCents, bizumCents) {
  return {soldOn, cashCents, cardCents, bizumCents};
}

/**
 * @param {{cashCents: number, cardCents: number, bizumCents: number}} day
 * @returns {number}
 */
function dayCents(day) {
  return day.cashCents + day.cardCents + day.bizumCents;
}

/**
 * @param {Array<{cashCents: number, cardCents: number, bizumCents: number}>} rows
 * @param {(row: {cashCents: number, cardCents: number, bizumCents: number}) => number} read
 * @returns {number}
 */
function sumBy(rows, read) {
  return rows.reduce((total, row) => total + read(row), 0);
}

/**
 * @param {{from: string, to: string}} range
 * @param {Array<{soldOn: string, cashCents: number, cardCents: number, bizumCents: number}>} currentDays
 * @param {Array<{cashCents: number, cardCents: number, bizumCents: number} | undefined>} previousDays
 * @param {{buckets: Array<{from: string, to: string, cashCents: number, cardCents: number, bizumCents: number, previousTotalCents: number}>}} view
 * @returns {boolean}
 */
function bucketsMatchParts(range, currentDays, previousDays, view) {
  const dates = eachDay(range);
  const byDate = new Map();
  currentDays.forEach(day => {
    if (dates.indexOf(day.soldOn) !== -1) {
      byDate.set(day.soldOn, day);
    }
  });
  const aligned = dates.map((date, index) => {
    const current = byDate.get(date);
    const previous = previousDays[index];
    return {
      date,
      cashCents: current ? current.cashCents : 0,
      cardCents: current ? current.cardCents : 0,
      bizumCents: current ? current.bizumCents : 0,
      previousTotalCents: previous ? dayCents(previous) : 0
    };
  });
  const withSales = aligned.filter(day => dayCents(day) > 0);
  const chartCents = sumBy(view.buckets, bucket => dayCents(bucket));
  const partCents = sumBy([...byDate.values()], dayCents);
  if (chartCents !== partCents) {
    return false;
  }
  if (withSales.length === 0) {
    return view.buckets.length === 0;
  }
  const covered = [];
  for (let index = 0; index < view.buckets.length; index += 1) {
    const bucket = view.buckets[index];
    if (bucket.from > bucket.to) {
      return false;
    }
    if (index > 0 && shiftShopDate(view.buckets[index - 1].to, 1) !== bucket.from) {
      return false;
    }
    const inside = aligned.filter(day => day.date >= bucket.from && day.date <= bucket.to);
    if (inside.length === 0) {
      return false;
    }
    if (sumBy(inside, day => day.cashCents) !== bucket.cashCents) {
      return false;
    }
    if (sumBy(inside, day => day.cardCents) !== bucket.cardCents) {
      return false;
    }
    if (sumBy(inside, day => day.bizumCents) !== bucket.bizumCents) {
      return false;
    }
    if (sumBy(inside, day => day.previousTotalCents) !== bucket.previousTotalCents) {
      return false;
    }
    inside.forEach(day => covered.push(day.date));
  }
  return withSales.every(day => covered.indexOf(day.date) !== -1);
}
