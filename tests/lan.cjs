// Called by lan.py inside its isolated client network namespace only.
'use strict';
const fs = require('node:fs');
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
async function main() {
  const [net,credentials] = JSON.parse(fs.readFileSync(0,'utf8'));
  assert.equal(fs.readlinkSync('/proc/self/ns/net'),net);
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM,args:['--no-proxy-server']});
  try {
    const context = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror',e=>errors.push(e.name));
    page.setDefaultTimeout(10000);
    await page.goto('http://10.20.4.10:8085/');
    if (!credentials) {
      await page.waitForSelector('#volumes a');
      assert.equal(await page.locator('#volumes a').count(),3);
      assert(await page.isHidden('#login') && await page.isHidden('#logout'));
      await page.tap('#mkdir');
      await page.fill('#field input','open');
      await page.tap('#accept');
      await page.waitForSelector('tbody bdi:text-is("open")');
      assert.equal((await context.cookies()).length,0);
      assert.deepEqual(errors,[]);
      console.log('Mobile Chromium: opens without sign-in, three roots, create folder passed');
      return;
    }
    await page.waitForSelector('#username');
    assert(await page.isHidden('#token'));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.fill('#username',credentials.username);
    await page.fill('#password',credentials.password);
    await page.tap('#login button');
    await page.waitForSelector('#volumes a');
    assert.equal(await page.locator('#volumes a').count(),3);
    assert.equal(await page.inputValue('#password'),'');
    await page.tap('#mkdir');
    await page.fill('#field input','mobile');
    await page.tap('#accept');
    await page.waitForSelector('tbody bdi:text-is("mobile")');
    await page.tap('#logout');
    await page.waitForSelector('#username');
    assert.equal((await context.cookies()).filter(c=>c.name==='hemofiles').length,0);
    assert.deepEqual(errors,[]);
    console.log('Mobile Chromium: username/password, three roots, create folder, logout passed');
  } finally { await browser.close(); }
}
main().catch(()=>{console.error('LAN browser workflow failed');process.exitCode=1;});
