// Exercise the shipping Files page with intercepted, synthetic API responses.
'use strict';
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { chromium } = require('playwright-core');

const origin = 'http://127.0.0.1:32180';
const assets = new Map([
  ['/', 'web/index.html'], ['/favicon.svg', 'web/favicon.svg'], ['/app.js', 'web/app.js'], ['/style.css', 'web/style.css'],
  ['/client.js', 'web/client.js'], ['/client.wasm', 'web/client.wasm'],
  ...['ui.css', 'ui.js', 'search.css', 'search.js'].map(name => ['/hemocore/' + name, 'hemocore/' + name])
]);
const MiB = 2 ** 20;
const now = '2025-03-10T14:00:00Z';
const seconds = date => Date.parse(date) / 1000;
const sample = (name, attrs = {}) => ({ name, path: `Example/${name}`, dir: false,
  writable: true, modified: seconds(now), size: MiB, ...attrs });
const initial = [
  sample('Growing', { dir: true, size: 125 * MiB, partial: true }),
  sample('Unreadable', { dir: true, size: 200 * MiB, partial: true }),
  sample('.Dot.txt', { size: MiB - 1 }),
  sample('Boundary.txt', { size: 2 * MiB, modified: seconds('2025-03-04T05:00:00Z') }),
  sample('Old.txt', { modified: seconds('2025-03-04T04:59:59Z'), writable: false }),
  sample('Today.txt'),
  sample('Exact large.txt', { size: 100 * MiB }),
  sample('Frame.png', { size: 100 * MiB - 1 }),
  sample('Unknown date.txt', { modified: null }),
  sample('Unknown size.txt', { size: null })
];
const final = initial.map(e => e.name === 'Growing' ? { ...e, partial: false } : e);

async function run(browser, width, mobile, colorScheme) {
  const context = await browser.newContext({ viewport: { width, height: 844 },
    isMobile: mobile, hasTouch: mobile, colorScheme, locale: 'en-US',
    timezoneId: 'America/New_York', serviceWorkers: 'block' });
  const errors = [], reads = [];
  let polls = 0, moduleReads = 0, releasePoll, blockVolumes, releaseVolumes;
  const finishCounting = new Promise(done => { releasePoll = done; });
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === origin && req.method() === 'GET') {
      const file = assets.get(url.pathname);
      if (url.pathname === '/client.wasm') {
        moduleReads++;
        return route.fulfill({ path: join(__dirname, '..', file), contentType: 'application/wasm' });
      }
      if (file) return route.fulfill({ path: join(__dirname, '..', file) });
      reads.push(url.pathname + url.search);
      if (url.pathname === '/api/volumes') {
        await blockVolumes;
        return route.fulfill({ json: {
          open: true, volumes: [{ name: 'Example', total: 100, used: 60, free: 40 }]
        } });
      }
      if (url.pathname === '/api/list') {
        if (url.searchParams.get('path') === 'Example/Growing') return route.fulfill({ json: { entries: [], writable: true } });
        if (url.searchParams.get('path') === 'Example') {
          if (!polls++) return route.fulfill({ json: { entries: initial, writable: true, pending: true, limited: true, incomplete: true } });
          await finishCounting;
          return route.fulfill({ json: { entries: final, writable: true, limited: true, incomplete: false, truncated: true } });
        }
      }
      if (url.searchParams.get('path') === 'Example') {
        if (url.pathname === '/api/search' && url.searchParams.get('q') === 'txt' && url.searchParams.get('fuzzy') === '1') {
          return route.fulfill({ json: { entries: [final[5], final[4], final[3]], incomplete: true } });
        }
        if (url.pathname === '/api/grep' && url.searchParams.get('q') === 'needle') {
          return route.fulfill({ json: { entries: [], files: 4, skipped: 2, truncated: false } });
        }
      }
    }
    errors.push(`Unexpected ${req.method()} ${req.url()}`);
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.setFixedTime(new Date(now));
  const button = name => page.getByRole('button', { name, exact: true });
  const checkbox = name => page.getByRole('checkbox', { name: `Select Example/${name}`, exact: true });
  const activate = control => mobile ? control.tap() : control.press('Space');
  const toggle = page.locator('#filterToggle');
  const all = page.getByRole('checkbox', { name: 'Select all visible items' });
  const kind = page.getByLabel('Kind', { exact: true }), modified = page.getByLabel('Modified', { exact: true });
  const size = page.getByLabel('Size', { exact: true });
  const names = () => page.locator('tbody bdi').allTextContents();
  const summary = () => page.locator('#refineSummary').textContent();
  const selected = () => page.locator('tbody tr.selected bdi').allTextContents();
  const focused = control => control.evaluate(node => node === document.activeElement);
  const contained = () => page.evaluate(() => {
    const area = document.getElementById('refine').getBoundingClientRect();
    const items = [...document.querySelectorAll('#refine button,#filterPanel select')]
      .map(node => node.getBoundingClientRect()).filter(r => r.width && r.height);
    return document.documentElement.scrollWidth <= innerWidth && items.every((r, i) =>
      r.left >= area.left && r.right <= area.right && r.top >= area.top && r.bottom <= area.bottom &&
      items.slice(i + 1).every(s => Math.min(r.right, s.right) <= Math.max(r.left, s.left) ||
        Math.min(r.bottom, s.bottom) <= Math.max(r.top, s.top)));
  });
  try {
    await page.goto(origin);
    await checkbox('.Dot.txt').waitFor();
    assert.equal(await summary(), '10 items');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert(await button('Upload').isEnabled());
    await activate(toggle);
    assert.deepEqual(await Promise.all([kind, modified, size].map(x => x.inputValue())), ['', '', '']);
    assert(await contained());
    if (!mobile) {
      await page.keyboard.press('Tab');
      assert(await focused(kind));
      await kind.press('ArrowDown');
      assert.deepEqual(await names(), ['Growing', 'Unreadable']);
      await kind.press('Escape');
      assert(await focused(toggle));
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
      await activate(toggle);
    }

    // Size lower bounds must not produce false positives, even when above the threshold.
    await kind.selectOption('folder');
    await size.selectOption('large');
    assert.equal(await summary(), '0 of 10 returned');
    assert.match(await page.locator('#state').innerText(), /No items match these filters.*More items may appear/s);
    assert.match(await page.locator('#stats').innerText(), /Showing up to 1,000 items.*Counting folder sizes.*Incomplete or unknown/s);
    assert.deepEqual(await names(), []);
    assert(await button('Clear filters').isVisible());
    await size.focus();
    releasePoll();
    await checkbox('Growing').waitFor();
    assert(await focused(size));
    assert.deepEqual(await names(), ['Growing']);
    assert(!(await page.locator('#stats').innerText()).includes('Some items could not be read'));

    const readsBefore = reads.length;
    await size.selectOption('');
    await kind.selectOption('');
    await activate(checkbox('Old.txt'));
    await activate(checkbox('Today.txt'));
    assert(await button('Delete').isDisabled());
    await kind.selectOption('document');
    await modified.selectOption('7');
    await size.selectOption('medium');
    assert.deepEqual(await names(), ['Boundary.txt', 'Today.txt']);
    assert.deepEqual(await selected(), ['Today.txt']);
    assert.equal(await summary(), '2 of 10 returned');
    assert(await contained());
    assert(await button('Delete').isEnabled());
    assert(await all.evaluate(input => input.indeterminate));
    await activate(page.locator('[data-sort="size"]'));
    assert.deepEqual(await names(), ['Today.txt', 'Boundary.txt']);
    assert.deepEqual(await selected(), ['Today.txt']);
    assert.equal(await summary(), '2 of 10 returned');
    await activate(button('Invert selection'));
    assert.deepEqual(await selected(), ['Boundary.txt']);
    await activate(all);
    assert.deepEqual(await selected(), ['Today.txt', 'Boundary.txt']);
    assert(await all.isChecked());
    await activate(button('Delete'));
    const dialog = page.getByRole('dialog', { name: 'Delete' });
    assert.equal(await dialog.locator('#detail').textContent(), 'Example/Today.txt\nExample/Boundary.txt');
    await activate(dialog.getByRole('button', { name: 'Cancel' }));
    await activate(button('Clear filters'));
    assert(await focused(toggle));
    assert.equal(await summary(), '10 items');
    assert.deepEqual(await selected(), ['Today.txt', 'Boundary.txt']);
    assert(await all.evaluate(input => input.indeterminate));

    await modified.selectOption('1');
    await size.selectOption('large');
    assert.deepEqual(await names(), ['Growing', 'Exact large.txt']);
    await kind.selectOption('image');
    assert.equal(await summary(), '0 of 10 returned');
    assert(await page.locator('#resetEmpty').isVisible());
    assert(await contained());
    await activate(button('Clear filters'));
    assert.deepEqual(await selected(), []);
    assert.deepEqual(await Promise.all([kind, modified, size].map(x => x.inputValue())), ['', '', '']);
    assert.equal(reads.length, readsBefore, 'changing, sorting, selecting, and clearing filters need no API requests');

    await kind.selectOption('image');
    await activate(button('Refresh'));
    await checkbox('Frame.png').waitFor();
    assert.deepEqual(await names(), ['Frame.png']);
    assert.equal(await kind.inputValue(), 'image');
    await page.locator('#query').fill('txt');
    await page.getByRole('checkbox', { name: 'Fuzzy' }).check();
    await activate(button('Search'));
    await checkbox('Boundary.txt').waitFor();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.deepEqual(await names(), ['Today.txt', 'Old.txt', 'Boundary.txt'], 'default fuzzy rank survives navigation');
    await activate(toggle);
    assert.equal(await kind.inputValue(), '');
    await modified.selectOption('7');
    assert.deepEqual(await names(), ['Today.txt', 'Boundary.txt'], 'filter preserves fuzzy rank');
    assert.match(await page.locator('#stats').innerText(), /Some folders were skipped or changed/);
    assert.equal(await summary(), '2 of 3 returned');
    await page.locator('#query').fill('needle');
    await page.getByRole('checkbox', { name: 'In files' }).check();
    await activate(button('Search'));
    await page.getByText('No matches in searched files', { exact: true }).waitFor();
    assert.match(await page.locator('#stats').innerText(), /2 entries skipped/);
    assert(!(await page.locator('#stats').innerText()).includes('Search limit reached'));
    assert.deepEqual(await names(), []);
    await activate(toggle);
    await kind.selectOption('document');
    assert(await page.getByText('No matches in searched files', { exact: true }).isVisible());
    assert(await button('Clear filters').isVisible());
    await activate(button('Close search'));
    const folder = page.getByRole('link', { name: 'Open Growing', exact: true });
    await folder.waitFor();
    blockVolumes = new Promise(done => { releaseVolumes = done; });
    const browsing = page.waitForRequest(r => r.url() === origin + '/api/volumes');
    await folder.click();
    await browsing;
    const search = page.locator('#query');
    await search.fill('Draft typed while opening');
    releaseVolumes();
    await page.getByText('This folder is empty.', { exact: true }).waitFor();
    assert.equal(await summary(), '0 items');
    assert.equal(await search.inputValue(), 'Draft typed while opening');
    assert.equal(moduleReads, 1, 'production list/refinement uses one WASM instance across navigation');
    assert.deepEqual(errors, []);
    console.log(`${width}px ${colorScheme} ${mobile ? 'touch' : 'keyboard'}: PASS — scoped filters, size/date boundaries, incomplete results, sort/reset selection, grep skips and layout`);
  } finally {
    releasePoll();
    releaseVolumes?.();
    await context.close();
  }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  try {
    await run(browser, 1440, false, 'light');
    await run(browser, 390, true, 'dark');
    await run(browser, 320, true, 'light');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
