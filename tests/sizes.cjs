// Folder sizes in the page. Same requirements as browser.cjs; SCREENSHOTS is optional.
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

async function main() {
  const socket = net.createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(done => socket.close(done));
  const origin = `http://127.0.0.1:${port}`, token = 'x'.repeat(40);
  const temp = fs.mkdtempSync(join(os.tmpdir(), 'hemofiles-sizes-'));
  let child, browser;
  try {
    const root = join(temp, 'root'), disk = join(root, 'HDD-Storage');
    for (const name of ['HDD-Storage', 'SSD-Storage', 'eMMC-Storage']) fs.mkdirSync(join(root, name), { recursive: true });
    fs.writeFileSync(join(temp, 'key'), token, { mode: 0o600 });
    for (const name of ['Large', 'Links', 'Mixed/closed', 'Only links']) fs.mkdirSync(join(disk, name), { recursive: true });
    for (let i = 0; i < 65000; i++) fs.writeFileSync(join(disk, 'Large', String(i)), i % 100 ? '' : 'x'.repeat(1024));
    fs.writeFileSync(join(disk, 'Links/file'), 'x'.repeat(2048));
    fs.symlinkSync('/etc', join(disk, 'Links/link'));
    fs.symlinkSync('/etc', join(disk, 'Only links/link'));
    fs.writeFileSync(join(disk, 'Mixed/file'), 'x'.repeat(3072));
    fs.chmodSync(join(disk, 'Mixed/closed'), 0);
    child = spawn('./hemofiles', ['--root', root, '--token-file', join(temp, 'key'), '--port', String(port)],
      { cwd: join(__dirname, '..'), stdio: ['ignore', 'ignore', 'inherit'] });
    for (let n = 0; ; n++) {
      if ((await fetch(origin + '/healthz').catch(() => null))?.ok) break;
      assert(n < 100, 'server not ready');
      await delay(50);
    }
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
    for (const width of [1366, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 844 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.setDefaultTimeout(30000);
      await page.goto(origin);
      await page.fill('#token', token);
      await page.click('#login button');
      const cell = name => page.locator(`tbody tr:has(bdi:text-is("${name}")) td:nth-child(5)`);
      await cell('Large').waitFor();
      const first = await cell('Large').textContent();
      assert.match(first, /…$/, 'counting is visible: ' + first);
      if (process.env.SCREENSHOTS) await page.screenshot({ path: join(process.env.SCREENSHOTS, `counting-${width}.png`) });
      await page.click('tbody tr:has(bdi:text-is("Links")) label');
      await page.waitForFunction(() => !document.querySelector('#stats').textContent.includes('Counting'));
      assert.equal(await cell('Large').textContent(), '650\u00a0KiB');
      assert.equal(await cell('Links').textContent(), '2\u00a0KiB');
      assert.equal(await cell('Only links').textContent(), '0\u00a0B');
      assert.equal(await cell('Mixed').textContent(), '≥\u00a03\u00a0KiB');
      assert.equal(await page.locator('tr.selected').count(), 1, 'selection survives');
      assert(!(await page.locator('tbody').textContent()).includes('—'));
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.SCREENSHOTS) await page.screenshot({ path: join(process.env.SCREENSHOTS, `sizes-${width}.png`) });
      await page.goto(origin + '/#path=HDD-Storage%2FOnly+links');
      await page.waitForFunction(() => document.querySelector('#state').textContent.includes('1 protected or linked item not shown'));
      assert.deepEqual(errors, []);
      await page.close();
      fs.renameSync(join(disk, 'Large/1'), join(disk, 'Large/one'));  // next width counts again
      fs.renameSync(join(disk, 'Large/one'), join(disk, 'Large/1'));
    }
    console.log('PASS folder sizes in the page');
  } finally {
    child?.kill();
    await browser?.close();
    fs.chmodSync(join(temp, 'root/HDD-Storage/Mixed/closed'), 0o700);
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
