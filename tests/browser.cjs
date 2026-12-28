// Run with Node 22+, playwright-core on NODE_PATH, and CHROMIUM set to Chrome's path.
// Optional: SHOTS saves the responsive matrix; SCREENSHOTS points to an existing output directory outside the checkout.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const cwd = join(__dirname, '..');
const host = '127.0.0.1';
const volumes = ['HDD-Storage', 'SSD-Storage', 'eMMC-Storage'];

async function workflow(browser, origin, token, root, width) {
  const mobile = width === 390;
  const context = await browser.newContext({
    viewport: { width, height: mobile ? 844 : 900 }, isMobile: mobile, hasTouch: mobile,
    acceptDownloads: true, serviceWorkers: 'block'
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [], calls = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.origin !== origin) errors.push('unexpected origin');
    calls.push([response.request().method(), url.pathname, response.status()]);
  });
  const click = selector => mobile ? page.tap(selector) : page.click(selector);
  const wait = selector => page.waitForSelector(selector);
  const row = name => `tbody tr:has(bdi:text-is("${name}"))`;
  const select = name => click(row(name) + ' label');
  async function shot(name) {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.env.SCREENSHOTS) await page.screenshot({
      path: join(process.env.SCREENSHOTS, `${name}-${width}.png`), fullPage: true
    });
  }
  async function confirm(op, next, value) {
    if (op) await click('#' + op);
    if (value) await page.fill('#field input', value);
    await click('#accept');
    await page.waitForSelector('dialog', { state: 'hidden' });
    await wait(next);
  }
  try {
    await page.goto(origin);
    await wait('#login');
    await click('#theme');
    assert.equal(await page.getAttribute('html','data-theme'), 'dark');
    await click('#theme');
    assert.equal(await page.getAttribute('html','data-theme'), 'light');
    await page.fill('#token', token);
    await click('#login button');
    await wait('#volumes a');
    const cookie = (await context.cookies(origin + '/api/volumes')).find(c => c.httpOnly && c.sameSite === 'Strict');
    assert(cookie, 'missing private session');
    for (const name of [...volumes.slice(1), volumes[0]]) {
      await click(`#volumes a:has-text("${name}")`);
      await wait(`#crumbs a:text-is("${name}")`);
      await wait('#stats');
    }
    await wait(row('.library'));
    assert.equal(await page.locator('tbody img').count(), 0);
    await shot('browse');
    await click(row('Documents') + ' a.name');
    await wait(row('Field notes.md'));
    await click('#crumbs a:first-of-type');
    await wait(row('Documents'));
    if (!mobile) {
      await page.keyboard.press('/');
      assert(await page.locator('#query').evaluate(node => node === document.activeElement));
    }
    await page.fill('#query', 'FIELD notes');
    await click('#search button');
    await wait(row('Field notes.md'));
    assert.equal(await page.locator('tbody tr').count(), 1);
    await click('#clearSearch');
    await wait(row('Documents'));
    const toggle = page.getByRole('checkbox', {name:'Fuzzy', exact:true});
    assert.equal(await toggle.isChecked(), false);
    const searchResponse = () => page.waitForResponse(r => new URL(r.url()).pathname === '/api/search');
    await page.fill('#query', 'nsk');
    const [literal] = await Promise.all([searchResponse(), click('#search button')]);
    assert(!new URL(literal.url()).searchParams.has('fuzzy'));
    await wait(row('nsk.txt'));
    assert.equal(await page.locator('tbody tr').count(), 1);
    const [fuzzy] = await Promise.all([searchResponse(), mobile ? toggle.tap() : toggle.press('Space')]);
    assert.equal(new URL(fuzzy.url()).searchParams.get('fuzzy'), '1');
    await wait(row('Night sky.jpg'));
    const names = (await fuzzy.json()).entries.map(e => e.name);
    assert.equal(names[0], 'nsk.txt');
    assert(names.includes('A noisy silk.txt'));
    assert.deepEqual(await page.locator('tbody bdi').allTextContents(), names, 'keep API ranking');
    await shot('fuzzy');
    if (!mobile) {
      for (const w of [320,369,370,371,679,680,681,768,940,1100,width]) {
        await page.setViewportSize({width:w,height:900});
        const fits = await page.evaluate(() => {
          const [input, label, button] = ['#query','#search label','#search button']
            .map(selector => document.querySelector(selector).getBoundingClientRect());
          return input.width > 50 && input.right <= label.left && label.right <= button.left &&
            label.height >= 40 && button.right <= innerWidth;
        });
        assert(fits, `search controls collide at ${w}px`);
      }
    }
    await page.reload();
    assert.equal(await page.getAttribute('html','data-theme'), 'light');
    await wait(row('Night sky.jpg'));
    assert(await toggle.isChecked());
    await click('[data-sort=name]');
    assert.equal(await page.locator('tbody bdi').first().textContent(), 'A noisy silk.txt');
    await page.goBack();
    await wait('#matches:text-is("Results for “nsk”")');
    await wait(row('nsk.txt'));
    assert.equal(await toggle.isChecked(), false);
    assert.equal(await page.locator('tbody tr').count(), 1);
    await click('#clearSearch');
    await wait(row('Documents'));
    const folder = 'Transfer ' + width;
    const dir = join(root, volumes[0], folder);
    await confirm('mkdir', row(folder), folder);
    assert(fs.statSync(dir).isDirectory());
    await click(row(folder) + ' a.name');
    await wait('#state:has-text("empty")');
    const name = 'sample + 01.bin', renamed = 'renamed.bin';
    const data = Buffer.concat([Buffer.from([0, 255, 13, 10]), randomBytes(70000)]);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), click('#upload')]);
    await chooser.setFiles({ name, mimeType: 'application/octet-stream', buffer: data });
    await confirm(null, row(name));
    assert.deepEqual(fs.readFileSync(join(dir, name)), data);
    const [download] = await Promise.all([page.waitForEvent('download'), click(row(name) + ' a.link')]);
    assert.deepEqual(fs.readFileSync(await download.path()), data);
    assert.equal(download.suggestedFilename(), name);
    await select(name);
    await confirm('rename', row(renamed), renamed);
    assert(!fs.existsSync(join(dir, name)));
    assert.deepEqual(fs.readFileSync(join(dir, renamed)), data);
    await select(renamed);
    await confirm('copy', '.hc-toast:has-text("Copy complete")', 'SSD-Storage');
    assert.deepEqual(fs.readFileSync(join(root, 'SSD-Storage', renamed)), data);
    await click('#volumes a:has-text("SSD-Storage")');
    await wait('#crumbs a:text-is("SSD-Storage")');
    await select(renamed);
    await confirm('delete', '#state:has-text("empty")');
    assert(!fs.existsSync(join(root, 'SSD-Storage', renamed)));
    await click('#volumes a:has-text("HDD-Storage")');
    await click(row(folder) + ' a.name');
    await select(renamed);
    await click('#delete');
    await shot('confirm');
    await click('#cancel');
    assert(fs.existsSync(join(dir, renamed)));
    await confirm('delete', '#state:has-text("empty")');
    assert(!fs.existsSync(join(dir, renamed)));
    await click('#crumbs a:first-of-type');
    await select(folder);
    assert(await page.isEnabled('#copy'));
    await click('#copy');
    const [sibling] = await Promise.all([context.waitForEvent('page'), click('#browseAgain')]);
    await sibling.waitForSelector(row(folder));
    await sibling.close();
    await confirm(null, '.hc-toast:has-text("Copy complete")', 'eMMC-Storage');
    assert(fs.statSync(join(root,'eMMC-Storage',folder)).isDirectory());
    await select(folder);
    await click('#delete');
    await wait('#hint:has-text("empty folders")');
    await confirm(null, row('Documents'));
    assert(!fs.existsSync(dir));
    await click('#volumes a:has-text("eMMC-Storage")');
    await wait('#crumbs a:text-is("eMMC-Storage")');
    await select(folder);
    await click('#move');
    await wait('#hint:has-text("original stays")');
    await confirm(null, '#notice:has-text("Originals retained")', 'HDD-Storage/Projects');
    const retained=(await page.textContent('#notice')).split('Originals retained: ')[1];
    assert(retained.startsWith('eMMC-Storage/.hf-recovery-'));
    assert(fs.statSync(join(root,retained)).isDirectory());
    assert(fs.statSync(join(root,'HDD-Storage/Projects',folder)).isDirectory());
    assert(!fs.existsSync(join(root,'eMMC-Storage',folder)));
    await click('#logout');
    await wait('#login');
    const replay = await fetch(origin + '/api/volumes', {
      headers: { Cookie: `${cookie.name}=${cookie.value}` }
    });
    assert.equal(replay.status, 401, 'logout must revoke the previous session');
    await page.reload();
    await wait('#login');
    assert.deepEqual(errors, []);
    for (const route of ['login', 'list', 'search', 'mkdir', 'upload', 'move', 'copy', 'delete', 'logout']) {
      assert(calls.some(([, path, code]) => path === '/api/' + route && code >= 200 && code < 300), route);
    }
    console.log(`${width}: PASS — login, volumes, navigation, literal/fuzzy ranking and history, mkdir, binary transfer, rename, copy, cancel, delete, logout`);
  } catch (error) {
    console.error(width, calls.slice(-10), await page.locator('#authError,#error,#notice,#state').allTextContents());
    throw error;
  } finally { await context.close(); }
}

async function responsive(browser, origin, token, disk, theme) {
  const context = await browser.newContext({ colorScheme: theme === 'dark' ? 'light' : 'dark' });
  try {
    await context.addCookies([{name:'hemo_theme', value:theme, url:origin}]);
    const login = await context.request.post(origin + '/api/login', {
      headers: { Origin: origin, 'X-Hemofiles': '1' }, data: { token }
    });
    assert(login.ok());
    const page = await context.newPage(), errors = [];
    const cdp = await context.newCDPSession(page);
    await cdp.send('Accessibility.enable');
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    const row = name => page.locator(`tbody tr:has(bdi:text-is("${name}"))`);
    for (const width of [320,390,680,681,940,1100,1440]) {
      const tag = `${theme}-${width}`;
      async function check(state) {
        const fits = await page.evaluate(() => {
          const header = document.querySelector('.hc-top');
          const parts = [...header.querySelectorAll('.hc-brand,#query,label:not([hidden]),button,#connection')];
          const boxes = parts.map(el => el.getBoundingClientRect());
          return document.documentElement.scrollWidth <= innerWidth &&
            header.offsetHeight === parseInt(getComputedStyle(header).getPropertyValue('--top')) + 1 &&
            boxes.every((a,i) => a.width > 0 && a.left >= 0 && a.right <= innerWidth &&
              boxes.slice(i+1).every(b => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top)) &&
            [...document.querySelectorAll('#actions,dialog[open]')].every(el => el.scrollWidth <= el.clientWidth);
        });
        assert(fits, `${state}-${tag} overflow or collision`);
        assert.deepEqual(errors, [], tag);
        if (process.env.SHOTS && [390,1440].includes(width) && ['browse','selected','preview'].includes(state)) {
          await page.screenshot({path:join(process.env.SHOTS, `${state}-${tag}.png`)});
        }
      }
      const name = 'Atlas.md', renamed = 'Journal.md';
      const story = '# Atlas of the night sky\n\n## Observing notes\n\nThe moon rose behind the pines just after dusk.\n\n- North ridge: clear skies\n- Lake trail: light mist\n- Observatory: open until midnight\n';
      fs.writeFileSync(join(disk,name), story);
      await page.goto('about:blank');
      await page.setViewportSize({width,height:width <= 680 ? 844 : 900});
      await page.goto(origin);
      await row(name).waitFor();
      assert.equal(await page.getAttribute('html','data-theme'), theme);
      await page.waitForSelector('#connection:text-is("Live")');
      await check('browse');
      if (width === 390 || width === 1440) {
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
        const {nodes} = await cdp.send('Accessibility.getFullAXTree');
        const controls = new Map(nodes.filter(n => !n.ignored && n.name?.value).map(n => [n.backendDOMNodeId,n.role.value]));
        const {root} = await cdp.send('DOM.getDocument');
        for (const [selector,role] of [['tbody input','checkbox'],['tbody a','link']]) {
          const {nodeIds} = await cdp.send('DOM.querySelectorAll',{nodeId:root.nodeId,selector});
          assert(nodeIds.length > 0);
          for (const nodeId of nodeIds) {
            const {node} = await cdp.send('DOM.describeNode',{nodeId});
            assert.equal(controls.get(node.backendNodeId),role, `${tag}: missing or unnamed ${role}`);
          }
        }
      }
      await row(name).locator('label').click();
      await page.waitForSelector('tbody tr.selected');
      await page.mouse.move(0,0);
      if (width <= 680) await row(name).evaluate(el => el.scrollIntoView({block:'center'}));
      else await page.evaluate(() => scrollTo(0,0));
      await check('selected');
      await page.click('#preview');
      await page.waitForSelector('#viewBody:has-text("North ridge")');
      await check('preview');
      await page.click('#viewer button');
      await page.click('#rename');
      await page.fill('#field input', renamed);
      await check('rename');
      await page.click('#accept');
      await row(renamed).waitFor();
      assert(!fs.existsSync(join(disk,name)));
      assert.equal(fs.readFileSync(join(disk,renamed),'utf8'), story);
      await row(renamed).locator('label').click();
      await page.click('#delete');
      await check('delete');
      await page.click('#cancel');
      assert(fs.existsSync(join(disk,renamed)));
      await page.click('#delete');
      await page.click('#accept');
      await page.waitForSelector('.hc-toast:has-text("Delete complete")');
      assert(!fs.existsSync(join(disk,renamed)));
      await page.keyboard.press('Control+k');
      assert(await page.locator('#query').evaluate(el => el === document.activeElement));
      await page.keyboard.type('Field notes');
      await page.keyboard.press('Enter');
      await row('Field notes.md').waitFor();
      assert.equal(await page.locator('tbody tr').count(), 1);
      await check('search');
      console.log(`${tag}: PASS — layout, selection, preview, rename, delete cancel/accept, search`);
    }
  } finally { await context.close(); }
}

async function main() {
  const socket = net.createServer();
  socket.listen(0, host);
  await once(socket, 'listening');
  const port = String(socket.address().port);
  const origin = `http://${host}:${port}`;
  const temp = fs.mkdtempSync(join(os.tmpdir(), 'hemofiles-browser-'));
  let browser, child;
  try {
    const root = join(temp, 'root'), key = join(temp, 'key');
    const token = randomBytes(32).toString('hex');
    fs.writeFileSync(key, token + '\n', { mode: 0o600 });
    for (const volume of volumes) fs.mkdirSync(join(root, volume), { recursive: true });
    fs.mkdirSync(join(root, '.hemofiles-index'), {mode:0o700});
    const disk = join(root, volumes[0]);
    for (const folder of ['Documents', 'Photos', 'Music', 'Projects', 'Shared', 'Archives']) {
      fs.mkdirSync(join(disk, folder));
    }
    for (const [name, bytes] of [['Documents/Field notes.md', 2700], ['Photos/Sunset.jpg', 1844000],
      ['Music/Voice memo.wav', 5600000], ['.library', 32], ['Night sky.jpg', 2080000],
      ['nsk.txt', 22], ['A noisy silk.txt', 24], ['Index.md', 1900], ['Walkthrough.mov', 60804000], ['Archive.zip', 8800000]]) {
      fs.writeFileSync(join(disk, name), 'fixture');
      fs.truncateSync(join(disk, name), bytes);
    }
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM, args:['--force-renderer-accessibility=complete'] });
    await new Promise(resolve => socket.close(resolve));
    child = spawn('./hemofiles', ['--root', root, '--token-file', key, '--port', port, '--persist'],
      { cwd, stdio: ['ignore', 'ignore', 'inherit'] });
    await once(child, 'spawn');
    for (let n = 0; n < 40; ++n) {
      assert.equal(child.exitCode, null, 'server stopped');
      const health = await fetch(origin + '/healthz', { signal: AbortSignal.timeout(1000) }).catch(() => null);
      if (health?.ok && (await health.json()).status === 'ok') break;
      assert(n < 39, 'server not ready');
      await delay(50);
    }
    for (const theme of ['dark','light']) await responsive(browser, origin, token, disk, theme);
    for (const width of [1366, 390]) await workflow(browser, origin, token, root, width);
  } finally {
    if (socket.listening) socket.close();
    if (child?.pid && child.exitCode === null && !child.signalCode) {
      const exited = once(child, 'exit');
      child.kill();
      const timeout = setTimeout(() => child.kill('SIGKILL'), 2000);
      await exited;
      clearTimeout(timeout);
    }
    fs.rmSync(temp, { recursive: true, force: true });
    await browser?.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
