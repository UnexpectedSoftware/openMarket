const fs = require('fs');
const path = require('path');
const {test, expect} = require('@playwright/test');
const {
  assertDist,
  launchApp,
  closeApp,
  gotoScreen,
  scanBarcode,
  productRow
} = require('./launch');

// 10:30 UTC is 12:30 in Europe/Madrid on this June date (CEST, UTC+2).
const SEED_AT = '2024-06-12T10:30:00.000Z';
const SEED_DAY = '2024-06-12';
const SEED_WHEN = '12/06/2024 12:30';
const MAX_BASELINE_BYTES = 5 * 1024 * 1024;

const WIDE = {width: 1366, height: 768};
const COMPACT = {width: 1024, height: 700};

const THEMES = [
  {id: 'mercado', label: 'Mercado'},
  {id: 'mostrador-noche', label: 'Mostrador Noche'}
];

const RICE = {name: 'Arroz', barcode: '8400000004019'};
const OIL = {name: 'Aceite', barcode: '8400000004026'};
const SALT = {name: 'Sal', barcode: '8400000004033'};

const TEXT_SWITCHES = [
  '--font-render-hinting=none',
  '--disable-font-subpixel-positioning',
  '--disable-lcd-text',
  '--force-color-profile=srgb'
];

const SCREENS = [
  {id: 'vender', open: showSell, sizes: [WIDE, COMPACT]},
  {id: 'cobrar', open: showCharge, sizes: [WIDE, COMPACT]},
  {id: 'pedidos', open: showOrder, sizes: [WIDE]},
  {id: 'productos', open: showProducts, sizes: [WIDE]},
  {id: 'informes', open: showReports, sizes: [WIDE]},
  {id: 'ajustes', open: showSettings, sizes: [WIDE]},
  {id: 'plugins', open: showPlugins, sizes: [WIDE]}
];

/**
 * @param {{name: string, barcode: string}} item
 * @param {number} price
 * @param {number} basePrice
 * @param {number} stock
 * @param {number} stockMin
 * @returns {object}
 */
function product(item, price, basePrice, stock, stockMin) {
  return {
    name: item.name,
    barcode: item.barcode,
    price,
    basePrice,
    stock,
    stockMin,
    category: 'Despensa'
  };
}

/**
 * Shop written by e2e/seed.js at a fixed instant, through the use cases.
 * @param {string} theme
 * @returns {object}
 */
function shop(theme) {
  return {
    now: SEED_AT,
    theme,
    categories: ['Despensa'],
    products: [
      product(RICE, 1.5, 0.8, 20, 2),
      product(OIL, 4.8, 3, 8, 1),
      product(SALT, 0.9, 0.4, 1, 3)
    ],
    orders: [{
      secondsAgo: 0,
      lines: [{name: RICE.name, barcode: RICE.barcode, price: 1.5, quantity: 1}]
    }]
  };
}

/**
 * Host fonts stay out of the fallback chain. Inter and JetBrains Mono load
 * from the @fontsource files the app already bundles.
 * @returns {NodeJS.ProcessEnv}
 */
function visualEnv() {
  return {
    FONTCONFIG_FILE: path.join(__dirname, 'fonts.conf'),
    TZ: 'UTC',
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8'
  };
}

/**
 * Live clock, today's report period, the checkout date, and the plugins path.
 * Seeded order dates stay visible: they come from SEED_AT.
 * @param {import('@playwright/test').Page} window
 * @returns {import('@playwright/test').Locator[]}
 */
function liveMasks(window) {
  return [
    window.locator('.sell-clock'),
    window.locator('.om-page-header-subtitle'),
    window.locator('.report-chart-card'),
    window.locator('.plugin-directory'),
    window.locator('.om-receipt-text').filter({hasText: /\d{2}\/\d{2}\/\d{4}/}),
    window.locator('.om-receipt-text').filter({hasText: /\d{4}\/\d{6}/}),
    window.locator('.om-dialog-title').filter({hasText: /\d{4}\//})
  ];
}

/**
 * @param {string} dir
 * @returns {number}
 */
function baselineBytes(dir) {
  if (!fs.existsSync(dir)) {
    return 0;
  }
  return fs.readdirSync(dir).reduce((total, name) => {
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      return total + baselineBytes(full);
    }
    return name.endsWith('.png') ? total + stat.size : total;
  }, 0);
}

/**
 * @param {import('@playwright/test').Page} window
 */
async function closeSheets(window) {
  const open = window.locator('[role="dialog"], [role="alertdialog"]');
  if (await open.count() === 0) {
    return;
  }
  await window.keyboard.press('Escape');
  await expect(open).toHaveCount(0);
}

/**
 * @param {import('@playwright/test').Page} window
 */
async function bundledFonts(window) {
  const info = await window.evaluate(async () => {
    await document.fonts.load('16px Inter');
    await document.fonts.load('700 16px Inter');
    await document.fonts.load('16px "JetBrains Mono"');
    await document.fonts.load('700 16px "JetBrains Mono"');
    await document.fonts.ready;
    const failed = [];
    document.fonts.forEach(face => {
      if (/Inter|JetBrains/.test(face.family) && face.status === 'error') {
        failed.push(face.family + ' ' + face.weight);
      }
    });
    return {
      sans: document.fonts.check('16px Inter'),
      mono: document.fonts.check('16px "JetBrains Mono"'),
      failed
    };
  });
  if (!info.sans || !info.mono || info.failed.length) {
    throw new Error('Bundled fonts did not load: ' + JSON.stringify(info));
  }
}

/**
 * @param {import('@playwright/test').Page} window
 * @param {string} name
 */
async function shoot(window, name) {
  await window.evaluate(() => {
    const scrolling = document.scrollingElement;
    if (scrolling) {
      scrolling.scrollTop = 0;
    }
  });
  await window.evaluate(() => document.fonts.ready);
  await expect(window).toHaveScreenshot(name, {
    maxDiffPixelRatio: 0.01,
    animations: 'disabled',
    caret: 'hide',
    mask: liveMasks(window)
  });
}

/**
 * @param {import('@playwright/test').Page} window
 */
async function clearTicket(window) {
  const clear = window.getByRole('button', {name: 'Vaciar ticket', exact: true});
  if (!(await clear.isEnabled())) {
    await expect(window.getByText('El ticket está vacío')).toBeVisible();
    return;
  }
  await clear.click();
  await window.getByRole('alertdialog').getByRole('button', {name: 'Vaciar', exact: true}).click();
  await expect(window.getByText('El ticket está vacío')).toBeVisible();
}

/**
 * @param {import('@playwright/test').Page} window
 */
async function showSell(window) {
  await gotoScreen(window, 'Vender');
  await expect(window.getByRole('heading', {name: 'Vender'})).toBeVisible();
  if (await window.locator('.sell-line').count() === 2) {
    await expect(window.locator('.sell-line').nth(0)).toContainText(RICE.name);
    await expect(window.locator('.sell-line').nth(1)).toContainText(OIL.name);
  } else {
    await clearTicket(window);
    await scanBarcode(window, RICE.barcode);
    await expect(window.locator('.sell-line')).toHaveCount(1);
    await scanBarcode(window, OIL.barcode);
    await expect(window.locator('.sell-line')).toHaveCount(2);
  }
  await expect(window.locator('.sell-tile', {hasText: SALT.name}).getByText('Quedan 1', {exact: true})).toBeVisible();
}

/**
 * @param {import('@playwright/test').Page} window
 */
async function showCharge(window) {
  await showSell(window);
  await window.getByRole('button', {name: /^Cobrar /}).click();
  const sheet = window.getByRole('dialog');
  await expect(sheet.locator('.om-dialog-title')).toHaveText(/Cobrar ticket nº \d{4}\/\d{6}/);
  await expect(sheet.locator('.om-receipt')).toHaveCount(1);
  await expect(sheet.locator('.om-receipt')).toContainText(RICE.name);
}

/**
 * @param {import('@playwright/test').Page} window
 */
async function showOrder(window) {
  await gotoScreen(window, 'Pedidos');
  await expect(window.getByRole('heading', {name: 'Pedidos'})).toBeVisible();
  await window.getByRole('button', {name: 'Rango…'}).click();
  const dialog = window.getByRole('dialog');
  await dialog.locator('#orders-range-from').fill(SEED_DAY);
  await dialog.locator('#orders-range-to').fill(SEED_DAY);
  await dialog.getByRole('button', {name: 'Aplicar', exact: true}).click();
  await expect(dialog).toHaveCount(0);
  await expect(window.locator('.orders-row')).toHaveCount(1);
  await window.locator('.orders-row').click();
  await expect(window.getByText('Factura simplificada')).toBeVisible();
  await expect(window.locator('.orders-detail-when')).toHaveText(SEED_WHEN);
}

/**
 * @param {import('@playwright/test').Page} window
 */
async function showProducts(window) {
  await gotoScreen(window, 'Productos');
  await expect(window.getByRole('heading', {name: 'Productos', exact: true})).toBeVisible();
  await expect(productRow(window, RICE.name)).toBeVisible();
  await expect(productRow(window, SALT.name)).toBeVisible();
}

/**
 * @param {import('@playwright/test').Page} window
 */
async function showReports(window) {
  await gotoScreen(window, 'Informes');
  await expect(window.getByRole('heading', {name: 'Resumen', exact: true})).toBeVisible();
  await expect(window.locator('.report-body')).toBeVisible();
  await expect(window.locator('.report-stock-row', {hasText: SALT.name})).toBeVisible();
  await expect(window.locator('.om-page-header-subtitle')).not.toBeEmpty();
}

/**
 * @param {import('@playwright/test').Page} window
 * @param {{label: string}} theme
 */
async function showSettings(window, theme) {
  await gotoScreen(window, 'Ajustes');
  await expect(window.getByRole('heading', {name: 'Ajustes'})).toBeVisible();
  await expect(window.getByRole('heading', {name: 'Comercio'})).toBeVisible();
  await expect(window.getByRole('radio', {name: theme.label, exact: true})).toHaveAttribute('aria-checked', 'true');
}

/**
 * @param {import('@playwright/test').Page} window
 */
async function showPlugins(window) {
  await gotoScreen(window, 'Plugins');
  await expect(window.getByRole('heading', {name: 'Plugins'})).toBeVisible();
  await expect(window.getByText('No plugins are installed.')).toBeVisible();
}

test.describe('visual baselines', () => {
  test.describe.configure({timeout: 120000});
  test.skip(process.platform !== 'linux', 'Visual baselines are Linux-only and use the CI xvfb setup.');

  THEMES.forEach(theme => {
    test.describe(theme.id, () => {
      let app;
      let window;
      let userData;

      test.beforeAll(async () => {
        assertDist();
        const launched = await launchApp({
          shop: shop(theme.id),
          env: visualEnv(),
          switches: TEXT_SWITCHES
        });
        app = launched.app;
        window = launched.window;
        userData = launched.userData;
        await window.emulateMedia({reducedMotion: 'reduce'});
        await window.getByRole('heading', {name: 'Vender'}).waitFor();
        await bundledFonts(window);
      });

      test.afterAll(async () => {
        if (app) {
          await closeApp(app, userData);
        }
      });

      test.beforeEach(async () => {
        await closeSheets(window);
      });

      SCREENS.forEach(screen => {
        screen.sizes.forEach(size => {
          const label = screen.id + ' ' + size.width + 'x' + size.height;
          test(label, async () => {
            await window.setViewportSize(size);
            await screen.open(window, theme);
            await shoot(window, screen.id + '-' + theme.id + '-' + size.width + 'x' + size.height + '.png');
          });
        });
      });
    });
  });
});

test('baseline PNGs stay under 5 MB', () => {
  const dir = path.join(__dirname, 'visual.spec.js-snapshots');
  const total = baselineBytes(dir);
  expect(total, 'PNG bytes in ' + dir).toBeGreaterThan(0);
  expect(total, 'PNG bytes in ' + dir).toBeLessThan(MAX_BASELINE_BYTES);
});
