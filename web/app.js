import { mountSearch } from '/hemocore/search.js';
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
Hemo.searchKey($('#query'));
const dialog = $('dialog'), field = $('#field input'), selected = new Set();
const dates = new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'});
const numbers = new Intl.NumberFormat(undefined,{maximumFractionDigits:1});
const counts = new Intl.NumberFormat();
const collator = new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
const filterToggle=$('#filterToggle'), filterPanel=$('#filterPanel');
const filters=[$('#filterKind'),$('#filterDate'),$('#filterSize')];
const sizeRanges={small:[0,2**20],medium:[2**20,100*2**20],large:[100*2**20,Infinity]};
let fuzzy=false, ranked=false, inside=false, regex=false, controller;
let path='', query='', entries=[], sort='name', direction=1, request=0, busy=false, truncated=false, limited=false, pending=false, omitted=0, skipped=0;
let visibleEntries=[];
const renameDrafts=new Map();
let discardRename, transferRequest;
const parent = p => p.slice(0,p.lastIndexOf('/'));
const url = (p,q='',match=false,text=false,pattern=false) => '#'+new URLSearchParams({path:p,...(q ? {q} : {}),...(q && text ? {mode:'text',...(pattern ? {regex:1} : {})} : q && match ? {fuzzy:1} : {})});
function size(n) {
  if (!Number.isFinite(n) || n<0) return '—';
  let unit=0;
  while (n>=1024 && unit<5) { n/=1024; unit++; }
  return numbers.format(n)+'\u00a0'+['B','KiB','MiB','GiB','TiB','PiB'][unit];
}
// A partial folder still shows what was counted; never a blank without a reason.
function amount(entry) {
  if(!entry.partial) return [size(entry.size),''];
  if(pending) return [entry.size ? size(entry.size)+'…' : 'Counting…','Still counting'];
  return entry.size ? ['≥\u00a0'+size(entry.size),'At least this much. Part of this folder cannot be read.']
    : ['Not readable','This folder cannot be read.'];
}
function kind(entry) {
  if (entry.dir) return 'folder';
  const ext=entry.name.split('.').pop().toLowerCase();
  if (/^(png|jpe?g|gif|webp|svg|heic|avif)$/.test(ext)) return 'image';
  if (/^(mp4|mkv|avi|mov|webm)$/.test(ext)) return 'video';
  if (/^(mp3|wav|flac|m4a|ogg)$/.test(ext)) return 'audio';
  if (/^(tar|gz|zip|xz|7z|rar|zst)$/.test(ext)) return 'archive';
  if (/^(txt|md|docx?|pdf|csv|json|log)$/.test(ext)) return 'document';
  return 'file';
}
function filterEntries() {
  const [type,days,band]=filters.map(control=>control.value);
  if(!type && !days && !band) return entries;
  let from, until;
  if(days) {
    const day=new Date(), year=day.getFullYear(), month=day.getMonth(), date=day.getDate();
    // Calendar days in local time, including today (not a rolling 24-hour window).
    until=new Date(year,month,date+1).getTime()/1000;
    from=new Date(year,month,date-Number(days)+1).getTime()/1000;
  }
  const range=sizeRanges[band];
  return entries.filter(entry=>
    (!type || kind(entry)===type) &&
    (!days || (Number.isFinite(entry.modified) && entry.modified>=from && entry.modified<until)) &&
    (!range || (!entry.partial && Number.isFinite(entry.size) && entry.size>=range[0] && entry.size<range[1]))
  );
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
function signIn(message='') {
  request++; controller?.abort();
  viewer.close();
  dialog.close();
  $('#workspace').hidden=$('#search').hidden=$('#refresh').hidden=$('#logout').hidden=$('#connection').hidden=true;
  $('#login').hidden=false;
  $('#authError').textContent=message;
  entries=visibleEntries=[]; selected.clear(); path=query=$('#query').value='';
  resetFilters(); showFilters(false);
  fuzzy=ranked=inside=regex=false; searchMode(false,false,false);
  for (const node of document.querySelectorAll('tbody,#volumes,#crumbs,#detail,#matches,#summary,#stats,#notice,#state')) node.replaceChildren();
  $('#username').value=$('#password').value=$('#token').value='';
  field.value=''; renameDrafts.clear();
}
class RequestError extends Error {
  constructor(message,checkPaths=false) { super(message); this.checkPaths=checkPaths; }
}
async function api(route,data,signal) {
  const raw=data instanceof File;
  const response=await fetch('/api/'+route,{
    cache:'no-store', redirect:'error', signal,
    ...(data ? {method:'POST', headers:{'X-Hemofiles':'1','Content-Type':raw?'application/octet-stream':'application/json'},
      body:raw ? data : JSON.stringify(data)} : {})
  });
  if (response.status===401 && route!=='login') {
    signIn(route==='volumes' && !path ? '' : 'Your session expired. Sign in again.');
    throw new RequestError('Sign in again.');
  }
  if(response.ok && route==='archive') return response.blob();
  const payload=response.status===204 ? {} : await response.json();
  if (!response.ok) throw new RequestError(payload.error || `Request failed (${response.status}).`,payload.checkPaths===true || response.status===502 || response.status===504);
  return payload;
}
// The server accepts only its numeric Host. This selects the form, never the auth policy.
const localAccount=location.hostname!=='127.0.0.1';
$('#localLogin').hidden=!localAccount;
$('#tokenLogin').hidden=localAccount;
for(const input of [$('#username'),$('#password'),$('#token')]) {
  input.disabled=input.id==='token' ? localAccount : !localAccount;
  input.required=!input.disabled;
}
$('#login').onsubmit=async event=>{
  event.preventDefault();
  const button=$('#login button');
  button.disabled=true; button.textContent='Signing in…';
  try {
    await api('login',localAccount ? {username:$('#username').value,password:$('#password').value} : {token:$('#token').value});
    await load();
  } catch(error) { $('#authError').textContent=error.message; $(localAccount?'#password':'#token').focus(); }
  finally { $('#password').value=$('#token').value=''; button.disabled=false; button.textContent='Sign in'; }
};
$('#logout').onclick=async()=>{
  $('#logout').disabled=true;
  try { await api('logout',{}); history.replaceState(null,'',location.pathname); signIn(); }
  catch(error) { Hemo.toast('Sign out failed. '+error.message,true); }
  finally { $('#logout').disabled=false; }
};
function volumes(items) {
  const nav=$('#volumes'); nav.replaceChildren();
  $('#summary').textContent=`${items.length} ${items.length===1?'volume':'volumes'}`;
  for (const {name,total,free} of items) {
    const link=el('a'); link.href=url(name);
    if (path.split('/')[0]===name) link.setAttribute('aria-current','location');
    const known=total>0 && Number.isFinite(free) && free>=0 && free<=total;
    const used=known ? Math.round((1-free/total)*100) : null;
    const meter=el('progress'); meter.max=100; meter.value=used??0;
    meter.setAttribute('aria-label',name+' used'); meter.hidden=!known;
    const info=el('small',known ? size(free)+' free' : 'Usage unavailable');
    if (known) info.append(el('span',' of '+size(total),'wide'));
    link.append(icon('storage'),name,el('b',known ? used+'%' : '—'),meter,info);
    nav.append(link);
  }
}
function breadcrumbs() {
  const bar=$('#crumbs'); bar.replaceChildren(icon('storage'));
  const parts=path.split('/');
  parts.forEach((part,index)=>{
    if(index) bar.append(' / ');
    const a=el('a',part); a.href=url(parts.slice(0,index+1).join('/'));
    if(index===parts.length-1) a.setAttribute('aria-current','location');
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
function searchMode(match,text,pattern) {
  $('#fuzzy').checked=match;
  $('#inside').checked=text;
  $('#regex').checked=pattern;
  $('#regex').parentNode.hidden=!text;
  $('#query').placeholder=text ? 'Search text…' : 'Search names…';
}
function listing() {
  const params=new URLSearchParams({path});
  if(query) params.set('q',query);
  if(regex) params.set('regex','1');
  if(fuzzy) params.set('fuzzy','1');
  return `${inside ? 'grep' : query ? 'search' : 'list'}?${params}`;
}
const fetchEntries=()=>api(listing(),null,controller.signal);
function accept(data) {
  entries=data.entries; limited=!!data.limited; truncated=data.incomplete??data.truncated; pending=!!data.pending; omitted=data.omitted||0;
  skipped=inside ? data.skipped||0 : 0;
}
// The server counts in short slices so it stays responsive. Ask until it is done.
async function follow(id) {
  let failures=0;
  while(pending && id===request) {
    await new Promise(done=>setTimeout(done,document.hidden ? 2000 : 150));
    if(id!==request) return;
    if(busy || dialog.open) continue;
    let data;
    try { data=await fetchEntries(); failures=0; }
    catch { if(++failures<5) continue; if(id===request) { pending=false; truncated=true; render(true); } return; }
    if(id!==request) return;
    if(busy || dialog.open) continue;
    accept(data);
    const rows=[...document.querySelectorAll('tbody tr')], next=filterEntries(), byPath=new Map(next.map(e=>[e.path,e]));
    // Rows stay in place while counting, unless something appeared or vanished.
    if(!pending || rows.length!==next.length || rows.some(r=>!byPath.has(r.dataset.path))) {
      render(true);
    } else {
      visibleEntries=next;
      for(const r of rows) [r.cells[4].textContent,r.cells[4].title]=amount(byPath.get(r.dataset.path));
      updateSelection();
      footer();
    }
  }
}
async function load(message='', folders=[]) {
  if(busy) return;
  controller?.abort(); controller=new AbortController();
  const id=++request;
  const params=new URLSearchParams(location.hash.slice(1));
  const next=params.get('path')||'', q=params.get('q')||'';
  const text=!!q && params.get('mode')==='text', pattern=text && params.get('regex')==='1';
  const match=!!q && !text && params.get('fuzzy')==='1';
  const changed=next!==path || q!==query || match!==fuzzy || text!==inside || pattern!==regex;
  searchMode(match,text,pattern);
  if(changed) { selected.clear(); resetFilters(); showFilters(false); $('#query').value=q; window.scrollTo(0,0); }
  viewer.close();
  if(dialog.open) dialog.close();
  $('#connection').hidden=false;
  Hemo.status($('#connection'),'connecting');
  for(const button of document.querySelectorAll('[data-sort]')) button.disabled=true;
  $('#mkdir').disabled=$('#upload').disabled=$('#all').disabled=true;
  showEmptyReset(false);
  $('#stats').hidden=$('#actions').hidden=$('#context').hidden=$('#refine').hidden=true;
  $('#files table').hidden=false;
  entries=visibleEntries=[]; $('tbody').replaceChildren(); state(text?'Searching inside files…':q?'Searching…':'Loading files…'); notice(message,folders);
  try {
    const result=await api('volumes',null,controller.signal);
    if(id!==request) return;
    $('#login').hidden=true;
    $('#search').hidden=$('#refresh').hidden=$('#workspace').hidden=false;
    $('#logout').hidden=!!result.open;
    path=next || result.volumes[0]?.name || ''; query=q; fuzzy=ranked=match; inside=text; regex=pattern;
    volumes(result.volumes); breadcrumbs();
    if(!path) throw new Error('No volumes available.');
    if(!next) history.replaceState(null,'',url(path,query,fuzzy,inside,regex));
    $('#context').hidden=!query; $('#matches').textContent=`${inside ? 'Text results' : fuzzy ? 'Fuzzy results' : 'Results'} for “${query}”`;
    const data=await fetchEntries();
    if(id!==request) return;
    accept(data);
    for(const button of document.querySelectorAll('[data-sort]')) button.disabled=false;
    $('#mkdir').disabled=$('#upload').disabled=!!query || !data.writable;
    $('#refine').hidden=false;
    render();
    Hemo.status($('#connection'),'live');
    if(pending) follow(id);
  } catch(error) {
    if(id!==request) return;
    Hemo.status($('#connection'),'offline');
    state(error.message+' Refresh to retry.',true);
    if($('#workspace').hidden) signIn(error.message+' Try signing in again.');
  }
}
const imageFile=/\.(png|jpe?g|webp|gif|bmp|svg)$/i;
const archiveFile=/\.(zip|tar|tgz|txz|tar\.(gz|xz|zst|lz4))$/i;
function textFile(file) {
  return !imageFile.test(file) && !archiveFile.test(file) &&
    !/\.(pdf|mp[34]|mkv|avi|ogg|flac|wav|mov|webm|heic|avif|tiff?|ico|bin|exe|so|db|sqlite|docx?|xlsx?|pptx?|7z|rar|gz|xz|zst|lz4)$/i.test(file);
}
function updateSelection() {
  const n=selected.size;
  $('#actions').hidden=!n; $('#count').textContent=`${n} selected`;
  $('#rename').disabled=n!==1;
  const includesFolder=visibleEntries.some(e=>selected.has(e.path) && e.dir);
  const one=n===1 && !includesFolder ? [...selected][0] : '';
  $('#preview').hidden=!one || !(imageFile.test(one) || textFile(one) || /\.pdf$/i.test(one));
  $('#inspect').hidden=!archiveFile.test(one);
  $('#checksum').hidden=!one;
  $('#compare').hidden=n!==2 || includesFolder || ![...selected].every(textFile);
  $('#zip').disabled=$('#tar').disabled=includesFolder || n>64;
  $('#copy').disabled=false;
  $('#all').indeterminate=n>0 && n<visibleEntries.length;
  $('#all').checked=n>0 && n===visibleEntries.length;
  $('#all').disabled=!visibleEntries.length;
  const locked=visibleEntries.some(e=>selected.has(e.path) && !e.writable);
  $('#move').disabled=$('#delete').disabled=locked;
  if(locked) { $('#rename').disabled=true; $('#count').textContent+=' · Read-only'; }
}
const viewer=$('#viewer'), viewBody=$('#viewBody'), viewStatus=$('#viewStatus');
let viewing=0, memberFilter, viewRequest;
function clearViewer() {
  viewRequest?.abort();
  memberFilter?.destroy();
  memberFilter=undefined;
  viewBody.replaceChildren();
}
viewer.addEventListener('keydown',event=>{
  if(!memberFilter || event.isComposing) return;
  const input=$('#memberSearch input');
  if((event.key==='/' && event.target!==input) || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==='k')) {
    event.preventDefault(); input.focus(); input.select();
  }
});
viewer.onclose=()=>{
  if(viewer.open) return;
  viewing++;
  $('#viewName').textContent=viewStatus.textContent='';
  clearViewer();
};
function openViewer(title) {
  $('#viewName').textContent=title;
  viewStatus.textContent='Loading…';
  clearViewer();
  viewRequest=new AbortController();
  viewer.showModal();
  return ++viewing;
}
async function viewerGet(route,file,other) {
  const query=new URLSearchParams({path:file});
  if(other) query.set('other',other);
  const {signal}=viewRequest;
  for(let retry=0;;retry++) {
    const res=await fetch(`/api/${route}?${query}`,{signal,cache:'no-store',redirect:'error'});
    if(res.status===503 && retry<3) {
      await res.body.cancel();
      await new Promise(resolve=>setTimeout(resolve,150*(retry+1)));
      continue;
    }
    if(res.status===401) signIn('Your session expired. Sign in again.');
    if(!res.ok) throw new Error((await res.json()).error || 'Preview unavailable');
    if(route!=='preview') return res.json();
    // data: images are permitted by the existing CSP; blob: images are not.
    const blob=await res.blob();
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result);
      reader.onerror=()=>reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }
}
function markdown(html) {
  const article=el('article');
  const allowed=new Set('p b i strong em del ul ol li pre code br hr h1 h2 h3 h4 h5 h6 blockquote table thead tbody tr th td a'.split(' '));
  function copy(parent,source,depth) {
    for(const node of source.childNodes) {
      if(node.nodeType===Node.TEXT_NODE) parent.append(document.createTextNode(node.textContent));
      else if(allowed.has(node.localName)) {
        const href=node.localName==='a' ? node.getAttribute('href') : null;
        const local=href?.startsWith('#');
        const child=el(local ? 'button' : node.localName);
        if(local) {
          child.type='button'; child.className='section-jump';
          child.dataset.fragment=href.slice(1);
        } else if(href && /^(https?:\/\/|mailto:)/i.test(href)) {
          child.href=href; child.rel='noopener noreferrer'; child.target='_blank';
        }
        if(depth<64) copy(child,node,depth+1); else child.textContent=node.textContent;
        parent.append(child);
      }
    }
  }
  copy(article,new DOMParser().parseFromString(html,'text/html').body,0);
  // Preview fragments are not application routes. Only target headings in this article.
  const headings=new Map();
  for(const heading of article.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    const base=heading.textContent.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu,'').replace(/\s/g,'-');
    let slug=base;
    for(let n=1;headings.has(slug);n++) slug=`${base}-${n}`;
    heading.tabIndex=-1;
    headings.set(slug,heading);
  }
  for(const link of article.querySelectorAll('.section-jump')) {
    const raw=link.dataset.fragment;
    let fragment=raw;
    try { fragment=decodeURIComponent(raw); } catch { /* malformed fragments are inert */ }
    const heading=headings.get(fragment);
    if(!heading) { link.replaceWith(...link.childNodes); continue; }
    link.onclick=()=>{
      heading.focus({preventScroll:true});
      heading.scrollIntoView({block:'start'});
    };
  }
  viewBody.append(article);
}
function showResult(route,result,file,id) {
  const cut=result.truncated ? ' · Truncated' : '';
  if(route==='preview') {
    const img=el('img'); img.alt=file;
    img.onload=()=>{ if(id===viewing) viewStatus.textContent=`${img.naturalWidth} × ${img.naturalHeight} pixels`; };
    img.onerror=()=>{ if(id===viewing) viewStatus.textContent='Cannot display image.'; };
    img.src=result; viewBody.append(img);
  } else if(route==='checksum') {
    viewStatus.textContent=`SHA-256 · ${size(result.size)}`;
    const digest=el('pre',result.sha256,'digest'), button=el('button','Copy');
    button.onclick=async()=>{
      try { await navigator.clipboard.writeText(result.sha256); Hemo.toast('Copied'); }
      catch {
        const range=document.createRange(); range.selectNodeContents(digest);
        const selection=getSelection(); selection.removeAllRanges(); selection.addRange(range);
        if(document.execCommand('copy')) Hemo.toast('Copied');
        else button.textContent='Select and copy manually';
      }
    };
    viewBody.append(digest,button);
  } else if(result.kind==='markdown') {
    viewStatus.textContent='Markdown'; markdown(result.html);
  } else if(result.kind==='table') {
    viewStatus.textContent=`${result.rows.length} rows${cut}`;
    const table=el('table');
    for(const row of result.rows) {
      const tr=el('tr');
      for(const value of row) tr.append(el('td',value));
      table.append(tr);
    }
    viewBody.append(table);
  } else {
    const code=el('pre','','source');
    if(route==='diff') {
      viewStatus.textContent=(result.same ? 'Identical text' : 'Changes')+cut;
      for(const hunk of result.hunks) {
        code.append(el('code',hunk.header,'Info'));
        for(const [op,text] of hunk.lines) code.append(el('code',op+text,op==='+'?'Addition':op==='-'?'Deletion':''));
      }
    } else {
      const label=result.pages ? `PDF · ${result.pages} page${result.pages===1?'':'s'}` : result.language;
      viewStatus.textContent=`${label} · ${result.lines.length} line${result.lines.length===1?'':'s'}${cut}`;
      for(const runs of result.lines) {
        const line=el('code','','numbered');
        for(const [tone,text] of runs) line.append(el('span',text,tone));
        code.append(line);
      }
    }
    viewBody.append(code);
  }
}
async function showFile(route) {
  const [file,other]=selected, id=openViewer(other ? `${file} → ${other}` : file);
  try {
    const result=await viewerGet(route,file,other);
    if(id===viewing && viewer.open) showResult(route,result,file,id);
  } catch(error) { if(id===viewing) viewStatus.textContent=error.message; }
}
$('#preview').onclick=()=>showFile(imageFile.test([...selected][0])?'preview':'view');
$('#checksum').onclick=()=>showFile('checksum');
$('#compare').onclick=()=>showFile('diff');
$('#inspect').onclick=async()=>{
  const [file]=selected, id=openViewer(file);
  try {
    const result=await viewerGet('inspect',file);
    if(id!==viewing || !viewer.open) return;
    viewStatus.textContent=result.entries.length ? 'Archive contents · Read only' : 'Empty archive';
    for(const entry of result.entries) {
      const line=el('div');
      line.dataset.hcName=entry.path;
      line.append(el('bdi',entry.path),el('span',entry.dir?'Folder':size(entry.size)));
      viewBody.append(line);
    }
    if(result.entries.length) {
      memberFilter=mountSearch($('#memberSearch'),viewBody,'Filter archive members');
      $('#memberSearch input').addEventListener('input',()=>{viewBody.scrollTop=0;});
    }
  } catch(error) { if(id===viewing) viewStatus.textContent=error.message; }
};
for(const format of ['zip','tar']) $('#'+format).onclick=async()=>{
  const id=openViewer('Download '+format.toUpperCase());
  viewStatus.textContent='Packing files…';
  try {
    const blob=await api('archive',{format,paths:[...selected]});
    if(id!==viewing || !viewer.open) return;
    const link=el('a'); link.href=URL.createObjectURL(blob); link.download='selection.'+format;
    link.click(); setTimeout(()=>URL.revokeObjectURL(link.href),10000);
    viewer.close();
  } catch(error) { if(id===viewing) viewStatus.textContent=error.message; }
};
function excerpts(cell,entry) {
  for(const {line,text,start,end} of entry.matches) {
    const chars=Array.from(text), snippet=el('div','','snippet');
    const code=el('code',chars.slice(0,start).join(''));
    code.append(el('mark',chars.slice(start,end).join('')),chars.slice(end).join(''));
    snippet.append(el('span',String(line)),code);
    cell.append(snippet);
  }
  if(entry.more) cell.append(el('small','More matching lines…'));
}
function row(entry) {
  const tr=el('tr'), check=el('input'), label=el('label');
  check.type='checkbox'; check.checked=selected.has(entry.path);
  check.setAttribute('aria-label','Select '+entry.path);
  tr.classList.toggle('selected',check.checked);
  check.onchange=()=>{
    if(check.checked) selected.add(entry.path); else selected.delete(entry.path);
    tr.classList.toggle('selected',check.checked); updateSelection();
  };
  label.append(check);
  const type=kind(entry), name=el('a','','name '+type), title=el('span');
  const date=Number.isFinite(entry.modified) ? dates.format(entry.modified*1000) : '—';
  title.append(el('bdi',entry.name));
  if(query) title.append(el('small',parent(entry.path)));
  if(!entry.writable) title.append(el('small','Read-only'));
  title.append(el('small',date,'compact'));
  name.title=entry.path; name.append(icon(type),title);
  let action;
  if(entry.dir) {
    name.href=url(entry.path); action=el('a','','link'); action.href=name.href;
    action.append(icon('go')); Hemo.label(action,'Open '+entry.name);
  } else {
    name.href='/api/download?path='+encodeURIComponent(entry.path); name.download=entry.name;
    action=el('a','','link'); action.href=name.href; action.download=entry.name;
    action.append(icon('download')); Hemo.label(action,'Download '+entry.name);
    name.setAttribute('aria-label',action.title);
  }
  for(const value of [label,name,type[0].toUpperCase()+type.slice(1),date,amount(entry)[0],action]) {
    const cell=el('td'); cell.append(value); tr.append(cell);
  }
  tr.cells[4].title=amount(entry)[1];
  tr.dataset.path=entry.path;
  if(entry.matches) excerpts(tr.cells[1],entry);
  return tr;
}
function render(restoreFocus=false) {
  const focus=restoreFocus ? document.activeElement : null;
  const focusedRow=focus?.closest('tbody tr');
  const spot=focusedRow ? [...focusedRow.querySelectorAll('a,input')].indexOf(focus) : -1;
  for(const button of document.querySelectorAll('[data-sort]')) {
    button.parentNode.removeAttribute('aria-sort');
    if(!ranked && button.dataset.sort===sort) button.parentNode.setAttribute('aria-sort',direction===1?'ascending':'descending');
  }
  if(!ranked) entries.sort((a,b)=>{
    if(a.dir!==b.dir) return a.dir ? -1 : 1;
    if(a[sort]==null || b[sort]==null) return Number(a[sort]==null)-Number(b[sort]==null);
    return direction*(sort==='name' ? collator.compare(a.name,b.name) : a[sort]-b[sort]);
  });
  visibleEntries=filterEntries();
  const visible=new Set(visibleEntries.map(e=>e.path));
  for(const p of selected) if(!visible.has(p)) selected.delete(p);
  $('tbody').replaceChildren(...visibleEntries.map(row));
  updateSelection();
  footer();
  if(focusedRow) {
    const next=[...$('tbody').rows].find(r=>r.dataset.path===focusedRow.dataset.path)?.querySelectorAll('a,input')[spot];
    (next || filterToggle).focus();
  } else if(focus?.closest('#actions') && (focus.disabled || focus.closest('[hidden]'))) {
    ($('#all').disabled ? filterToggle : $('#all')).focus();
  }
}
function footer() {
  const hidden=omitted ? `${omitted} protected or linked item${omitted===1?'':'s'} not shown` : '';
  const active=filters.filter(control=>control.value).length, n=visibleEntries.length;
  const empty=!!active && !n;
  $('#filterCount').hidden=!active;
  $('#filterCount').textContent=active ? ` ${active}` : '';
  const summary=active ? `${counts.format(n)} of ${counts.format(entries.length)} returned` : `${counts.format(n)} ${n===1?'item':'items'}`;
  if($('#refineSummary').textContent!==summary) $('#refineSummary').textContent=summary;
  showEmptyReset(empty);
  if(empty && document.activeElement===$('#resetFilters')) $('#resetEmpty').focus();
  $('#resetFilters').hidden=!active || empty;
  $('#files table').hidden=empty;
  if(empty && entries.length) {
    state('No items match these filters',false,pending ? 'More items may appear as results update. You can also clear the filters.' :
      'Clear the filters to see all items returned here.');
  } else {
    state(n ? '' : pending ? (query ? 'Searching…' : 'Loading files…') : inside ? 'No matches in searched files' : query ? 'No matching names. Try another search.' : hidden ? `Nothing to show here. ${hidden}.` : 'This folder is empty.');
  }
  const folders=visibleEntries.filter(e=>e.dir).length, files=n-folders;
  $('#stats').hidden=false;
  const details=[];
  if(limited) details.push('Showing up to 1,000 items. Sorting applies only to the displayed items. Filters can only refine returned items. Narrow your search or open a smaller folder.');
  if(pending) details.push(query ? 'Searching…' : 'Counting folder sizes…');
  else if(inside && truncated) details.push('Search limit reached. Try a smaller folder.');
  else if(query && truncated) details.push('Some folders were skipped or changed');
  else if(truncated) details.push('Some items could not be read');
  if(hidden) details.push(hidden);
  if(skipped) details.push(`${counts.format(skipped)} ${skipped===1?'entry':'entries'} skipped.`);
  if(filters[2].value) details.push('Incomplete or unknown sizes excluded.');
  $('#stats').replaceChildren(el('span',`${folders} folder${folders===1?'':'s'} · ${files} file${files===1?'':'s'}`),
    el('span',details.join(' · ') || 'Hidden files included'));
}
filterToggle.onclick=()=>showFilters(filterPanel.hidden);
for(const control of filters) control.onchange=()=>render();
$('#resetFilters').onclick=$('#resetEmpty').onclick=()=>{ filterToggle.focus(); resetFilters(); render(); };
for(const b of document.querySelectorAll('[data-sort]')) b.onclick=()=>{
  direction=!ranked && sort===b.dataset.sort ? -direction : 1; ranked=false; sort=b.dataset.sort; render();
};
$('#all').onchange=()=>{
  selected.clear(); if($('#all').checked) visibleEntries.forEach(e=>selected.add(e.path)); render();
};
$('#invert').onclick=()=>{
  selected.clear();
  for(const tr of $('tbody').rows) {
    const check=tr.cells[0].querySelector('input');
    check.checked=!check.checked;
    if(check.checked) selected.add(tr.dataset.path);
    tr.classList.toggle('selected',check.checked);
  }
  updateSelection();
  if(!selected.size) $('#all').focus();
};
$('#clear').onclick=()=>{ selected.clear(); render(); $('#all').focus(); };
$('#refresh').onclick=()=>load();
$('#search').onsubmit=event=>{
  event.preventDefault(); const next=url(path,$('#query').value,$('#fuzzy').checked,$('#inside').checked,$('#regex').checked);
  if(location.hash===next) load(); else location.hash=next;
};
for(const toggle of [$('#fuzzy'),$('#inside'),$('#regex')]) toggle.onchange=()=>{
  const text=toggle!==$('#fuzzy') && $('#inside').checked;
  searchMode(!text && $('#fuzzy').checked,text,text && $('#regex').checked);
  if(query && $('#query').value===query) $('#search').requestSubmit();
};
$('#clearSearch').onclick=()=>{ location.hash=url(path); };
window.onhashchange=()=>load();
document.addEventListener('keydown',event=>{
  if(dialog.open || viewer.open || $('#workspace').hidden || event.isComposing) return;
  if(event.key==='Escape') {
    if(!filterPanel.hidden && (filterPanel.contains(event.target) || event.target===filterToggle)) {
      event.preventDefault(); showFilters(false); filterToggle.focus();
    } else if(event.target===$('#query')) { $('#query').value=''; if(query) location.hash=url(path); }
    else if(selected.size) $('#clear').click();
  }
});

const verbs={mkdir:'New folder',rename:'Rename',move:'Move',copy:'Copy',delete:'Delete',upload:'Upload'};
function promptAction(op,files=[]) {
  if(busy) return;
  const targets=op==='upload' ? files : visibleEntries.filter(e=>selected.has(e.path));
  const destination=op==='copy' || op==='move';
  const remove=op==='delete';
  const editing=destination || op==='rename' || op==='mkdir';
  const button=$('#accept'), cancel=$('#cancel'), progress=$('progress[aria-label="Operation progress"]');
  $('#title').textContent=verbs[op];
  $('#browseAgain').hidden=!destination && op!=='upload';
  $('#browseAgain').href=location.href;
  $('#detail').textContent=op==='mkdir' ? path : op==='upload' ? `To ${path}\n`+files.map(f=>f.name).join('\n') : targets.map(t=>t.path).join('\n');
  $('#field').hidden=!editing; field.required=editing;
  $('#field span').textContent=destination ? 'Destination folder (include the volume)' : 'Name';
  const rename=op==='rename' ? targets[0] : null;
  discardRename=rename ? ()=>renameDrafts.delete(rename.path) : null;
  field.value=destination ? path : rename ? renameDrafts.get(rename.path)??rename.name : '';
  field.oninput=rename ? ()=>{
    if(field.value===rename.name) discardRename();
    else renameDrafts.set(rename.path,field.value);
  } : null;
  $('#hint').textContent=remove ? 'Only files and empty folders can be deleted. This is permanent. There is no trash or undo.' : destination ? 'Example: HDD-Storage/Archive. Existing items won’t be replaced.' : 'Existing items won’t be replaced.';
  if(op==='move') $('#hint').textContent+=' Across drives, the original stays in a .hf-recovery-… folder beside its old path until manually cleared.';
  $('#error').textContent=''; progress.hidden=true;
  const action=remove ? 'Delete permanently' : op==='mkdir' ? 'Create folder' : verbs[op];
  button.textContent=action; button.className=remove ? 'hc-danger' : 'hc-primary';
  dialog.showModal();
  if(editing) {field.focus(); field.select();} else cancel.focus();
  $('#edit').onsubmit=async event=>{
    event.preventDefault();
    if(busy) return;
    const value=field.value;
    const parts=value.split('/');
    if(editing && ((!destination && parts.length!==1) || parts.some(p=>!p || p==='.' || p==='..'))) {
      $('#error').textContent=destination ? 'Enter a volume and optional folders without a leading or trailing slash.' : 'Enter a single name without slashes, other than . or ..';
      field.focus(); return;
    }
    const tasks=op==='mkdir' ? [{name:value}] : targets;
    const cancellable=destination || op==='upload';
    const transfer=cancellable ? new AbortController() : null;
    const from=path, signal=transfer?.signal;
    transferRequest=transfer;
    busy=button.disabled=field.disabled=true;
    cancel.disabled=!cancellable;
    if(cancellable) cancel.textContent='Stop transfer';
    progress.hidden=false; progress.max=tasks.length; progress.removeAttribute('value');
    $('#error').textContent='';
    let done=0, failure='', checkPaths=false, affected=[];
    const recovery=[];
    try {
      for(const item of tasks) {
        if(signal?.aborted) break;
        affected=destination ? [parent(item.path),value] : [from];
        button.textContent=`Working… ${done+1} / ${tasks.length}`;
        if(op==='upload') await api('upload?path='+encodeURIComponent(from+'/'+item.name),item,signal);
        else if(op==='mkdir') await api(op,{path:path+'/'+value});
        else if(remove) await api(op,{path:item.path,confirm:true});
        else if(op==='rename') await api('move',{path:item.path,to:parent(item.path)+'/'+value});
        else {
          const result=await api(op,{path:item.path,to:value+'/'+item.name},signal);
          if(result.recovery) recovery.push(result.recovery);
        }
        progress.value=++done;
      }
    } catch(error) {
      failure=`${tasks[done].name}: ${error.message}`;
      checkPaths=error.checkPaths===true || (cancellable && !(error instanceof RequestError));
    } finally {
      transferRequest=null;
      busy=button.disabled=cancel.disabled=field.disabled=false;
      progress.hidden=true; button.textContent=action; cancel.textContent='Cancel';
    }
    if(!dialog.open) return;
    const stopped=signal?.aborted;
    if(failure && !done && !checkPaths && !stopped && new URLSearchParams(location.hash.slice(1)).get('path')===path) {
      $('#error').textContent=failure; return;
    }
    if(!failure) discardRename?.();
    dialog.close(); selected.clear(); updateSelection();
    let summary=stopped ? `Stop requested. ${done} of ${tasks.length} confirmed complete.` : failure ? `${done} of ${tasks.length} completed. Stopped at ${failure}` : `${verbs[op]} complete.`;
    if(recovery.length) summary+=' Originals retained: '+recovery.join('; ');
    if(checkPaths || stopped) {
      const folders=[...new Set(affected)];
      if(recovery.length) summary+=' ·';
      summary+=op==='upload' ? ' Inspect the destination before retrying.' : ' Inspect the source and destination before retrying.';
      summary+=' The last transfer may have changed files.';
      // Refresh both folders, including one not shown in the current tab. Do not replay the write.
      busy=true;
      const refreshed=await Promise.allSettled(folders.map(folder=>api('list?'+new URLSearchParams({path:folder}))));
      busy=false;
      if(refreshed.some(result=>result.status==='rejected')) summary+=' A folder could not be refreshed.';
      await load(summary,folders);
    } else {
      if(!failure && !recovery.length) Hemo.toast(summary);
      await load(recovery.length || failure ? summary : '');
    }
  };
}
for(const op of ['mkdir','copy','move','rename','delete']) $('#'+op).onclick=()=>promptAction(op);
$('#upload').onclick=()=>$('#picker').click();
$('#picker').onchange=event=>{
  const files=Array.from(event.target.files); event.target.value='';
  if(files.length) promptAction('upload',files);
};
$('#cancel').onclick=()=>{
  if(busy) {
    if(transferRequest) {
      $('#cancel').disabled=true;
      transferRequest.abort();
    }
  } else { discardRename?.(); dialog.close(); }
};
dialog.oncancel=event=>{
  event.preventDefault();
  $('#cancel').click();
};
window.addEventListener('beforeunload',event=>{ if(busy || renameDrafts.size) {event.preventDefault(); event.returnValue=true;} });
load();
