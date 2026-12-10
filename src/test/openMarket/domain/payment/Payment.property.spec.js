import fc from 'fast-check';
import Payment from '../../../../openMarket/domain/payment/Payment';
import InvalidPaymentError from '../../../../openMarket/domain/payment/InvalidPaymentError';
import AppError from '../../../../openMarket/domain/error/AppError';
import Money from '../../../../openMarket/domain/money/Money';
import {describeProperty} from '../../support/propertyConfig';
import {
  LINE_PRICE_MAX_CENTS,
  clock,
  draftOrder,
  mixedPayment,
  nonNegativeMoney,
  orderLines
} from '../../support/arbitraries';

/**
 * Cash change is tendered minus the total, and only when the tender covers it.
 * Card and Bizum tender the total and give no change.
 * A split is two positive parts of different methods that add up to the total.
 * Anything else is InvalidPaymentError, which is an AppError.
 * Amounts here are non-negative, which is what a draft built through addLine can total.
 */

const METHODS = ['cash', 'card', 'bizum', 'mixed'];

/**
 * @param {() => void} run
 * @returns {boolean}
 */
function rejectsPayment(run) {
  try {
    run();
    return false;
  } catch (error) {
    return error instanceof InvalidPaymentError && error instanceof AppError;
  }
}

/**
 * @param {{amountCents?: number, amount?: Money}} part
 * @returns {number}
 */
function partCents(part) {
  if (part.amountCents != null) {
    return part.amountCents;
  }
  return part.amount.cents;
}

describeProperty('Payment properties', () => {
  it('gives cash change as tendered minus the total, and rejects a short tender', () => {
    const amount = nonNegativeMoney({max: LINE_PRICE_MAX_CENTS});
    fc.assert(fc.property(amount, amount, (total, tendered) => {
      if (tendered.cents < total.cents) {
        return rejectsPayment(() => Payment.cash({total, tendered}))
          && rejectsPayment(() => Payment.settle({total, method: 'cash', tendered}));
      }
      const payment = Payment.cash({total, tendered});
      const settled = Payment.settle({total, method: 'cash', tendered});
      return payment.method === 'cash'
        && payment.parts === null
        && payment.tenderedCents === tendered.cents
        && payment.changeCents === tendered.cents - total.cents
        && settled.tenderedCents === payment.tenderedCents
        && settled.changeCents === payment.changeCents;
    }), {
      examples: [
        [Money.ofCents(1313), Money.ofCents(2000)],
        [Money.ofCents(1313), Money.ofCents(1313)],
        [Money.ofCents(1313), Money.ofCents(1000)],
        [Money.ofCents(0), Money.ofCents(0)]
      ]
    });
  });

  it('keeps a split payment equal to the total, with no change', () => {
    fc.assert(fc.property(mixedPayment(), ({total, parts}) => {
      const payment = Payment.mixed({total, parts});
      const settled = Payment.settle({total, method: 'mixed', parts});
      const paid = payment.parts.reduce((sum, part) => sum + part.amountCents, 0);
      return payment.method === 'mixed'
        && payment.changeCents === 0
        && payment.tenderedCents === total.cents
        && payment.parts.length === 2
        && paid === total.cents
        && payment.parts[0].method === parts[0].method
        && payment.parts[1].method === parts[1].method
        && payment.parts[0].amountCents === partCents(parts[0])
        && payment.parts[1].amountCents === partCents(parts[1])
        && payment.parts[0].method !== payment.parts[1].method
        && settled.tenderedCents === payment.tenderedCents
        && settled.changeCents === 0
        && settled.parts[0].amountCents + settled.parts[1].amountCents === total.cents;
    }), {
      examples: [[{
        total: Money.ofCents(1313),
        parts: [
          {method: 'cash', amountCents: 1000},
          {method: 'card', amountCents: 313}
        ]
      }]]
    });
  });

  it('rejects a split that does not add up, or is not two positive parts of different methods', () => {
    const fault = fc.constantFrom('short', 'three', 'same', 'sum', 'zero', 'negative', 'method', 'missing');
    fc.assert(fc.property(
      fc.integer({min: 0, max: LINE_PRICE_MAX_CENTS}),
      fault,
      (totalCents, kind) => {
        const total = Money.ofCents(totalCents);
        if (kind === 'missing') {
          return rejectsPayment(() => Payment.mixed({total, parts: null}))
            && rejectsPayment(() => Payment.mixed({total, parts: undefined}));
        }
        return rejectsPayment(() => Payment.mixed({total, parts: faultyParts(totalCents, kind)}));
      }
    ), {examples: [[1313, 'sum'], [1313, 'same'], [0, 'short'], [1, 'zero']]});
  });

  it('charges card and Bizum the exact total and rejects any other tender', () => {
    const amount = nonNegativeMoney({max: LINE_PRICE_MAX_CENTS});
    fc.assert(fc.property(amount, amount, fc.constantFrom('card', 'bizum'), (total, tendered, method) => {
      const pay = method === 'card' ? Payment.card : Payment.bizum;
      if (tendered.cents !== total.cents) {
        return rejectsPayment(() => pay({total, tendered}))
          && rejectsPayment(() => Payment.settle({total, method, tendered}));
      }
      const payment = pay({total, tendered});
      const omitted = pay({total});
      return payment.method === method
        && payment.changeCents === 0
        && payment.tenderedCents === total.cents
        && payment.parts === null
        && omitted.tenderedCents === total.cents
        && omitted.changeCents === 0;
    }), {examples: [[Money.ofCents(1313), Money.ofCents(2000), 'card'], [Money.ofCents(1313), Money.ofCents(1313), 'bizum']]});
  });

  it('rejects an unknown method and an amount that is not money', () => {
    const amount = nonNegativeMoney({max: LINE_PRICE_MAX_CENTS});
    const unknownMethod = fc.oneof(
      fc.constant(null),
      fc.constant(undefined),
      fc.string({maxLength: 12}).filter(method => METHODS.indexOf(method) === -1)
    );
    const notMoney = fc.oneof(
      fc.constant(null),
      fc.constant(undefined),
      fc.constant(''),
      fc.constant('   '),
      fc.constant('abc'),
      fc.constant(NaN),
      fc.constant(Infinity),
      fc.constant(-Infinity),
      fc.constant(true),
      fc.constant(false),
      fc.constant({}),
      fc.constant([]),
      fc.string({minLength: 1, maxLength: 8}).map(value => value + 'x')
    );
    fc.assert(fc.property(amount, unknownMethod, (total, method) => {
      return rejectsPayment(() => Payment.settle({total, method, tendered: total}));
    }));
    fc.assert(fc.property(notMoney, value => {
      return rejectsPayment(() => Payment.cash({total: value, tendered: Money.ofCents(0)}))
        && rejectsPayment(() => Payment.cash({total: Money.ofCents(0), tendered: value}));
    }));
  });

  it('stores the same cash change on the order that the payment itself computes', () => {
    const tendered = nonNegativeMoney({max: LINE_PRICE_MAX_CENTS});
    fc.assert(fc.property(clock(), orderLines(), tendered, (frozen, lines, given) => {
      const order = draftOrder({id: 'sale', clock: frozen, lines});
      if (given.cents < order.total.cents) {
        try {
          order.recordPayment({method: 'cash', tendered: given});
          return false;
        } catch (error) {
          return error instanceof InvalidPaymentError
            && order.payment === null
            && order.total.cents === draftOrder({id: 'sale', clock: frozen, lines}).total.cents;
        }
      }
      order.recordPayment({method: 'cash', tendered: given});
      const direct = Payment.cash({total: order.total, tendered: given});
      return order.payment.method === 'cash'
        && order.payment.tenderedCents === direct.tenderedCents
        && order.payment.changeCents === direct.changeCents
        && order.payment.changeCents === given.cents - order.total.cents;
    }));
  });
});

/**
 * A split that violates one of the mixed-payment rules.
 * @param {number} totalCents
 * @param {string} kind
 * @returns {Array<{method: string, amountCents: number}>}
 */
function faultyParts(totalCents, kind) {
  const first = Math.max(1, Math.floor(totalCents / 2));
  const rest = totalCents - first;
  if (kind === 'short') {
    return [{method: 'cash', amountCents: Math.max(totalCents, 1)}];
  }
  if (kind === 'three') {
    return [
      {method: 'cash', amountCents: 1},
      {method: 'card', amountCents: 1},
      {method: 'bizum', amountCents: 1}
    ];
  }
  if (kind === 'same') {
    return [
      {method: 'cash', amountCents: first},
      {method: 'cash', amountCents: rest}
    ];
  }
  if (kind === 'sum') {
    return [
      {method: 'cash', amountCents: first},
      {method: 'card', amountCents: rest + 1}
    ];
  }
  if (kind === 'zero') {
    return [
      {method: 'cash', amountCents: 0},
      {method: 'card', amountCents: totalCents}
    ];
  }
  if (kind === 'negative') {
    return [
      {method: 'cash', amountCents: -1},
      {method: 'card', amountCents: totalCents + 1}
    ];
  }
  return [
    {method: 'cheque', amountCents: first},
    {method: 'card', amountCents: rest}
  ];
}
