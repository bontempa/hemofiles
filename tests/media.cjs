// Invoked only by tests/media.py --browser on its disposable server.
'use strict';
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const [origin, token] = JSON.parse(fs.readFileSync(0,'utf8'));

async function exercise(browser, width) {
  const context = await browser.newContext({viewport:{width,height:840},acceptDownloads:true});
  const page = await context.newPage();
  const errors=[], calls=[];
  page.setDefaultTimeout(6000);
  page.on('pageerror', error=>errors.push(error.message));
  page.on('request', r=>calls.push(new URL(r.url()).pathname));
  const select = name=>page.locator(`tbody tr:has(bdi:text-is("${name}")) label`).click();
  const close = ()=>page.getByRole('button',{name:'Close',exact:true}).click();
  try {
    await page.goto(origin);
    await page.fill('#token',token);
    await page.click('#login button');
    await select('picture.png');
    assert(!calls.includes('/api/preview'));
    await page.click('#preview');
    await page.waitForSelector('#viewBody img');
    await page.locator('#viewBody img').evaluate(img=>img.decode());
    assert.equal(await page.locator('#viewBody img').evaluate(img=>img.naturalWidth),18);
    await page.keyboard.press('Escape');
    await page.click('#clear');
    await select('sample.zip');
    await page.click('#inspect');
    await page.locator('#viewBody').getByText('<img onerror=alert(1)>',{exact:false}).waitFor({timeout:2000});
    assert.equal(await page.locator('#viewBody img').count(),0);
    const filter=page.getByRole('searchbox',{name:'Filter archive members'});
    const visible=page.locator('#viewBody [data-hc-name]:visible');
    const count=page.locator('#memberSearch output');
    await filter.waitFor();
    const before=calls.length;
    await page.keyboard.press('/');
    assert(await filter.evaluate(input=>input===document.activeElement));
    await page.keyboard.type('ONERROR');
    assert.equal(await visible.count(),1);
    assert.equal(await count.textContent(),'1 of 2');
    await page.keyboard.type('missing');
    assert.equal(await visible.count(),0);
    assert.equal(await count.textContent(),'No matches');
    await page.keyboard.press('Escape');
    assert.equal(await filter.inputValue(),'');
    assert.equal(await visible.count(),2);
    await page.keyboard.type('dir/');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    assert.equal(await filter.inputValue(),'');
    assert(await filter.evaluate(input=>input===document.activeElement));
    assert.equal(calls.length,before,'archive filtering should be local');
    assert(await page.locator('#viewer').evaluate(v=>v.scrollWidth<=v.clientWidth));
    await page.keyboard.press('Escape');
    await page.waitForSelector('#memberSearch input',{state:'detached'});
    await page.click('#inspect');
    await filter.waitFor();
    assert.equal(await visible.count(),2);
    await close();
    await page.click('#clear');
    await select('bad.zip');
    await page.click('#inspect');
    await page.getByText(/Unsafe, invalid/).waitFor();
    await close();
    await page.click('#clear');
    await select('first.txt');
    await select('été.bin');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    for(const format of ['zip','tar']) {
      const pending=page.waitForEvent('download');
      await page.click('#'+format);
      const download=await pending;
      assert.equal(download.suggestedFilename(),'selection.'+format);
      const bytes=fs.readFileSync(await download.path());
      assert(bytes.includes(Buffer.from('first.txt')) && bytes.includes(Buffer.from('été.bin')));
      assert(bytes.includes(Buffer.from('hello')));
      await download.delete();
    }
    await page.click('#logout');
    await page.waitForSelector('#login');
    assert.equal(await page.locator('#viewBody').textContent(),'');
    assert.deepEqual(errors,[]);
    console.log(`${width}: opt-in preview, inert archive listing, keyboard filtering, refusal and ZIP/TAR downloads passed`);
  } finally { await context.close(); }
}
async function run() {
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
  try { for(const width of [1366,390]) await exercise(browser,width); }
  finally { await browser.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
