import { mountSearch } from '/hemocore/search.js';
import { files as client, clientReady, loadClient } from '/client.js';
const $ = selector => document.querySelector(selector);
const {el,icon}=Hemo;
Object.assign(Hemo.shapes, {
  document:'M5 2h9l5 5v15H5ZM9 12h6m-6 4h5',
  image:'M3 3h18v18H3ZM3 16l5-5 5 5 3-3 5 5M15 8h1', video:'M2 5h14v14H2ZM16 10l6-4v12l-6-4',
  audio:'M9 17V5l11-2v13M9 17a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0M20 16a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0',
  archive:'M2 4h20v5H2Zm2 5v12h16V9m-11 4h6', filter:'M4 6h16M7 12h10m-7 6h4'
});
for (const node of document.querySelectorAll('[data-icon]')) node.prepend(icon(node.dataset.icon));
Hemo.tool($('#refresh'),'refresh','Refresh');
Hemo.tool($('#logout'),'logout','Sign out');
Hemo.tool($('#clear'),'close','Clear selection');
Hemo.tool($('#search button'),'go','Search');
Hemo.theme($('#theme'));
const dialog = $('dialog'), field = $('#field input'), selected = new Set();
const dates = new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'});
const numbers = new Intl.NumberFormat(undefined,{maximumFractionDigits:1});
const counts = new Intl.NumberFormat();
const collator = new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
const filterToggle=$('#filterToggle'), filterPanel=$('#filterPanel');
const filters=[$('#filterKind'),$('#filterDate'),$('#filterSize')];
let fuzzy=false, ranked=false, inside=false, regex=false, controller;
let path='', query='', entries=[], sort='name', reverse=false, request=0, busy=false;
let listStatus={};
let visibleEntries=[];
const renderedEntries=new WeakMap();
let listRoute='';
let phase='cold', accountForm, sessionEpoch=0;
let editState, editGuard=false, transferRequest, operation, uploadFiles;
const composition=new WeakSet();
for(const input of [$('#query'),field]) {
  input.addEventListener('compositionstart',()=>composition.add(input));
  input.addEventListener('compositionend',()=>composition.delete(input));
}
const composing=event=>event.isComposing || event.keyCode===229 || composition.has(event.target);
const url = p => '#'+new URLSearchParams({path:p});
const fragment = intent => '#'+new URLSearchParams(intent.fragment);
const quantity = view => view.unit ? view.prefix+numbers.format(view.number)+'\u00a0'+view.unit+view.suffix : view.text;
const byteAmounts = sizes => client.quantities(sizes.map(n=>Number.isFinite(n) ? n : null));
function projectListing(order,displayed_paths) {
  const [kind,days,band]=filters.map(control=>control.value);
  const day=new Date(), year=day.getFullYear(), month=day.getMonth(), date=day.getDate();
  // Intl.Collator has no key API. Return its stable order and equivalence
  // observations; Blood assigns weights and applies the actual row ordering.
  const compare=(a,b)=>collator.compare(entries[a].name,entries[b].name);
  const collation=order==='name' ? entries.map((_,i)=>i).sort(compare)
    .map((index,i,sorted)=>({index,equivalent:i>0 && compare(index,sorted[i-1])===0})) : [];
  // Marshal paths as snapshot slots; len is the sentinel for a missing row.
  const indices=selected.size || displayed_paths ? new Map(entries.map((entry,i)=>[entry.path,i])) : null;
  const slot=path=>indices.get(path) ?? entries.length;
  return client.listing({
    rows:entries.map(({name,dir,writable,partial,modified,size,path})=>({
      name,path,dir,writable,partial,modified:modified??null,size:size??null
    })), collation,displayed_rows:displayed_paths?.map(slot),selected_rows:[...selected].map(slot),kind,days,band,
    from:days ? new Date(year,month,date-Number(days)+1).getTime()/1000 : 0,
    until:new Date(year,month,date+1).getTime()/1000,
    sort:order,reverse,...listStatus,query:!!query,inside
  });
}
function showFilters(open) {
  filterPanel.hidden=!open;
  filterToggle.setAttribute('aria-expanded',String(open));
}
function resetFilters() {
  for(const control of filters) control.value='';
}
function showEmptyReset(show) {
  const empty=$('#filterEmpty');
  if(!show && empty.contains(document.activeElement)) filterToggle.focus();
  empty.hidden=!show;
}
function notice(text='', folders=[]) {
  const box=$('#notice');
  box.hidden=!text;
  box.textContent=text;
  for(const folder of folders) {
    const link=el('a',folder);
    link.href=url(folder);
    box.append(' · ',link);
  }
}
function signIn(message='') { transitionSession('expire',{reason:message}); }
function clearSession(message,handoff) {
  sessionEpoch++;
  request++; controller?.abort();
  viewer.close();
  const transfer=transferRequest;
  editEvent('reset');
  transfer?.abort();
  $('#workspace').hidden=$('#search').hidden=$('#refresh').hidden=$('#logout').hidden=$('#connection').hidden=true;
  $('#login').hidden=false;
  $('#resume').hidden=!handoff;
  $('#login button[type="submit"]').hidden=handoff;
  $('#localLogin').hidden=handoff || !accountForm;
  $('#tokenLogin').hidden=handoff || accountForm;
  $('#authError').textContent=message;
  entries=visibleEntries=[]; selected.clear(); path=query=$('#query').value='';
  listRoute=''; listStatus={};
  resetFilters(); showFilters(false);
  fuzzy=ranked=inside=regex=false; searchMode(client.controls({event:'mode'}));
  for (const node of document.querySelectorAll('tbody,#volumes,#crumbs,#detail,#error,#matches,#summary,#stats,#notice,#state')) node.replaceChildren();
  $('#browseAgain').removeAttribute('href');
  $('#username').value=$('#password').value=$('#token').value='';
  field.value=''; composition.delete(field); composition.delete($('#query'));
}
class RequestError extends Error {
  constructor(message,checkPaths=false) { super(message); this.checkPaths=checkPaths; }
}
function transport(route,data,signal) {
  const raw=data instanceof File;
  return fetch('/api/'+route,{
    cache:'no-store', redirect:'error', signal,
    ...(data ? {method:'POST', headers:{'X-Hemofiles':'1','Content-Type':raw?'application/octet-stream':'application/json'},
      body:raw ? data : JSON.stringify(data)} : {})
  });
}
async function api(route,data,signal) {
  const epoch=sessionEpoch;
  const response=await transport(route,data,signal);
  if(epoch!==sessionEpoch || signal?.aborted) throw new DOMException('Request superseded','AbortError');
  const meta={event:'response',route,status:response.status,written:!!data};
  const intent=client.session(meta);
  if(intent.expired) {
    signIn();
    throw new RequestError('Sign in again.');
  }
  if(intent.binary) return response.blob();
  let payload, decoded=true;
  try { payload=response.status===204 ? {} : await response.json(); }
  catch(error) {
    if(!(error instanceof SyntaxError)) throw error;
    decoded=false;
  }
  if(epoch!==sessionEpoch || signal?.aborted) throw new DOMException('Request superseded','AbortError');
  if(!response.ok || data || !decoded) {
    const outcome=client.session({...meta,parsed:true,decoded,acknowledged:payload?.ok===true,
      reason:typeof payload?.error==='string' ? payload.error : '',check_paths:payload?.checkPaths===true});
    if(outcome.denied) throw new RequestError(outcome.message,outcome.uncertain);
  }
  return payload;
}
function transitionSession(event,data={}) {
  const view=client.session({event,phase,...data});
  phase=view.phase;
  switch(view.command) {
    case 'forget': history.replaceState(null,'',location.pathname); // fall through
    case 'reset': clearSession(view.message,false); break;
    case 'handoff': clearSession(view.message,true); break;
    case 'navigate': location.reload(); break;
    case 'workspace':
      $('#login').hidden=true;
      $('#refresh').hidden=$('#workspace').hidden=$('#search').hidden=false;
      $('#logout').hidden=!view.logout;
      break;
    case 'offline': showOffline(view.message); break;
    case 'login-error': $('#authError').textContent=view.message; $(accountForm?'#password':'#token').focus(); break;
    case 'toast': Hemo.toast(view.message,true); break;
  }
  return view;
}
$('#resume').onclick=()=>transitionSession('resume');
function showOffline(message) {
  $('#workspace').hidden=$('#refresh').hidden=$('#connection').hidden=false;
  Hemo.status($('#connection'),'offline'); state(message,true);
}
async function boot() {
  try { await loadClient(); }
  catch(error) {
    $('#mkdir').disabled=$('#upload').disabled=$('#all').disabled=true;
    for(const b of document.querySelectorAll('[data-sort]')) b.disabled=true;
    for(const id of ['actions','context','refine','stats']) $('#'+id).hidden=true;
    showOffline(error.message+' Refresh to retry.'); return;
  }
  const intent=transitionSession('start',{hostname:location.hostname});
  accountForm=intent.account;
  $('#localLogin').hidden=!accountForm;
  $('#tokenLogin').hidden=accountForm;
  for(const input of [$('#username'),$('#password'),$('#token')]) {
    input.disabled=input.id==='token' ? accountForm : !accountForm;
    input.required=!input.disabled;
  }
  if(intent.command==='probe') await load();
}
$('#login').onsubmit=async event=>{
  event.preventDefault();
  if(transitionSession('login').command!=='login') return;
  sessionEpoch++;
  const button=$('#login button[type="submit"]');
  button.disabled=true; button.textContent='Signing in…';
  try {
    await api('login',accountForm ? {username:$('#username').value,password:$('#password').value} : {token:$('#token').value});
    if(transitionSession('login-ok').command==='probe') await load();
  } catch(error) { transitionSession('login-error',{reason:error.message}); }
  finally { $('#password').value=$('#token').value=''; button.disabled=false; button.textContent='Sign in'; }
};
$('#logout').onclick=async()=>{
  if(transitionSession('logout').command!=='logout') return;
  request++; controller?.abort();
  $('#logout').disabled=true;
  try { await api('logout',{}); transitionSession('logout-ok'); }
  catch(error) { transitionSession('logout-error',{reason:error.message}); }
  finally { $('#logout').disabled=false; }
};
function volumes(model) {
  const nav=$('#volumes'); nav.replaceChildren();
  $('#summary').textContent=model.summary;
  for (const {name,current,percent,free,total,meter_label,usage_text,free_text,total_text} of model.volumes) {
    const link=el('a'); link.href=url(name);
    if(current) link.setAttribute('aria-current','location');
    const known=percent!==null;
    const meter=el('progress'); meter.max=100; meter.value=percent??0;
    meter.setAttribute('aria-label',meter_label); meter.hidden=!known;
    const info=el('small',(known ? quantity(free) : '')+free_text);
    if(total_text) info.append(el('span',total_text+quantity(total),'wide'));
    link.append(icon('storage'),name,el('b',usage_text),meter,info);
    nav.append(link);
  }
}
function breadcrumbs(crumbs) {
  const bar=$('#crumbs'); bar.replaceChildren(icon('storage'));
  crumbs.forEach(({name,path,current},index)=>{
    if(index) bar.append(' / ');
    const a=el('a',name); a.href=url(path);
    if(current) a.setAttribute('aria-current','location');
    bar.append(a);
  });
}
function state(text,failed=false,detail='') {
  const box=$('#state');
  box.className=failed?'hc-note':detail?'hc-empty refine-empty':'hc-empty';
  box.hidden=!text;
  if(box.textContent===text+detail) return;
  box.replaceChildren(...(detail ? [el('strong',text),el('p',detail)] : [text]));
}
function searchMode({names,text,regex:pattern,placeholder}) {
  $('#fuzzy').checked=names;
  $('#inside').checked=text;
  $('#regex').checked=pattern;
  $('#regex').parentNode.hidden=!text;
  $('#query').placeholder=placeholder;
}
const fetchEntries=()=>api(listRoute,null,controller.signal);
function accept(data) {
  const {entries:rows,...facts}=data;
  listStatus=client.listStatus({...facts,query:!!query,inside});
  entries=rows;
}
// The server counts in short slices so it stays responsive. Ask until it is done.
async function follow(id) {
  let failures=0;
  const poll = (event,same_rows=false) => client.poll({event,pending:listStatus.pending,current:id===request,
    hidden:document.hidden,paused:busy || dialog.open,failed:failures,same_rows});
  for(let tick=poll('wait');!tick.stop;tick=poll('wait')) {
    await new Promise(done=>setTimeout(done,tick.delay));
    if(!poll('wake').fetch) continue;
    let data;
    try { data=await fetchEntries(); }
    catch {
      const tick=poll('failure'); failures=tick.failures;
      if(tick.exhausted) {
        listStatus=client.listStatus({omitted:listStatus.omitted,limited:listStatus.limited,skipped:listStatus.skipped,inside,truncated:true});
        render(true);
      }
      continue;
    }
    const reply=poll('reply'); failures=reply.failures;
    if(reply.stop) return;
    if(!reply.accept) continue;
    accept(data);
    const rows=[...$('tbody').rows];
    const model=projectListing('',rows.map(row=>row.dataset.path));
    if(poll('render',model.same_rows).redraw) {
      render(true);
    } else {
      visibleEntries=model.visible.map(i=>entries[i]);
      storeSelection({paths:model.selection.map(i=>entries[i].path)});
      const byPath=new Map(visibleEntries.map((entry,i)=>[entry.path,model.rows[i].amount]));
      for(const r of rows) {
        const amount=byPath.get(r.dataset.path);
        r.cells[4].textContent=quantity(amount); r.cells[4].title=amount.title;
      }
      updateSelection();
      footer(model);
    }
  }
}
async function load(message='', folders=[]) {
  if(busy || !clientReady() || transitionSession('browse').command!=='browse') return;
  controller?.abort(); controller=new AbortController();
  const id=++request;
  const params=new URLSearchParams(location.hash.slice(1));
  const next=params.get('path')||'', q=params.get('q')||'';
  const intentInput={path:next,query:q,match_names:params.get('fuzzy')==='1',match_text:params.get('mode')==='text',regex:params.get('regex')==='1'};
  const intent=client.navigate({...intentInput,old_path:path,old_query:query,old_names:fuzzy,old_text:inside,old_regex:regex});
  searchMode(client.controls({...intent,event:'mode'}));
  if(intent.changing) { storeSelection(selection('clear',[])); resetFilters(); showFilters(false); $('#query').value=q; window.scrollTo(0,0); }
  viewer.close();
  if(dialog.open) editEvent('abandon');
  $('#connection').hidden=false;
  Hemo.status($('#connection'),'connecting');
  for(const button of document.querySelectorAll('[data-sort]')) button.disabled=true;
  $('#mkdir').disabled=$('#upload').disabled=$('#all').disabled=true;
  showEmptyReset(false);
  $('#stats').hidden=$('#actions').hidden=$('#context').hidden=$('#refine').hidden=true;
  $('#files table').hidden=false;
  entries=visibleEntries=[]; $('tbody').replaceChildren(); state(intent.working); notice(message,folders);
  try {
    const result=await api('volumes',null,controller.signal);
    if(id!==request) return;
    transitionSession('volumes',{open:result.open});
    const places=client.places({volumes:result.volumes,path:next,query:q});
    path=places.path; query=q; fuzzy=ranked=intent.names; inside=intent.text; regex=intent.regex;
    volumes(places); breadcrumbs(places.crumbs);
    if(places.error) throw new Error(places.error);
    const resolved=next ? intent : client.navigate({...intentInput,path});
    if(!next) history.replaceState(null,'',fragment(resolved));
    listRoute=`${resolved.route}?${new URLSearchParams(resolved.params)}`;
    $('#context').hidden=!query; $('#matches').textContent=resolved.title;
    state(resolved.working);
    const data=await fetchEntries();
    if(id!==request) return;
    accept(data);
    for(const button of document.querySelectorAll('[data-sort]')) button.disabled=false;
    $('#mkdir').disabled=$('#upload').disabled=!listStatus.create;
    $('#refine').hidden=false;
    render();
    Hemo.status($('#connection'),'live');
    if(listStatus.pending) follow(id);
  } catch(error) {
    if(id!==request) return;
    transitionSession('failed',{reason:error.message});
  }
}
const selection = (event,rows=visibleEntries,target='',checked=false) => client.selection({event,target,checked,selected:[...selected],rows:rows.map(({path,dir,writable,name})=>({path,dir,writable,name:event==='targets' ? name : undefined}))});
function storeSelection(view) {
  selected.clear(); for(const path of view.paths) selected.add(path);
}
function updateSelection(view=selection()) {
  $('#actions').hidden=!view.paths.length; $('#count').textContent=view.label;
  $('#rename').disabled=!view.rename;
  $('#preview').hidden=!view.preview;
  $('#preview').dataset.route=view.preview;
  $('#inspect').hidden=!view.inspect;
  $('#checksum').hidden=!view.checksum;
  $('#compare').hidden=!view.compare;
  $('#zip').disabled=$('#tar').disabled=!view.pack;
  $('#copy').disabled=false;
  $('#all').indeterminate=view.mixed;
  $('#all').checked=view.checked;
  $('#all').disabled=view.empty;
  $('#move').disabled=$('#delete').disabled=view.locked;
}
const viewer=$('#viewer'), viewBody=$('#viewBody'), viewStatus=$('#viewStatus');
let viewing=0, memberFilter, viewRequest;
const imageUrls=new Set();
function releaseImageUrl(href) {
  if(imageUrls.delete(href)) URL.revokeObjectURL(href);
}
function clearViewer() {
  viewRequest?.abort();
  viewRequest=undefined;
  memberFilter?.destroy();
  memberFilter=undefined;
  viewer.querySelectorAll('img[src^="blob:"]').forEach(img=>img.removeAttribute('src'));
  for(const href of [...imageUrls]) releaseImageUrl(href);
  viewBody.replaceChildren();
}
viewer.addEventListener('keydown',event=>{
  if(!memberFilter) return;
  const input=$('#memberSearch input');
  if(client.viewerPlan({event:'key',key:event.key.toLowerCase(),composing:event.isComposing,
    modifier:event.ctrlKey||event.metaKey,in_filter:event.target===input}).focus_filter) {
    event.preventDefault(); input.focus(); input.select();
  }
});
viewer.onclose=()=>{
  if(viewer.open) return;
  viewing++;
  $('#viewName').textContent=viewStatus.textContent='';
  clearViewer();
};
function openViewer(plan) {
  clearViewer();
  const request={id:++viewing, controller:new AbortController()};
  viewRequest=request.controller;
  $('#viewName').textContent=plan.title;
  viewStatus.textContent=plan.status;
  if(!viewer.open) viewer.showModal();
  return request;
}
function viewerCurrent({id,controller}) {
  return id===viewing && viewer.open && !controller.signal.aborted;
}
function retryWait(ms,signal) {
  return new Promise((resolve,reject)=>{
    if(signal.aborted) return reject(signal.reason);
    const abort=()=>{ clearTimeout(timer); reject(signal.reason); };
    const timer=setTimeout(()=>{ signal.removeEventListener('abort',abort); resolve(); },ms);
    signal.addEventListener('abort',abort,{once:true});
  });
}
function imageData(blob,signal) {
  signal.throwIfAborted();
  const plan=client.viewerPlan({event:'image_blob',mime:blob.type,length:blob.size});
  if(!plan.allowed) throw Error(plan.status);
  // Independently enforce the renderer's MIME and allocation limits.
  if(blob.type!=='image/png' || blob.size>16*1024*1024) throw Error('Cannot display image.');
  // Keep the PNG as a blob and hand the viewer an object URL instead of a base64 copy.
  return blob;
}
async function viewerGet(plan,request) {
  const query=new URLSearchParams(plan.params), {signal}=request.controller;
  for(let retry=0;;retry++) {
    const res=await fetch(`/api/${plan.route}?${query}`,{signal,cache:'no-store',redirect:'error'});
    const intent=client.viewerResponse({status:res.status,ok:res.ok,route:plan.route,retry});
    if(intent.delay) {
      await res.body?.cancel();
      await retryWait(intent.delay,signal);
      continue;
    }
    if(intent.expired && viewerCurrent(request)) signIn('Your session expired. Sign in again.');
    if(!res.ok) throw new Error((await res.json()).error || 'Preview unavailable');
    return intent.binary ? imageData(await res.blob(),signal) : res.json();
  }
}
// Keep the browser's reconstruction check independent of both server and WASM.
const markdownTags=new Set('p b i strong em del ul ol li pre code br hr h1 h2 h3 h4 h5 h6 blockquote table thead tbody tr th td a'.split(' '));
const headingTag=/^h[1-6]$/;
const unicodeWord=/[\p{L}\p{N}\p{M}]/u, unicodeSpace=/\s/u;
function headingFacts(node) {
  // Browser Unicode tables (including contextual lowercase and JS whitespace).
  const lower=node.textContent.trim().toLowerCase();
  let categories='';
  for(const c of lower) categories+=unicodeWord.test(c) ? 'w' : unicodeSpace.test(c) ? 's' : '.';
  return {lower,categories};
}
function markdown(html) {
  const string=typeof html==='string', length=string ? html.length : 0;
  const preflight=client.viewerPlan({event:'markdown_input',string,length});
  if(!preflight.allowed) throw Error(preflight.status);
  if(!string || length>8*1024*1024) throw Error('Markdown preview is too large.');
  // Template contents are inert, including resource loads on discarded nodes.
  const parsed=document.createElement('template');
  parsed.innerHTML=html;
  const article=el('article'), headingNodes=new WeakSet(), jumps=[];
  // Walk inert child lists in batches. Only the approved, reconstructed
  // element can schedule another batch; the renderer still bounds the walk.
  const walks=[{nodes:parsed.content.childNodes,parent:article,depth:0,next:0}];
  let cursor=0, count=0;
  while(cursor<walks.length) {
    const batch=[];
    while(cursor<walks.length && batch.length<512) {
      const walk=walks[cursor];
      if(walk.next===walk.nodes.length) { walks[cursor++]=null; continue; }
      const node=walk.nodes[walk.next++];
      const text_node=node.nodeType===Node.TEXT_NODE;
      if(!text_node && (node.namespaceURI!=='http://www.w3.org/1999/xhtml' || !markdownTags.has(node.localName))) continue;
      if(++count>100000) throw Error('Markdown preview is too complex.');
      const tag=node.localName||'', href=tag==='a' ? node.getAttribute('href')||'' : '';
      batch.push({node,parent:walk.parent,depth:walk.depth,tag,href,text_node});
    }
    if(!batch.length) continue;
    const plans=client.markupNodes(batch.map(({tag,href,depth,text_node})=>({tag,href,depth,text_node})));
    for(const [i,{node,parent,tag,href,depth}] of batch.entries()) {
      const plan=plans[i];
      if(plan.text_node && node.nodeType===Node.TEXT_NODE) { parent.append(document.createTextNode(node.textContent)); continue; }
      if(plan.tag!==tag || !markdownTags.has(tag) || node.namespaceURI!=='http://www.w3.org/1999/xhtml') continue;
      const local=tag==='a' && plan.link==='local' && href.startsWith('#');
      const child=el(local ? 'button' : tag);
      if(local) {
        child.type='button'; child.className='section-jump';
        let fragment='';
        try { fragment=decodeURIComponent(href.slice(1)); } catch { /* inert */ }
        jumps.push({child,fragment,decodable:fragment!=='' || href==='#'});
      } else if(tag==='a' && plan.link==='external' && /^(https?:\/\/|mailto:)/i.test(href)) {
        child.href=href; child.rel='noopener noreferrer'; child.target='_blank';
      }
      if(plan.heading && headingTag.test(tag)) { child.tabIndex=-1; headingNodes.add(child); }
      if(plan.leaf || depth>=64) child.textContent=node.textContent;
      else if(node.hasChildNodes()) walks.push({nodes:node.childNodes,parent:child,depth:depth+1,next:0});
      parent.append(child);
    }
  }
  if(jumps.length) {
    // Collision suffixes follow document order, not batch/parse order.
    const headings=[...article.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(node=>headingNodes.has(node));
    const targets=client.headingTargets({headings:headings.map(headingFacts),fragments:jumps.map(v=>v.fragment)});
    for(const [i,{child,decodable}] of jumps.entries()) {
      const heading=decodable ? headings[targets[i]-1] : undefined;
      if(!heading || !article.contains(heading)) { child.replaceWith(...child.childNodes); continue; }
      child.onclick=()=>{
        heading.focus({preventScroll:true}); heading.scrollIntoView({block:'start'});
      };
    }
  }
  viewBody.append(article);
}
function showResult(route,result,file,request) {
  const plan=client.viewerPlan({event:'result',route,kind:result.kind,count:result.entries?.length ?? result.rows?.length ?? result.lines?.length,
    truncated:result.truncated,same:result.same,language:result.language,pages:result.pages,
    directories:result.entries?.map(entry=>entry.dir),size_label:route==='checksum' ? quantity(byteAmounts([result.size])[0]) : ''});
  viewStatus.textContent=plan.status;
  switch(plan.mode) {
    case 'image': {
      const href=URL.createObjectURL(result);
      imageUrls.add(href);
      const release=()=>releaseImageUrl(href);
      const img=el('img'); img.alt=file;
      img.onload=()=>{
        if(viewerCurrent(request)) viewStatus.textContent=client.viewerPlan({event:'image',width:img.naturalWidth,height:img.naturalHeight}).status;
        release();
      };
      img.onerror=()=>{
        if(viewerCurrent(request)) viewStatus.textContent=client.viewerPlan({event:'image_error'}).status;
        release();
      };
      img.src=href; viewBody.append(img);
      break;
    }
    case 'checksum': {
      const digest=el('pre',result.sha256,'digest'), button=el('button','Copy');
      button.onclick=async()=>{
        try { await navigator.clipboard.writeText(result.sha256); if(viewerCurrent(request)) Hemo.toast('Copied'); }
        catch {
          if(!viewerCurrent(request)) return;
          const range=document.createRange(); range.selectNodeContents(digest);
          const selection=getSelection(); selection.removeAllRanges(); selection.addRange(range);
          if(document.execCommand('copy')) Hemo.toast('Copied');
          else button.textContent='Select and copy manually';
        }
      };
      viewBody.append(digest,button);
      break;
    }
    case 'markdown': markdown(result.html); break;
    case 'table': {
      const table=el('table');
      for(const row of result.rows) {
        const tr=el('tr');
        for(const value of row) tr.append(el('td',value));
        table.append(tr);
      }
      viewBody.append(table);
      break;
    }
    case 'archive': {
      const amounts=byteAmounts(result.entries.map(entry=>entry.dir ? null : entry.size));
      for(const [i,entry] of result.entries.entries()) {
        const line=el('div'); line.dataset.hcName=entry.path;
        line.append(el('bdi',entry.path),el('span',plan.members[i]||quantity(amounts[i])));
        viewBody.append(line);
      }
      if(plan.filter) {
        memberFilter=mountSearch($('#memberSearch'),viewBody,plan.filter);
        $('#memberSearch input').addEventListener('input',()=>{viewBody.scrollTop=0;});
      }
      break;
    }
    case 'diff': {
      const code=el('pre','','source');
      const classes=client.sourceClasses(['Info','+','-',' ']);
      const tone=new Map([['+',classes[1]],['-',classes[2]],[' ',classes[3]]]);
      for(const hunk of result.hunks) {
        code.append(el('code',hunk.header,classes[0]));
        for(const [op,text] of hunk.lines) code.append(el('code',op+text,tone.get(op)));
      }
      viewBody.append(code);
      break;
    }
    case 'source': {
      const code=el('pre','','source');
      const labels=[...new Set(result.lines.flatMap(line=>line.map(([tone])=>tone)))];
      const classes=client.sourceClasses(labels), classOf=new Map(labels.map((label,i)=>[label,classes[i]]));
      for(const runs of result.lines) {
        const line=el('code','','numbered');
        for(const [tone,text] of runs) line.append(el('span',text,classOf.get(tone)));
        code.append(line);
      }
      viewBody.append(code);
      break;
    }
    default: throw Error('Preview unavailable');
  }
}
async function showFile(route) {
  const paths=[...selected], [file,other]=paths;
  const plan=client.viewerPlan({event:'start',route,file,other,paths});
  if(!plan.mode) return;
  const request=openViewer(plan);
  try {
    if(plan.mode==='pack') {
      const blob=await api(plan.route,{format:plan.format,paths:plan.paths},request.controller.signal);
      if(!viewerCurrent(request)) return;
      const href=URL.createObjectURL(blob), link=el('a');
      try { link.href=href; link.download=plan.download; link.click(); }
      finally { setTimeout(()=>URL.revokeObjectURL(href),plan.revoke_ms); }
      viewer.close();
    } else {
      const result=await viewerGet(plan,request);
      if(viewerCurrent(request)) showResult(plan.route,result,file,request);
    }
  } catch(error) { if(viewerCurrent(request)) viewStatus.textContent=error.message; }
}
$('#preview').onclick=()=>showFile($('#preview').dataset.route);
for(const route of ['checksum','diff','inspect','zip','tar']) $('#'+(route==='diff'?'compare':route)).onclick=()=>showFile(route);
function excerpts(cell,entry) {
  const plan=client.excerptPlan({matches:entry.matches,more:entry.more});
  for(const [line,before,mark,after] of plan.lines) {
    const snippet=el('div','','snippet'), code=el('code',before);
    code.append(el('mark',mark),after);
    snippet.append(el('span',line),code);
    cell.append(snippet);
  }
  if(plan.more) cell.append(el('small',plan.more));
}
function row(entry,type,date,view) {
  const tr=el('tr'), check=el('input'), label=el('label');
  check.type='checkbox'; check.checked=selected.has(entry.path);
  check.setAttribute('aria-label','Select '+entry.path);
  tr.classList.toggle('selected',check.checked);
  check.onchange=()=>{
    const next=selection('row',visibleEntries,entry.path,check.checked);
    storeSelection(next);
    check.checked=selected.has(entry.path);
    tr.classList.toggle('selected',check.checked); updateSelection(next);
  };
  label.append(check);
  const name=el('a','','name '+type), title=el('span');
  title.append(el('bdi',entry.name));
  if(view.parent) title.append(el('small',view.parent));
  if(view.read_only) title.append(el('small',view.read_only));
  title.append(el('small',date,'compact'));
  name.title=entry.path; name.append(icon(type),title);
  let action;
  if(entry.dir) {
    name.href=url(entry.path); action=el('a','','link'); action.href=name.href;
    action.append(icon('go')); Hemo.label(action,view.action_label);
  } else {
    name.href='/api/download?path='+encodeURIComponent(entry.path); name.download=entry.name;
    action=el('a','','link'); action.href=name.href; action.download=entry.name;
    action.append(icon('download')); Hemo.label(action,view.action_label);
    name.setAttribute('aria-label',action.title);
  }
  for(const value of [label,name,view.kind_label,date,quantity(view.amount),action]) {
    const cell=el('td'); cell.append(value); tr.append(cell);
  }
  tr.cells[4].title=view.amount.title;
  tr.dataset.path=entry.path;
  if(entry.matches) excerpts(tr.cells[1],entry);
  renderedEntries.set(tr,entry);
  return tr;
}
function render(restoreFocus=false,reorderOnly=false) {
  const focus=restoreFocus ? document.activeElement : null;
  const focusedRow=focus?.closest('tbody tr');
  const spot=focusedRow ? [...focusedRow.querySelectorAll('a,input')].indexOf(focus) : -1;
  const control=client.controls({sort,reverse,ranked});
  for(const button of document.querySelectorAll('[data-sort]')) {
    button.parentNode.removeAttribute('aria-sort');
    if(control.aria_sort && button.dataset.sort===control.sort) button.parentNode.setAttribute('aria-sort',control.aria_sort);
  }
  const model=projectListing(ranked?'':sort), snapshot=entries;
  entries=model.order.map(i=>snapshot[i]);
  visibleEntries=model.visible.map(i=>snapshot[i]);
  storeSelection({paths:model.selection.map(i=>snapshot[i].path)});
  const body=$('tbody');
  // A sort normally changes only order, not the row snapshot. Keep the live
  // controls and their accessibility nodes rather than rebuilding the table.
  const existing=reorderOnly && new Map([...body.rows].map(tr=>[renderedEntries.get(tr),tr]));
  if(existing && existing.size===visibleEntries.length && visibleEntries.every(entry=>existing.has(entry))) {
    let next=body.firstElementChild;
    for(const entry of visibleEntries) {
      const tr=existing.get(entry);
      if(tr===next) next=next.nextElementSibling;
      else if(body.moveBefore) body.moveBefore(tr,next);
      else body.insertBefore(tr,next);
    }
  } else {
    const dateLabels=new Map();
    body.replaceChildren(...model.visible.map((i,at)=>{
      const entry=snapshot[i], t=entry.modified;
      if(!dateLabels.has(t)) dateLabels.set(t,Number.isFinite(t) ? dates.format(t*1000) : '—');
      return row(entry,model.kinds[i],dateLabels.get(t),model.rows[at]);
    }));
  }
  updateSelection();
  footer(model);
  if(focusedRow) {
    const next=[...$('tbody').rows].find(r=>r.dataset.path===focusedRow.dataset.path)?.querySelectorAll('a,input')[spot];
    (next || filterToggle).focus();
  } else if(focus?.closest('#actions') && (focus.disabled || focus.closest('[hidden]'))) {
    ($('#all').disabled ? filterToggle : $('#all')).focus();
  }
}
function footer(model) {
  const {active,empty,warnings,filtered,refine_tail,hide_reset,totals,skipped_tail}=model;
  $('#filterCount').hidden=!filtered;
  $('#filterCount').textContent=filtered ? ` ${active}` : '';
  const n=counts.format(model.visible.length);
  const summary=filtered ? `${n} of ${counts.format(entries.length)} ${refine_tail}` : `${n} ${refine_tail}`;
  if($('#refineSummary').textContent!==summary) $('#refineSummary').textContent=summary;
  showEmptyReset(empty);
  if(empty && document.activeElement===$('#resetFilters')) $('#resetEmpty').focus();
  $('#resetFilters').hidden=hide_reset;
  $('#files table').hidden=empty;
  state(model.state,false,model.detail);
  $('#stats').hidden=false;
  const notes=[...warnings];
  if(skipped_tail) notes.push(`${counts.format(listStatus.skipped)} ${skipped_tail}`);
  $('#stats').replaceChildren(el('span',totals),
    el('span',notes.join(' ') || 'Hidden files included'));
}
filterToggle.onclick=()=>showFilters(filterPanel.hidden);
for(const control of filters) control.onchange=()=>render();
$('#resetFilters').onclick=$('#resetEmpty').onclick=()=>{ filterToggle.focus(); resetFilters(); render(); };
for(const b of document.querySelectorAll('[data-sort]')) b.onclick=()=>{
  ({sort,reverse,ranked}=client.controls({event:'sort',target:b.dataset.sort,sort,reverse,ranked})); render(false,true);
};
function selectVisible(event) {
  const rows=[...$('tbody').rows], byPath=new Map(visibleEntries.map(entry=>[entry.path,entry]));
  // A progress poll can change snapshot order without moving the DOM rows.
  const view=selection(event,rows.map(tr=>byPath.get(tr.dataset.path))); storeSelection(view);
  for(const tr of rows) {
    const check=tr.cells[0].querySelector('input');
    check.checked=selected.has(tr.dataset.path);
    tr.classList.toggle('selected',check.checked);
  }
  updateSelection(view);
  if(view.focus_all) $('#all').focus();
}
$('#all').onchange=()=>selectVisible($('#all').checked?'all':'clear');
$('#invert').onclick=()=>selectVisible('invert');
$('#clear').onclick=()=>selectVisible('clear');
$('#refresh').onclick=()=>clientReady() ? load() : boot();
$('#search').onsubmit=event=>{
  event.preventDefault();
  if(client.controls({event:'submit',composing:composition.has($('#query'))}).command!=='submit') return;
  const next=fragment(client.navigate({path,query:$('#query').value,match_names:$('#fuzzy').checked,match_text:$('#inside').checked,regex:$('#regex').checked}));
  if(location.hash===next) load(); else location.hash=next;
};
for(const toggle of [$('#fuzzy'),$('#inside'),$('#regex')]) toggle.onchange=()=>{
  const view=client.controls({event:'toggle',target:toggle.id,query,draft:$('#query').value,composing:composition.has($('#query')),
    names:$('#fuzzy').checked,text:$('#inside').checked,regex:$('#regex').checked});
  searchMode(view);
  if(view.command==='submit') $('#search').requestSubmit();
};
$('#clearSearch').onclick=()=>{ location.hash=url(path); };
window.onhashchange=()=>load();
document.addEventListener('keydown',event=>{
  if(!clientReady() || event.defaultPrevented) return;
  const input=$('#query');
  const target=event.target===input ? 'query' : filterPanel.contains(event.target) || event.target===filterToggle ? 'filters' : '';
  const modified=event.ctrlKey || event.metaKey;
  const {command}=client.controls({event:'key',key:event.key,target,query,composing:composing(event),
    blocked:dialog.open || viewer.open || $('#workspace').hidden, search_visible:input.checkVisibility({visibilityProperty:true}),
    editable:event.composedPath().some(node=>node instanceof Element && (node.isContentEditable || node.matches('input,select,textarea,[role="textbox"],[role="combobox"]'))),
    shortcut_slash:event.key==='/' && !modified && !event.altKey,
    shortcut_palette:modified && !event.shiftKey && !event.altKey && event.key.toLowerCase()==='k',
    filters_open:!filterPanel.hidden,selected:!!selected.size});
  switch(command) {
    case 'close-filters': event.preventDefault(); showFilters(false); filterToggle.focus(); break;
    case 'close-search': event.preventDefault(); input.value=''; location.hash=url(path); break;
    case 'clear-draft': event.preventDefault(); input.value=''; break;
    case 'clear-selection': event.preventDefault(); $('#clear').click(); break;
    case 'focus-query': input.focus(); if(input.matches(':focus')) { event.preventDefault(); input.select(); } break;
  }
});

function promptAction(op,files=[]) {
  if($('#workspace').hidden) return; // A file picker can return after session teardown.
  const items=op==='upload' ? files.map(({name})=>({name})) : selection('targets').items;
  editEvent('open',{action:{op,folder:path,items}},files);
}
const button=$('#accept'), cancel=$('#cancel'), progress=$('progress[aria-label="Operation progress"]');
let actionLabel='';
function showEdit({title,action,detail,hint,editing,destination,browse,remove},value) {
  $('#title').textContent=title;
  $('#browseAgain').hidden=!browse;
  $('#browseAgain').href=location.href;
  $('#detail').textContent=detail;
  $('#field').hidden=!editing; field.required=editing;
  $('#field span').textContent=destination ? 'Destination folder (include the volume)' : 'Name';
  field.value=value;
  $('#hint').textContent=hint;
  $('#error').textContent=''; progress.hidden=true;
  actionLabel=button.textContent=action; button.className=remove ? 'hc-danger' : 'hc-primary';
  dialog.showModal();
  if(editing) {field.focus(); field.select();} else cancel.focus();
}
function endEditEffect() {
  operation=transferRequest=null;
  button.disabled=cancel.disabled=field.disabled=false;
  progress.hidden=true; button.textContent=actionLabel; cancel.textContent='Cancel';
}
function reduceEdit(event,data={}) {
  const view=client.edit({event,state:editState,...data});
  editState=view.state; busy=view.busy; editGuard=view.guard;
  return view;
}
async function editEvent(event,data={},files) {
  let view=reduceEdit(event,data);
  for(;;) {
    switch(view.command) {
      case 'picker': $('#picker').click(); return;
      case 'open': uploadFiles=files; showEdit(view.prompt,view.value); return;
      case 'close':
        endEditEffect(); uploadFiles=null; composition.delete(field); dialog.close(); return;
      case 'invalid': $('#error').textContent=view.message; field.focus(); return;
      case 'abort': cancel.disabled=true; transferRequest?.abort(); return;
      case 'write': {
        if(view.plan) {
          operation=view.plan.steps;
          transferRequest=view.plan.cancellable ? new AbortController() : null;
          button.disabled=field.disabled=true;
          cancel.disabled=!transferRequest;
          if(transferRequest) cancel.textContent='Stop transfer';
          progress.hidden=false; progress.max=operation.length; progress.removeAttribute('value');
          $('#error').textContent='';
        }
        const {cursor:index,generation}=view.state, step=operation[index], signal=transferRequest?.signal;
        const reply={index,generation,item:step.name,affected:step.affected};
        button.textContent=view.label;
        if(index) progress.value=index;
        try {
          const result=step.raw
            ? await api(step.route+'?path='+encodeURIComponent(step.path),uploadFiles[index],signal)
            : await api(step.route,{path:step.path,...(step.to ? {to:step.to} : {}),...(step.confirm ? {confirm:true} : {})},signal);
          reply.recovery=result?.recovery;
        } catch(error) {
          reply.error=error.message || 'No response from server.';
          reply.uncertain=error.checkPaths===true || !(error instanceof RequestError);
        }
        reply.same_folder=new URLSearchParams(location.hash.slice(1)).get('path')===path;
        view=reduceEdit('reply',reply);
        break;
      }
      case 'rejected': endEditEffect(); $('#error').textContent=view.outcome.error; return;
      case 'verify':
      case 'finished': {
        endEditEffect(); uploadFiles=null; composition.delete(field); dialog.close();
        storeSelection(selection('clear',[])); updateSelection();
        const result=view.outcome;
        if(view.command==='verify') {
          // A missing acknowledgement only schedules reads, never another write.
          const refreshed=await Promise.allSettled(result.folders.map(folder=>api('list?'+new URLSearchParams({path:folder}))));
          const next=reduceEdit('verified',{generation:view.state.generation,refresh_failed:refreshed.some(r=>r.status==='rejected')});
          if(next.command==='refresh') await load(result.summary+next.message,result.folders);
        } else {
          if(result.toast) Hemo.toast(result.summary);
          await load(result.notice ? result.summary : '');
        }
        return;
      }
      default: return;
    }
  }
}
field.oninput=()=>editEvent('draft',{value:field.value});
$('#edit').onsubmit=event=>{
  event.preventDefault(); editEvent('submit',{value:field.value,composing:composition.has(field)});
};
for(const op of ['mkdir','copy','move','rename','delete']) $('#'+op).onclick=()=>promptAction(op);
$('#upload').onclick=()=>editEvent('picker');
$('#picker').onchange=event=>{
  const files=Array.from(event.target.files); event.target.value='';
  promptAction('upload',files);
};
$('#cancel').onclick=()=>editEvent('cancel',{composing:composition.has(field)});
dialog.oncancel=event=>{
  event.preventDefault();
  $('#cancel').click();
};
window.addEventListener('beforeunload',event=>{ if(editGuard) {event.preventDefault(); event.returnValue=true;} });
boot();
