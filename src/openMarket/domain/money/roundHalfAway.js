import InvalidMoneyError from './InvalidMoneyError';

/**
 * Integer quotient of `numerator / denominator`, rounded half away from zero.
 * A positive tie rounds up. A negative tie rounds further from zero, so the
 * result is the exact mirror of the positive quotient.
 * Line amounts and VAT bases both use this. It is the only rounding of a ratio.
 * @param {number} numerator
 * @param {number} denominator Positive integer
 * @returns {number}
 */
export default function roundHalfAwayFromZero(numerator, denominator) {
  if (!Number.isSafeInteger(numerator) || !Number.isInteger(denominator) || denominator < 1) {
    throw new InvalidMoneyError({
      message: 'Amount cannot be rounded',
      value: numerator
    });
  }
  const negative = numerator < 0;
  const magnitude = negative ? -numerator : numerator;
  const quotient = Math.floor(magnitude / denominator);
  const remainder = magnitude % denominator;
  const rounded = remainder * 2 >= denominator ? quotient + 1 : quotient;
  return negative ? -rounded : rounded;
}
