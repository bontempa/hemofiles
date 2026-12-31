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
    await page.addInitScript(() => {
      const Instance = WebAssembly.Instance;
      window.coreCalls = {theme:0, contains:0};
      window.blobUrls = {created:new Set(), revoked:new Set()};
      const create = URL.createObjectURL, revoke = URL.revokeObjectURL;
      URL.createObjectURL = blob => {
        const url = create.call(URL, blob);
        window.blobUrls.created.add(url);
        return url;
      };
      URL.revokeObjectURL = url => {
        window.blobUrls.revoked.add(url);
        return revoke.call(URL, url);
      };
      WebAssembly.Instance = new Proxy(Instance,{construct(ctor,args){
        const instance = new ctor(...args);
        if (!instance.exports.hc_version) return instance;
        const exports = {...instance.exports};
        for(const [key,name] of [['theme','hc_theme_next'],['contains','hc_contains']]) {
          exports[name] = (...values) => {
            window.coreCalls[key]++;
            return instance.exports[name](...values);
          };
        }
        return {exports};
      }});
    });
    await page.goto(origin);
    await page.fill('#token',token);
    await page.click('#login button');
    const themeBefore=await page.evaluate(()=>window.coreCalls.theme);
    await page.click('#theme');
    assert.equal(await page.getAttribute('html','data-theme'),'dark');
    assert((await page.evaluate(()=>window.coreCalls.theme))>themeBefore);
    await select('picture.png');
    assert(!calls.includes('/api/preview'));
    await page.click('#preview');
    await page.waitForSelector('#viewBody img');
    assert.match(await page.locator('#viewBody img').getAttribute('src'), /^blob:/);
    await page.locator('#viewBody img').evaluate(img=>img.decode());
    assert.equal(await page.locator('#viewBody img').evaluate(img=>img.naturalWidth),18);
    assert.match(await page.locator('#viewStatus').textContent(), /^18 × \d+ pixels$/);
    const blobUrls=await page.evaluate(()=>({created:[...window.blobUrls.created],revoked:[...window.blobUrls.revoked]}));
    assert(blobUrls.created.length>=1,'preview must use an object URL');
    assert(blobUrls.created.every(url=>blobUrls.revoked.includes(url)),'preview object URL must be revoked');
    await page.keyboard.press('Escape');
    await page.click('#clear');
    for (const name of ['picture.tif','picture.tiff','picture.tga']) {
      const before=calls.filter(path=>path==='/api/preview').length;
      await select(name);
      assert.equal(calls.filter(path=>path==='/api/preview').length,before);
      await page.click('#preview');
      const img=page.locator('#viewBody img');
      assert.deepEqual(await img.evaluate(async im=>{
        await im.decode(); return [im.naturalWidth,im.naturalHeight];
      }),[1600,800]);
      await close();
      await page.click('#clear');
    }
    await select('sample.zip');
    await page.click('#inspect');
    await page.locator('#viewBody').getByText('<img onerror=alert(1)>',{exact:false}).waitFor({timeout:2000});
    assert.equal(await page.locator('#viewBody img').count(),0);
    const filter=page.getByRole('searchbox',{name:'Filter archive members'});
    const visible=page.locator('#viewBody [data-hc-name]:visible');
    const count=page.locator('#memberSearch output');
    await filter.waitFor();
    const before=calls.length;
    const matchesBefore=await page.evaluate(()=>window.coreCalls.contains);
    await page.keyboard.press('/');
    assert(await filter.evaluate(input=>input===document.activeElement));
    await page.keyboard.type('ONERROR');
    assert.equal(await visible.count(),1);
    assert.equal(await count.textContent(),'1 of 2');
    assert((await page.evaluate(()=>window.coreCalls.contains))>matchesBefore);
    await filter.dispatchEvent('keydown',{key:'Escape',isComposing:true,bubbles:true,cancelable:true});
    assert.equal(await filter.inputValue(),'ONERROR');
    assert.equal(await visible.count(),1);
    assert(await filter.isVisible(),'Escape during IME keeps the archive dialog open');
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
    let release;
    const hold=new Promise(resolve=>{release=resolve;});
    const archiveRoute='**/api/archive';
    await page.route(archiveRoute,async route=>{ await hold; await route.abort().catch(()=>{}); });
    let canceledDownloads=0;
    const countDownload=()=>canceledDownloads++;
    page.on('download',countDownload);
    const packing=page.waitForRequest(r=>new URL(r.url()).pathname==='/api/archive');
    await page.click('#zip');
    const canceled=await packing;
    const failed=page.waitForEvent('requestfailed',r=>r===canceled);
    try {
      await close();
      assert.match((await failed).failure().errorText,/ABORTED/);
      assert.equal(await page.locator('#viewBody').textContent(),'');
      assert.equal(canceledDownloads,0);
    } finally {
      release();
      await page.unroute(archiveRoute);
      page.off('download',countDownload);
    }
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
