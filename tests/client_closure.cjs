'use strict';
// Exercise the shipping JS + compiled WASM. Every API response/effect is fictional.
const assert = require('node:assert/strict');
const {join} = require('node:path');
const {chromium} = require('playwright-core');
const origin = 'http://127.0.0.1:32178';
const assets = new Map([
  ['/', 'web/index.html'], ['/favicon.svg','web/favicon.svg'], ['/client.wasm','web/client.wasm'],
  ...['app.js','client.js','style.css'].map(name=>['/'+name,'web/'+name]),
  ...['ui.js','ui.css','search.js','search.css'].map(name=>['/hemocore/'+name,'hemocore/'+name])
]);
const entry = (name,size) => ({name,path:`Example/${name}`,dir:false,writable:true,size});
const rows = [entry('a.txt',1536),entry('A.txt',2),entry('Å.txt',3),entry('z10.txt',4),entry('z2.txt',5),
  entry('gone.txt',6),entry('bundle.zip',7),entry('bad.png',8),entry('bad.md',9),entry('guide.md',10)];
const root = {...entry('Folder',null),dir:true};
const deferred = () => { let resolve; const promise=new Promise(done=>resolve=done); return {promise,resolve}; };

async function exercise(browser, locale) {
  const context=await browser.newContext({locale, serviceWorkers:'block'});
  const errors=[], writes=[], compares=[], outside=[];
  let listCount=0, inspected=0, snapshot=[...rows,root];
  const poll=deferred();
  try {
    await context.addInitScript(()=>{
      const instantiate=WebAssembly.instantiateStreaming;
      window.filesOps=[];
      WebAssembly.instantiateStreaming=async function(source){
        const response=await source;
        const result=await instantiate.call(this,response);
        if(!response.url.endsWith('/client.wasm')) return result;
        const actual=result.instance.exports;
        const exports={...actual,files_call(op,src,len,out,cap){
          // Invoke the real reducer at cap 1 and then with room for the reply.
          // Signal that underallocation to the untouched host retry loop.
          const short=op===24 && cap===4096;
          const n=actual.files_call(op,src,len,out,short ? 1 : cap);
          window.filesOps.push([op,cap,n]);
          return short && n>1 ? Math.max(n,4097) : n;
        }};
        return {instance:{exports}};
      };
    });
    await context.route('**/*',async route=>{
      const req=route.request(), url=new URL(req.url());
      if(url.origin!==origin) { outside.push(req.url()); return route.abort(); }
      const asset=assets.get(url.pathname);
      if(asset) return route.fulfill({path:join(__dirname,'..',asset),...(url.pathname==='/client.wasm'?{contentType:'application/wasm'}:{})});
      if(url.pathname==='/api/volumes') return route.fulfill({json:{open:true,volumes:[{name:'Example'}]}});
      if(url.pathname==='/api/list') {
        listCount++;
        if(listCount===2) {
          await poll.promise;
          return route.fulfill({json:{writable:true,pending:true,entries:[...snapshot].reverse().map(e=>e===root?{...e,size:2048,partial:true}:e)}});
        }
        return route.fulfill({json:{writable:true,pending:listCount===1,entries:snapshot}});
      }
      if(url.pathname==='/api/diff') {
        compares.push([url.searchParams.get('path'),url.searchParams.get('other')]);
        return route.fulfill({json:{same:true,hunks:[]}});
      }
      if(url.pathname==='/api/inspect') {
        inspected++;
        return route.fulfill({json:{entries:[{dir:true,path:'Docs',size:0},{dir:false,path:'Docs/café.txt',size:1536},{dir:false,path:'other.txt',size:'unknown'}]}});
      }
      if(url.pathname==='/api/preview') return route.fulfill({contentType:'image/svg+xml',body:'<svg/>'});
      if(url.pathname==='/api/view') {
        const html=url.searchParams.get('path')==='Example/guide.md'
          ? '<p><a href="#repeat">First</a> <a href="#repeat-1">Second</a></p><blockquote><h2>Repeat</h2></blockquote><h2>Repeat</h2>'
          : 123;
        return route.fulfill({json:{kind:'markdown',html}});
      }
      if(req.method()==='POST' && url.pathname==='/api/delete') {
        const data=req.postDataJSON(); writes.push(data);
        snapshot=snapshot.filter(e=>e.path!==data.path);
        return route.fulfill({status:204});
      }
      errors.push(`${req.method()} ${req.url()}`);
      return route.abort();
    });
    const page=await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror',error=>errors.push(error.message));
    const check=name=>page.getByRole('checkbox',{name:`Select Example/${name}`,exact:true});
    const close=()=>page.getByRole('button',{name:'Close',exact:true}).click();
    const names=()=>page.locator('tbody .name bdi').allTextContents();
    const status=text=>page.locator('#viewStatus').getByText(text,{exact:true}).waitFor();
    await page.goto(origin);
    await check('gone.txt').waitFor();
    const expected=locale==='sv-SE' ? ['Folder','a.txt','A.txt','bad.md','bad.png','bundle.zip','gone.txt','guide.md','z2.txt','z10.txt','Å.txt']
      : ['Folder','a.txt','A.txt','Å.txt','bad.md','bad.png','bundle.zip','gone.txt','guide.md','z2.txt','z10.txt'];
    assert.deepEqual(await names(),expected);
    await check('a.txt').check(); await check('A.txt').check(); await check('gone.txt').check();
    const listRow=page.locator('tbody tr').filter({has:check('a.txt')});
    await listRow.evaluate(tr=>{tr.dataset.original='yes';});
    poll.resolve();
    await page.getByText('2\u00a0KiB…',{exact:true}).waitFor();
    assert.equal(await listRow.getAttribute('data-original'),'yes','same membership updates cells without replacing rows');
    assert.deepEqual(await names(),expected);
    assert(await check('A.txt').isChecked());
    await page.locator('#stats').getByText('Hidden files included',{exact:true}).waitFor();
    snapshot=snapshot.filter(e=>e.name!=='gone.txt');
    await page.locator('#refresh').click();
    await page.locator('#count').getByText('2 selected',{exact:true}).waitFor();
    await page.locator('[data-sort="name"]').click();
    assert.deepEqual((await names()).filter(name=>['a.txt','A.txt'].includes(name)),['a.txt','A.txt']);
    await page.locator('#compare').click();
    await status('Identical text');
    assert.deepEqual(compares,[['Example/a.txt','Example/A.txt']]);
    await close(); await page.locator('#clear').click();
    await check('bundle.zip').check(); await page.locator('#inspect').click();
    const size=locale==='sv-SE'?'1,5\u00a0KiB':'1.5\u00a0KiB';
    await page.locator('#viewBody').getByText(size,{exact:true}).waitFor();
    await page.locator('#viewBody').getByText('—',{exact:true}).waitFor();
    await page.locator('#memberSearch input').fill('café');
    assert.deepEqual(await page.locator('#viewBody div:visible bdi').allTextContents(),['Docs/café.txt']);
    assert.equal(inspected,1,'filter does not fetch');
    await close(); await page.locator('#clear').click();
    await check('bad.png').check(); await page.locator('#preview').click(); await status('Cannot display image.');
    assert.equal(await page.locator('#viewBody img').count(),0);
    await close(); await page.locator('#clear').click();
    await check('guide.md').check(); await page.locator('#preview').click();
    await page.getByRole('button',{name:'First',exact:true}).click();
    assert.equal(await page.evaluate(()=>document.activeElement.parentElement.tagName),'BLOCKQUOTE');
    await page.getByRole('button',{name:'Second',exact:true}).click();
    assert.equal(await page.evaluate(()=>document.activeElement.parentElement.tagName),'ARTICLE');
    await close(); await page.locator('#clear').click();
    await check('bad.md').check(); await page.locator('#preview').click(); await status('Markdown preview is too large.');
    assert.equal(await page.locator('#viewBody article').count(),0);
    await close();
    await page.locator('#delete').click();
    const dialog=page.getByRole('dialog',{name:'Delete'});
    await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
    assert.deepEqual(writes,[]);
    await page.locator('#delete').click();
    await dialog.getByRole('button',{name:'Delete permanently',exact:true}).click();
    await check('bad.md').waitFor({state:'detached'});
    await check('bundle.zip').waitFor();
    assert.deepEqual(writes,[{path:'Example/bad.md',confirm:true}]);
    const ops=await page.evaluate(()=>window.filesOps);
    assert(ops.some(([op])=>op===14),'localized quantity uses the compiled op');
    assert(ops.some(([op,cap,n],i)=>op===24 && cap===4096 && n>1 && ops[i+1]?.[0]===24 && ops[i+1]?.[2]===n),
      'edit actually retried the identical reducer projection');
    assert.deepEqual(outside,[]);
    assert.deepEqual(errors,[]);
    console.log(`${locale}: stable collation, refresh and poll selection, local archive filtering, preview refusals, and one write after ABI retry`);
  } finally {
    poll.resolve();
    await context.close();
  }
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
  try { for(const locale of ['en-US','sv-SE']) await exercise(browser,locale); }
  finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
