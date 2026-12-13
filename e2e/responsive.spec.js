const {test, expect} = require('@playwright/test');
const {
  assertDist,
  launchApp,
  closeApp,
  gotoScreen,
  productRow,
  scanBarcode
} = require('./launch');
const {expectSaneLayout} = require('./layout');

const CATEGORY = 'Grocery';

const LINES = [
  {name: 'Rice', barcode: '8400000003012'},
  {name: 'Pasta', barcode: '8400000003029'},
  {name: 'Oil', barcode: '8400000003036'},
  {name: 'Sugar', barcode: '8400000003043'},
  {name: 'Salt', barcode: '8400000003050'},
  {name: 'Tea', barcode: '8400000003067'},
  {name: 'Coffee', barcode: '8400000003074'},
  {name: 'Soap', barcode: '8400000003081'}
];

const WEIGHED = {name: 'Flour', barcode: '8400000003098'};

const VIEWPORTS = [
  {width: 1024, height: 700},
  {width: 1366, height: 768},
  {width: 1920, height: 1080}
];

/**
 * A stocked shop written by e2e/seed.js through the use cases.
 * @returns {object}
 */
function shop() {
  const products = LINES.map(item => product(item, false));
  products.push(product(WEIGHED, true));
  return {
    categories: [CATEGORY],
    products,
    orders: [{
      lines: [{name: LINES[0].name, barcode: LINES[0].barcode, price: 1.5, quantity: 1}]
    }]
  };
}

/**
 * @param {{name: string, barcode: string}} item
 * @param {boolean} weighted
 * @returns {object}
 */
function product(item, weighted) {
  return {
    name: item.name,
    barcode: item.barcode,
    price: weighted ? 2.4 : 1.5,
    basePrice: weighted ? 1.2 : 1,
    stock: 30,
    stockMin: 1,
    weighted,
    category: CATEGORY
  };
}

test.describe('main screen layout', () => {
  test.describe.configure({timeout: 90000});

  let app;
  let window;
  let userData;

  test.beforeAll(async () => {
    test.setTimeout(120000);
    assertDist();
    const launched = await launchApp({shop: shop()});
    app = launched.app;
    window = launched.window;
    userData = launched.userData;
    await window.getByRole('heading', {name: 'Vender'}).waitFor();
  });

  test.afterAll(async () => {
    if (app) {
      await closeApp(app, userData);
    }
  });

  test.beforeEach(async () => {
    await closeSheets(window);
  });

  const screens = [
    {name: 'Vender empty', open: showEmpty},
    {name: 'Vender with 8 lines', open: showEight},
    {name: 'Cobrar dialog', open: showCharge},
    {name: 'Peso dialog', open: showWeight},
    {name: 'Pedidos list', open: showOrders},
    {name: 'Pedidos detail', open: showOrderDetail},
    {name: 'Productos list', open: showProducts},
    {name: 'Productos edit', open: showProductEdit},
    {name: 'Categorías', open: showCategories},
    {name: 'Informes', open: showReports},
    {name: 'Ajustes', open: showSettings},
    {name: 'Plugins', open: showPlugins}
  ];

  screens.forEach(screen => {
    VIEWPORTS.forEach(size => {
      const label = screen.name + ' at ' + size.width + '×' + size.height;
      test(label, async () => {
        await window.setViewportSize(size);
        await screen.open(window);
        await expectSaneLayout(window, label);
      });
    });
  });
});

/**
 * @param {import('@playwright/test').Page} page
 */
async function closeSheets(page) {
  const open = page.locator('[role="dialog"], [role="alertdialog"]');
  if (await open.count() === 0) {
    return;
  }
  await page.keyboard.press('Escape');
  await expect(open).toHaveCount(0);
}

/**
 * @param {import('@playwright/test').Page} page
 */
async function showEmpty(page) {
  await gotoScreen(page, 'Vender');
  await expect(page.getByRole('heading', {name: 'Vender'})).toBeVisible();
  await clearTicket(page);
  await expect(page.locator('.sell-tile', {hasText: LINES[0].name})).toBeVisible();
}

/**
 * @param {import('@playwright/test').Page} page
 */
async function clearTicket(page) {
  const clear = page.getByRole('button', {name: 'Vaciar ticket', exact: true});
  if (!(await clear.isEnabled())) {
    await expect(page.getByText('El ticket está vacío')).toBeVisible();
    return;
  }
  await clear.click();
  await page.getByRole('alertdialog').getByRole('button', {name: 'Vaciar', exact: true}).click();
  await expect(page.getByText('El ticket está vacío')).toBeVisible();
}

/**
 * @param {import('@playwright/test').Page} page
 */
async function showEight(page) {
  await gotoScreen(page, 'Vender');
  await expect(page.getByRole('heading', {name: 'Vender'})).toBeVisible();
  if (await page.locator('.sell-line').count() === LINES.length) {
    return;
  }
  await clearTicket(page);
  for (let index = 0; index < LINES.length; index += 1) {
    await scanBarcode(page, LINES[index].barcode);
    await expect(page.locator('.sell-line')).toHaveCount(index + 1);
  }
}

/**
 * @param {import('@playwright/test').Page} page
 */
async function showCharge(page) {
  await showEight(page);
  await page.getByRole('button', {name: /^Cobrar /}).click();
  await expect(page.getByRole('dialog').getByRole('heading', {name: /Cobrar/})).toBeVisible();
}

/**
 * @param {import('@playwright/test').Page} page
 */
async function showWeight(page) {
  await showEmpty(page);
  await scanBarcode(page, WEIGHED.barcode);
  await expect(page.getByRole('dialog').getByRole('heading', {name: 'Peso (kg)'})).toBeVisible();
}

/**
 * @param {import('@playwright/test').Page} page
 */
async function showOrders(page) {
  await gotoScreen(page, 'Pedidos');
  await expect(page.getByRole('heading', {name: 'Pedidos'})).toBeVisible();
  await expect(page.locator('.orders-row')).toHaveCount(1);
}

/**
 * @param {import('@playwright/test').Page} page
 */
async function showOrderDetail(page) {
  await showOrders(page);
  await page.locator('.orders-row').first().click();
  await expect(page.getByText('Factura simplificada')).toBeVisible();
}

/**
 * @param {import('@playwright/test').Page} page
 */
async function showProducts(page) {
  await gotoScreen(page, 'Productos');
  await expect(page.getByRole('heading', {name: 'Productos', exact: true})).toBeVisible();
  await expect(productRow(page, LINES[0].name)).toBeVisible();
}

/**
 * @param {import('@playwright/test').Page} page
 */
async function showProductEdit(page) {
  await showProducts(page);
  await productRow(page, LINES[0].name).getByRole('button', {name: 'Editar'}).click();
  await expect(page.getByRole('dialog').getByRole('heading', {name: 'Editar producto'})).toBeVisible();
}

/**
 * @param {import('@playwright/test').Page} page
 */
async function showCategories(page) {
  await gotoScreen(page, 'Categorías');
  await expect(page.getByRole('heading', {name: 'Categorías', exact: true})).toBeVisible();
  await expect(page.locator('.category-card-name', {hasText: CATEGORY})).toBeVisible();
}

/**
 * @param {import('@playwright/test').Page} page
 */
async function showReports(page) {
  await gotoScreen(page, 'Informes');
  await expect(page.getByRole('heading', {name: 'Resumen', exact: true})).toBeVisible();
  await expect(page.locator('.report-body')).toBeVisible();
}

/**
 * @param {import('@playwright/test').Page} page
 */
async function showSettings(page) {
  await gotoScreen(page, 'Ajustes');
  await expect(page.getByRole('heading', {name: 'Ajustes'})).toBeVisible();
  await expect(page.getByRole('heading', {name: 'Comercio'})).toBeVisible();
}

/**
 * @param {import('@playwright/test').Page} page
 */
async function showPlugins(page) {
  await gotoScreen(page, 'Plugins');
  await expect(page.getByRole('heading', {name: 'Plugins'})).toBeVisible();
  await expect(page.getByText('No plugins are installed.')).toBeVisible();
}
