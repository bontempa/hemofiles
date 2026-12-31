// NODE_PATH=/path/to/node_modules CHROMIUM=/path/to/chrome node tests/selection.cjs
// Run the shipping web assets in Chromium; intercept all requests with local fixtures.
'use strict';
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { chromium } = require('playwright-core');

const origin = 'http://127.0.0.1:32179';
const assets = new Map([
  ['/', 'web/index.html'], ['/favicon.svg', 'web/favicon.svg'], ['/app.js', 'web/app.js'], ['/style.css', 'web/style.css'],
  ['/client.js', 'web/client.js'], ['/client.wasm', 'web/client.wasm'],
  ...['ui.css', 'ui.js', 'search.css', 'search.js'].map(name => ['/hemocore/' + name, 'hemocore/' + name])
]);
const path = name => `Example/${name}`;
const entry = (name, dir = false, writable = true) => ({ name, path: path(name), dir, writable, size: 4 });
const keep = 'Draft B.txt', removed = ['Draft A.txt', 'Draft C.txt'];
const initial = [entry('Archive', true), entry('.index.txt'), ...removed.map(name => entry(name)),
  entry(keep), entry('Locked.txt', false, false)];

async function selection(browser, width, mobile) {
  const context = await browser.newContext({
    viewport: { width, height: 844 }, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block'
  });
  const errors = [], writes = [];
  let entries = [...initial];
  await context.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === origin) {
      if (req.method() === 'GET') {
        const file = assets.get(url.pathname);
        if (url.pathname === '/client.wasm') return route.fulfill({ path: join(__dirname, '..', file), contentType: 'application/wasm' });
        if (file) return route.fulfill({ path: join(__dirname, '..', file) });
        if (url.pathname === '/api/volumes') return route.fulfill({ json: {
          open: true, volumes: [{ name: 'Example', total: 100, used: 60, free: 40 }]
        } });
        if (url.searchParams.get('path') === 'Example') {
          if (url.pathname === '/api/list') return route.fulfill({ json: { entries, writable: true, omitted: 1 } });
          if (url.pathname === '/api/search' && url.searchParams.get('q') === 'Draft') {
            return route.fulfill({ json: { entries: entries.filter(e => e.name.startsWith('Draft')), truncated: true } });
          }
        }
      }
      if (req.method() === 'POST' && url.pathname === '/api/delete') {
        const payload = req.postDataJSON();
        writes.push(payload);
        entries = entries.filter(e => e.path !== payload.path);
        return route.fulfill({ status: 204 });
      }
    }
    errors.push(`Unexpected ${req.method()} ${req.url()}`);
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const all = page.getByRole('checkbox', { name: 'Select all visible items' });
  const checkbox = name => page.getByRole('checkbox', { name: 'Select ' + path(name), exact: true });
  const activate = control => mobile ? control.tap() : control.press('Space');
  const invert = button('Invert selection');
  const count = () => page.locator('#count').textContent();
  async function selected(names) {
    const expected = names.map(path).sort();
    assert.deepEqual((await page.locator('tbody input:checked').evaluateAll(inputs =>
      inputs.map(input => input.closest('tr').dataset.path))).sort(), expected);
    assert.deepEqual((await page.locator('tbody tr.selected').evaluateAll(rows => rows.map(row => row.dataset.path))).sort(), expected);
  }
  try {
    await page.goto(origin);
    await page.getByText(/1 protected or linked item not shown/).waitFor();
    await checkbox('Locked.txt').waitFor();
    assert.equal(await invert.count(), 0);
    await activate(checkbox('Archive'));
    await activate(checkbox('Locked.txt'));
    assert.equal(await count(), '2 selected · Read-only');
    assert(await button('Delete').isDisabled());
    await activate(invert);
    await selected(['.index.txt', keep, ...removed]);
    assert.equal(await count(), '4 selected');
    assert.equal(await all.evaluate(input => input.indeterminate), true);
    assert(await button('Delete').isEnabled());
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert(await invert.evaluate(node => node === document.activeElement));
    await activate(invert);
    await selected(['Archive', 'Locked.txt']);
    assert(await button('Delete').isDisabled());
    await activate(all);
    assert(await all.isChecked());
    await activate(invert);
    await selected([]);
    assert.equal(await invert.count(), 0);
    assert(await all.evaluate(node => node === document.activeElement && !node.checked && !node.indeterminate));
    assert.deepEqual(writes, []);

    await activate(checkbox('Locked.txt'));
    await page.locator('#query').fill('Draft');
    await activate(button('Search'));
    await page.getByText('Results for “Draft”', { exact: true }).waitFor();
    await checkbox(keep).waitFor();
    await page.getByText(/Some folders were skipped or changed/).waitFor();
    assert.equal(await page.locator('tbody tr').count(), 3);
    await selected([]);
    await activate(checkbox(keep));
    await activate(page.locator('[data-sort="name"]'));
    await activate(invert);
    await selected(removed);
    await activate(button('Delete'));
    const dialog = page.getByRole('dialog', { name: 'Delete' });
    assert.equal(await dialog.locator('#detail').textContent(), [...removed].reverse().map(path).join('\n'));
    await activate(dialog.getByRole('button', { name: 'Cancel' }));
    assert.deepEqual(writes, []);
    await selected(removed);
    await activate(button('Delete'));
    await activate(dialog.getByRole('button', { name: 'Delete permanently' }));
    await checkbox(removed[0]).waitFor({ state: 'hidden' });
    await checkbox(keep).waitFor();
    assert.equal(await page.locator('tbody tr').count(), 1);
    await selected([]);
    assert.deepEqual(writes, [...removed].reverse().map(name => ({ path: path(name), confirm: true })));
    assert.deepEqual(entries.map(e => e.name), ['Archive', '.index.txt', keep, 'Locked.txt']);
    assert.deepEqual(errors, []);
    console.log(`${width}px ${mobile ? 'touch' : 'keyboard'}: PASS — invert, read-only guards, search scope, confirmed targets and focus`);
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  try {
    await selection(browser, 1100, false);
    await selection(browser, 390, true);
    await selection(browser, 320, true);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
