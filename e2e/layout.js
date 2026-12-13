const {expect, test} = require('@playwright/test');

const SLOP = 1;
const MIN_TARGET = 44;
const LIST_LIMIT = 12;
const WARN_LIMIT = 24;

/**
 * Layout gate for a POS window. `label` names the screen in failures and in
 * the touch-target warning. Targets under 44×44 px are listed, and they fail
 * the test only when STRICT_TOUCH=1.
 *
 * A modal dialog covers the page, so controls behind it are left out of the
 * overlap and touch checks. Overlap uses the painted box: a control scrolled
 * under a footer is clipped by its overflow ancestor.
 * The measurement helpers stay separate functions. `page.evaluate` receives
 * them bundled, because only one function is sent to the renderer.
 * @param {import('@playwright/test').Page} window
 * @param {string} label
 * @returns {Promise<void>}
 */
async function expectSaneLayout(window, label) {
  const report = await window.evaluate(pageRunner());
  const failures = layoutFailures(report);
  warnSmallTargets(label, report.small);
  addStrictTouch(failures, report.small);
  expect(failures, label + '\n' + failures.join('\n')).toEqual([]);
}

/**
 * @param {string[]} failures
 * @param {{label: string, width: number, height: number}[]} small
 */
function addStrictTouch(failures, small) {
  if (process.env.STRICT_TOUCH !== '1') {
    return;
  }
  for (let index = 0; index < small.length; index += 1) {
    const item = small[index];
    failures.push('small target ' + item.label + ' ' + item.width + '×' + item.height);
  }
}

/**
 * @param {{pageOverflow: boolean, scrollWidth: number, clientWidth: number, horizontal: object[], dialogs: object[], overlaps: object[]}} report
 * @returns {string[]}
 */
function layoutFailures(report) {
  const failures = [];
  if (report.pageOverflow) {
    failures.push(
      'page overflow: scrollWidth ' + report.scrollWidth + ' > clientWidth ' + report.clientWidth + ' + ' + SLOP
    );
  }
  listed(report.horizontal, item =>
    'horizontal scroll: ' + item.label + ' scrollWidth ' + item.scrollWidth + ' > clientWidth ' + item.clientWidth
  ).forEach(line => failures.push(line));
  listed(report.dialogs, item =>
    'dialog outside viewport: ' + item.label + ' [' + item.box + '] viewport ' + item.view
  ).forEach(line => failures.push(line));
  listed(report.overlaps, item =>
    'overlap ' + item.x + '×' + item.y + ' px: ' + item.a + ' and ' + item.b
  ).forEach(line => failures.push(line));
  return failures;
}

/**
 * @param {object[]} items
 * @param {function(*): string} format
 * @returns {string[]}
 */
function listed(items, format) {
  const lines = items.slice(0, LIST_LIMIT).map(format);
  if (items.length > LIST_LIMIT) {
    lines.push('and ' + (items.length - LIST_LIMIT) + ' more');
  }
  return lines;
}

/**
 * @param {string} label
 * @param {{label: string, width: number, height: number}[]} small
 */
function warnSmallTargets(label, small) {
  if (!small.length) {
    return;
  }
  const shown = small.slice(0, WARN_LIMIT).map(item => item.label + ' ' + item.width + '×' + item.height);
  const extra = small.length > WARN_LIMIT ? ' and ' + (small.length - WARN_LIMIT) + ' more' : '';
  const noun = small.length === 1 ? 'control' : 'controls';
  const message = '[layout] ' + label + ': ' + small.length + ' ' + noun + ' under ' + MIN_TARGET + '×' + MIN_TARGET + ': '
    + shown.join(', ') + extra;
  console.warn(message);
  annotateTouch(message);
}

/**
 * @param {string} message
 */
function annotateTouch(message) {
  try {
    test.info().annotations.push({type: 'touch', description: message});
  } catch (ignored) {
    return ignored;
  }
  return undefined;
}

/**
 * @returns {Function}
 */
function pageRunner() {
  return new Function(pageSource() + '\nreturn collectLayout();');
}

/**
 * @returns {string}
 */
function pageSource() {
  const parts = [
    collectLayout, openDialogs, pushDialog, openControls, pushControl, hasModal,
    shown, styleHidden, blockedControl, visibleControl, dialogInView,
    horizontalScrollers, pushScroller, isPageScroller, scrollsOnX, overflowsX, movedX,
    dialogsOutside, pushOutside, boxFits, boxText,
    overlapping, pushOverlaps, pushPair, overlapPair, overlapText,
    paintedBox, clipAncestors, clipParent, clipViewport, axisClips, paddingBox,
    smallTargets, pushSmall, underTarget, targetSize,
    nodeLabel, classToken, classNameOf, joinLabel, dotClass, quoted, controlText, firstText
  ];
  return parts.map(fn => fn.toString()).join('\n');
}

function collectLayout() {
  const page = document.scrollingElement || document.documentElement;
  const dialogs = openDialogs();
  const controls = openControls(dialogs);
  return {
    pageOverflow: page.scrollWidth > page.clientWidth + 1,
    scrollWidth: page.scrollWidth,
    clientWidth: page.clientWidth,
    horizontal: horizontalScrollers(page),
    dialogs: dialogsOutside(dialogs),
    overlaps: overlapping(controls),
    small: smallTargets(controls)
  };
}

function openDialogs() {
  const nodes = document.querySelectorAll('[role="dialog"]');
  const found = [];
  for (let index = 0; index < nodes.length; index += 1) {
    pushDialog(found, nodes[index]);
  }
  return found;
}

function pushDialog(found, node) {
  if (shown(node)) {
    found.push(node);
  }
}

function openControls(dialogs) {
  const modal = hasModal(dialogs);
  const nodes = document.querySelectorAll('button, a, input, select, [role="button"]');
  const found = [];
  for (let index = 0; index < nodes.length; index += 1) {
    pushControl(found, nodes[index], modal);
  }
  return found;
}

function pushControl(found, node, modal) {
  if (visibleControl(node, modal)) {
    found.push(node);
  }
}

function hasModal(dialogs) {
  for (let index = 0; index < dialogs.length; index += 1) {
    if (dialogs[index].getAttribute('aria-modal') === 'true') {
      return true;
    }
  }
  return false;
}

function shown(node) {
  if (!(node instanceof Element) || node.closest('[hidden]')) {
    return false;
  }
  if (styleHidden(node)) {
    return false;
  }
  const box = node.getBoundingClientRect();
  return box.width >= 1 && box.height >= 1;
}

function styleHidden(node) {
  const style = getComputedStyle(node);
  if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
    return true;
  }
  return Number(style.opacity) === 0;
}

function blockedControl(node) {
  if (!shown(node) || node.getAttribute('type') === 'hidden') {
    return true;
  }
  return !paintedBox(node);
}

function visibleControl(node, modalOpen) {
  if (blockedControl(node)) {
    return false;
  }
  if (!modalOpen) {
    return true;
  }
  return dialogInView(node.closest('[role="dialog"]'));
}

function dialogInView(dialog) {
  return !!(dialog && shown(dialog));
}

function horizontalScrollers(page) {
  const found = [];
  const nodes = document.querySelectorAll('*');
  for (let index = 0; index < nodes.length; index += 1) {
    pushScroller(found, nodes[index], page);
  }
  return found;
}

function pushScroller(found, node, page) {
  if (!scrollsOnX(node, page)) {
    return;
  }
  found.push({
    label: nodeLabel(node),
    scrollWidth: node.scrollWidth,
    clientWidth: node.clientWidth
  });
}

function isPageScroller(node, page) {
  return node === page || node === document.body || node === document.documentElement;
}

function scrollsOnX(node, page) {
  if (isPageScroller(node, page) || node.hasAttribute('data-allow-scroll-x') || !shown(node)) {
    return false;
  }
  if (!overflowsX(node)) {
    return false;
  }
  return movedX(node);
}

function overflowsX(node) {
  const style = getComputedStyle(node);
  const scrolls = style.overflowX === 'auto' || style.overflowX === 'scroll';
  return scrolls && node.scrollWidth > node.clientWidth + 1;
}

function movedX(node) {
  const before = node.scrollLeft;
  node.scrollLeft = node.scrollWidth;
  const moved = node.scrollLeft > before + 1;
  node.scrollLeft = before;
  return moved;
}

function dialogsOutside(dialogs) {
  const outside = [];
  for (let index = 0; index < dialogs.length; index += 1) {
    pushOutside(outside, dialogs[index]);
  }
  return outside;
}

function pushOutside(outside, dialog) {
  const box = dialog.getBoundingClientRect();
  if (boxFits(box)) {
    return;
  }
  outside.push({label: nodeLabel(dialog), box: boxText(box), view: window.innerWidth + '×' + window.innerHeight});
}

function boxFits(box) {
  return box.left >= -1 && box.top >= -1
    && box.right <= window.innerWidth + 1 && box.bottom <= window.innerHeight + 1;
}

function boxText(box) {
  return Math.round(box.left) + ',' + Math.round(box.top) + ' '
    + Math.round(box.right) + ',' + Math.round(box.bottom);
}

function overlapping(nodes) {
  const found = [];
  for (let left = 0; left < nodes.length; left += 1) {
    pushOverlaps(found, nodes, left);
  }
  return found;
}

function pushOverlaps(found, nodes, left) {
  for (let right = left + 1; right < nodes.length; right += 1) {
    pushPair(found, nodes[left], nodes[right]);
  }
}

function pushPair(found, first, second) {
  const pair = overlapPair(first, second);
  if (pair) {
    found.push(pair);
  }
}

function overlapPair(first, second) {
  if (first.contains(second) || second.contains(first)) {
    return null;
  }
  const a = paintedBox(first);
  const b = paintedBox(second);
  if (!a || !b) {
    return null;
  }
  return overlapText(first, second, a, b);
}

function overlapText(first, second, a, b) {
  const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  if (x <= 2 || y <= 2) {
    return null;
  }
  return {a: nodeLabel(first), b: nodeLabel(second), x: Math.round(x), y: Math.round(y)};
}

function paintedBox(node) {
  const box = node.getBoundingClientRect();
  const limits = {left: box.left, top: box.top, right: box.right, bottom: box.bottom};
  clipAncestors(node, limits);
  clipViewport(limits);
  if (limits.right - limits.left < 1 || limits.bottom - limits.top < 1) {
    return null;
  }
  return limits;
}

function clipAncestors(node, limits) {
  let parent = node.parentElement;
  while (parent) {
    clipParent(parent, limits);
    parent = parent.parentElement;
  }
}

function clipParent(parent, limits) {
  const style = getComputedStyle(parent);
  const clip = paddingBox(parent);
  if (axisClips(style.overflowX)) {
    limits.left = Math.max(limits.left, clip.left);
    limits.right = Math.min(limits.right, clip.right);
  }
  if (axisClips(style.overflowY)) {
    limits.top = Math.max(limits.top, clip.top);
    limits.bottom = Math.min(limits.bottom, clip.bottom);
  }
}

function clipViewport(limits) {
  limits.left = Math.max(limits.left, 0);
  limits.top = Math.max(limits.top, 0);
  limits.right = Math.min(limits.right, window.innerWidth);
  limits.bottom = Math.min(limits.bottom, window.innerHeight);
}

function axisClips(value) {
  return value === 'hidden' || value === 'auto' || value === 'scroll' || value === 'clip';
}

function paddingBox(node) {
  const box = node.getBoundingClientRect();
  const style = getComputedStyle(node);
  const left = box.left + (parseFloat(style.borderLeftWidth) || 0);
  const top = box.top + (parseFloat(style.borderTopWidth) || 0);
  return {left, top, right: left + node.clientWidth, bottom: top + node.clientHeight};
}

function smallTargets(controls) {
  const found = [];
  for (let index = 0; index < controls.length; index += 1) {
    pushSmall(found, controls[index]);
  }
  return found;
}

function pushSmall(found, node) {
  if (!underTarget(node)) {
    return;
  }
  found.push(targetSize(node));
}

function underTarget(node) {
  const box = node.getBoundingClientRect();
  return box.width < 44 || box.height < 44;
}

function targetSize(node) {
  const box = node.getBoundingClientRect();
  return {label: nodeLabel(node), width: Math.round(box.width), height: Math.round(box.height)};
}

function nodeLabel(node) {
  const id = node.id ? '#' + node.id : '';
  return joinLabel(node, id, classToken(node), controlText(node));
}

function classToken(node) {
  return String(classNameOf(node) || '').split(/\s+/).filter(Boolean).slice(0, 2).join('.');
}

function classNameOf(node) {
  if (node.className && node.className.baseVal != null) {
    return node.className.baseVal;
  }
  return node.className;
}

function joinLabel(node, id, cls, text) {
  return node.tagName.toLowerCase() + id + dotClass(cls) + quoted(text);
}

function dotClass(cls) {
  return cls ? '.' + cls : '';
}

function quoted(text) {
  return text ? ' "' + text + '"' : '';
}

function controlText(node) {
  return firstText([
    node.getAttribute('aria-label'),
    node.innerText,
    node.getAttribute('placeholder'),
    node.getAttribute('name')
  ]).slice(0, 40);
}

function firstText(bits) {
  for (let index = 0; index < bits.length; index += 1) {
    const text = String(bits[index] || '').replace(/\s+/g, ' ').trim();
    if (text) {
      return text;
    }
  }
  return '';
}

module.exports = {
  expectSaneLayout
};
