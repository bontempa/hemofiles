// Run through tests/grep.py --browser on a disposable server.
'use strict';
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const [origin, token, path] = JSON.parse(fs.readFileSync(0,'utf8'));

async function exercise(browser,width) {
  const page=await browser.newPage({viewport:{width,height:844}});
  const errors=[];
  page.setDefaultTimeout(6000);
  page.on('pageerror', e=>errors.push(e.message));
  try {
    await page.goto(`${origin}/#${new URLSearchParams({path})}`);
    await page.fill('#token',token);
    await page.click('#login button');
    await page.waitForSelector('tbody bdi');
    assert(!await page.isVisible('#regex'));
    await page.check('#fuzzy');
    await page.check('#inside');
    assert(!await page.isChecked('#fuzzy'));
    await page.fill('#query','hello');
    await page.press('#query','Enter');
    await page.waitForSelector('mark');
    const notes=page.locator('tr:has(bdi:text-is("notes.txt")) mark');
    assert.deepEqual(await notes.allTextContents(),['Hello','hello','HELLO']);
    assert.equal(await page.locator('tbody img').count(),0);
    assert(page.url().includes('mode=text'));
    await page.fill('#query','h.llo');
    await page.check('#regex');
    await page.click('#search button');
    await page.waitForURL(/regex=1/);
    await page.reload();
    await page.waitForSelector('mark');
    assert(await page.isChecked('#regex'));
    assert.equal(await notes.first().textContent(),'Hello');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(process.env.SCREENSHOTS) await page.screenshot({path:`${process.env.SCREENSHOTS}/grep-${width}.png`,fullPage:true});
    await page.check('#fuzzy');
    await page.waitForURL(/fuzzy=1/);
    // The hash changes before the response restores the query and mode.
    await page.locator('#matches', {hasText:'Fuzzy results for “h.llo”'}).waitFor();
    assert(!await page.isVisible('#regex'));
    await page.fill('#query','missing');
    await page.check('#inside');
    const searching=page.waitForRequest(r=>r.url().includes('/api/grep?') && r.url().includes('missing'));
    await page.press('#query','Enter');
    const request=await searching;
    await page.getByText('Searching inside files…').waitFor();
    const aborted=page.waitForEvent('requestfailed', r=>r===request);
    await page.click('#clearSearch');
    await aborted;
    await page.waitForSelector('tbody bdi');
    assert.deepEqual(errors,[]);
    console.log(`${width}: literal, regex, URL restore, highlighting and mode switches passed`);
  } finally { await page.close(); }
}
async function run() {
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
  try { for(const width of [1366,390]) await exercise(browser,width); }
  finally { await browser.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
