/**
 * Safety properties for the nightly Bombadil spike.
 *
 * Loaded by the Bombadil CLI (`browser test-external`). Mocha and Playwright
 * do not collect this file. The imports resolve inside the Bombadil 0.8.1
 * binary; `@antithesishq/bombadil` is not an npm dependency.
 *
 * The defaults cover uncaught exceptions, unhandled rejections, `console.error`,
 * and a document navigation status of 400 or higher. The three properties
 * below are the shop checks. They stay narrow so a random typed string cannot
 * fail a run.
 */

// Import from the package root. Importing these from
// `@antithesishq/bombadil/browser` makes Bombadil 0.8.1 throw
// "not a callable function" while loading the spec.
import {always, extract} from '@antithesishq/bombadil';

export * from '@antithesishq/bombadil/browser/defaults';

const GARBAGE = ['NaN', 'Infinity', 'undefined', '[object'];

/**
 * @param {string} text
 * @returns {string}
 */
function garbageIn(text) {
  for (let i = 0; i < GARBAGE.length; i++) {
    if (text.indexOf(GARBAGE[i]) !== -1) {
      return text;
    }
  }
  return '';
}

/**
 * @param {string} text
 * @returns {boolean}
 */
function isNegativeMoney(text) {
  return text.indexOf('-') !== -1 || text.indexOf('\u2212') !== -1;
}

/**
 * @param {Document} document
 * @returns {boolean}
 */
function settledPage(document) {
  return document.readyState === 'complete';
}

/**
 * A settled page still has the rail, the main region, a heading, and text.
 * @param {Document} document
 * @returns {boolean}
 */
function usableScreen(document) {
  const main = document.querySelector('#main');
  const rail = document.querySelector('.nav-rail');
  if (!main || !rail) {
    return false;
  }
  const headings = main.querySelectorAll('h1, h2');
  let heading = '';
  for (let i = 0; i < headings.length; i++) {
    heading = (headings[i].textContent || '').replace(/^\s+|\s+$/g, '');
    if (heading) {
      break;
    }
  }
  const mainText = (main.innerText || '').replace(/^\s+|\s+$/g, '');
  return heading !== '' && mainText !== '';
}

/**
 * Any visible line that shows a euro amount must be a finite formatted amount.
 * @param {Document} document
 * @returns {string}
 */
function moneyProblem(document) {
  const body = document.body;
  if (!body) {
    return '';
  }
  const lines = (body.innerText || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.indexOf('€') === -1 && line.indexOf('EUR') === -1) {
      continue;
    }
    const problem = garbageIn(line);
    if (problem) {
      return problem;
    }
  }
  return '';
}

/**
 * Till totals (`.sell-total`) are never negative and never non-finite.
 * Zero is allowed. Other screens are not checked for a minus sign.
 * @param {Document} document
 * @returns {string}
 */
function tillProblem(document) {
  const totals = document.querySelectorAll('.sell-total');
  for (let i = 0; i < totals.length; i++) {
    const text = (totals[i].textContent || '').replace(/^\s+|\s+$/g, '');
    if (!text) {
      continue;
    }
    if (garbageIn(text) || isNegativeMoney(text)) {
      return text;
    }
  }
  return '';
}

const screen = extract(state => {
  const document = state.document;
  return {
    settled: settledPage(document),
    usable: usableScreen(document),
    moneyProblem: moneyProblem(document),
    tillProblem: tillProblem(document)
  };
});

/**
 * Navigation, including the rail, back, and reload, returns to a usable
 * screen once the document has settled. A settled page with no rail, no
 * main region, or no heading is a blank screen.
 */
export const shellStaysUsable = always(
  () => screen.current.settled === false || screen.current.usable === true
);

/**
 * Euro amounts drawn on screen are finite formatted money. They never show
 * NaN, Infinity, undefined, or an object dump.
 */
export const renderedMoneyIsFinite = always(
  () => screen.current.settled === false || screen.current.moneyProblem === ''
);

/**
 * The total on the till is never negative, NaN, Infinity, undefined, or an
 * object dump. An empty ticket total of zero holds.
 */
export const tillTotalsStayNonNegative = always(
  () => screen.current.settled === false || screen.current.tillProblem === ''
);
