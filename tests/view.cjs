// Invoked by tests/view.py --browser with a disposable server.
'use strict';
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const [origin, token] = JSON.parse(fs.readFileSync(0,'utf8'));

async function exercise(browser,width) {
  const context=await browser.newContext({viewport:{width,height:840},permissions:['clipboard-read','clipboard-write']});
  const page=await context.newPage(), errors=[], external=[];
  page.setDefaultTimeout(8000);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',r=>{ if(new URL(r.url()).origin!==origin) external.push(r.url()); });
  const select=name=>page.locator(`tbody tr:has(bdi:text-is("${name}")) label`).click();
  const close=()=>page.getByRole('button',{name:'Close',exact:true}).click();
  async function check(name) {
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert(await page.locator('#viewer').evaluate(v=>v.scrollWidth<=v.clientWidth));
    if(process.env.SCREENSHOTS) await page.screenshot({path:`${process.env.SCREENSHOTS}/${name}-${width}.png`});
  }
  try {
    await page.goto(origin);
    await page.fill('#token',token);
    await page.click('#login button');
    await select('guide.md');
    let attempts=0;
    await page.route('**/api/view?*',r=>++attempts===1?r.fulfill({status:503,body:'busy'}):r.continue());
    await page.click('#preview');
    await page.waitForSelector('#viewBody h1');
    assert.equal(attempts,2);
    assert.equal(await page.locator('#viewBody script,#viewBody img,#viewBody [onerror]').count(),0);
    assert.equal(await page.locator('#viewBody a[href]').count(),1);
    assert.equal(await page.evaluate(()=>window.pwned),undefined);
    assert.deepEqual(external,[]);
    const route=page.url();
    let navigationReads=0;
    page.on('request',r=>{ if(/\/api\/(?:list|volumes)(?:\?|$)/.test(r.url())) navigationReads++; });
    const jump=page.getByRole('button',{name:'Jump to notes'});
    await jump.focus(); await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(()=>document.activeElement.textContent),'Field Notes');
    assert(await page.locator('#viewBody').evaluate(body=>body.scrollTop>0));
    await page.getByRole('button',{name:'Jump to café'}).click();
    assert.equal(await page.evaluate(()=>document.activeElement.textContent),'Café');
    assert.match(await page.locator('#viewBody article').textContent(), /Missing/);
    assert.equal(await page.getByRole('button',{name:'Missing'}).count(),0);
    assert.equal(await page.getByRole('link',{name:'Missing'}).count(),0);
    assert.equal(page.url(),route);
    assert.equal(navigationReads,0);
    assert(await page.locator('#viewer').isVisible());
    await check('markdown'); await close(); await page.click('#clear');
    // Bypass only the server's sanitization here; keep the shipping WASM and
    // browser reconstruction in the path and exercise their separate boundary.
    await page.unroute('**/api/view?*');
    const raw=`<p><a href="#caf%C3%A9-2" id="forged">Second café</a>
      <a href="#cafe%CC%81">Decomposed</a> <a href="#%F0%90%90%A8-%CE%BF%CF%82">Astral and Greek</a>
      <a href="#%FF">Malformed</a> <a href=" JAVASCRIPT:void(0)">Unsafe</a>
      <a href="HTTPS://example.invalid/" onclick="window.pwned=true">Safe</a></p>
      <script>window.pwned=true</script><img src="https://example.invalid/pixel">
      <svg><foreignObject><h2>Discard subtree</h2></foreignObject></svg>
      <h2>Café</h2><h2>Café-1</h2><h2>CAFÉ</h2><h2>Café</h2><h2>𐐀　ΟΣ</h2>`;
    await page.route('**/api/view?*',r=>r.fulfill({json:{kind:'markdown',html:raw}}));
    await select('guide.md'); await page.click('#preview');
    for(const [button,heading] of [['Second café','CAFÉ'],['Decomposed','Café'],['Astral and Greek','𐐀　ΟΣ']]) {
      await page.getByRole('button',{name:button}).press('Enter');
      assert.equal(await page.evaluate(()=>document.activeElement.textContent),heading);
    }
    assert.equal(await page.locator('#viewBody script,#viewBody img,#viewBody svg,#viewBody [onclick],#viewBody [id]').count(),0);
    assert.equal(await page.locator('#viewBody a[href]').count(),1);
    assert.equal(await page.getByRole('link',{name:'Safe'}).getAttribute('rel'),'noopener noreferrer');
    assert.equal(await page.getByRole('button',{name:'Malformed'}).count(),0);
    assert.equal(page.url(),route);
    assert.deepEqual(external,[]);
    await close(); await page.unroute('**/api/view?*');
    let replies=0;
    await page.route('**/api/view?*',r=>{ replies++; return r.fulfill({status:503,json:{error:'Busy'}}); });
    await page.click('#preview');
    await page.getByText('Busy',{exact:true}).waitFor();
    assert.equal(replies,4,'initial request plus three retries');
    await close(); await page.unroute('**/api/view?*'); await page.click('#clear');
    await select('grid.csv'); await page.click('#preview');
    await page.waitForSelector('#viewBody td:nth-child(4)');
    await check('table'); await close(); await page.click('#clear');
    await select('before.js'); await page.click('#preview');
    await page.waitForSelector('#viewBody .Keyword');
    assert(await page.locator('#viewBody').evaluate(v=>v.scrollWidth>v.clientWidth));
    await check('source'); await close();
    await page.click('#checksum'); await page.waitForSelector('.digest');
    await page.click('#viewBody button'); await page.getByText('Copied',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),await page.textContent('.digest'));
    await check('checksum'); await close();
    await select('after.js'); await page.click('#compare');
    await page.waitForSelector('#viewBody .Addition');
    await check('diff'); await close();
    assert.deepEqual(errors,[]);
    console.log(`${width}: Markdown, retry, table, highlighting, clipboard and comparison passed`);
  } finally { await context.close(); }
}
async function run() {
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
  try { for(const width of [1366,390]) await exercise(browser,width); }
  finally { await browser.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
