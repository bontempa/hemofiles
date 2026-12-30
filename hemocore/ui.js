/* hemo suite: shared behaviour. A classic script that defines window.Hemo. Put it in <head>
   so the theme is set before the first paint. It never builds markup from strings of data. */
(() => {
'use strict';
// Inlined into the classic UI script and the standalone search module by snapshot.py.
// No fetch, eval, JS fallback, global registration or mutable caller memory.
function bootBrowserPolicy() {
  const bytes = Uint8Array.from(atob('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'), char => char.charCodeAt(0));
  const ex = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
  ex.__wasm_call_ctors();
  if (ex.hc_version() !== 1) throw new Error('Incompatible hemo-core browser ABI');
  const utf8 = new TextEncoder();
  let ptr = 0, capacity = 0;
  function scratch(size) {
    if (size > capacity || !ptr) {
      if (ptr) ex.blood_free(ptr, capacity);
      ptr = 0;
      capacity = Math.max(64, size);
      ptr = ex.blood_alloc(capacity, 16) >>> 0;
      if (!ptr) throw new Error('Out of hemo-core browser memory');
    }
    return new Uint8Array(ex.memory.buffer, ptr, size);
  }
  function textCall(fn, value, ...args) {
    const input = utf8.encode(value);
    scratch(input.length).set(input);
    return fn(ptr, input.length, ...args);
  }
  function writeUnits(view, start, text) {
    for (let i = 0; i < text.length; i++) view.setUint16(start + i * 2, text.charCodeAt(i), true);
  }
  return {
    contains(value, query) {
      const n = value.length * 2, q = query.length * 2;
      const memory = scratch(n + q);
      const view = new DataView(memory.buffer, ptr, memory.byteLength);
      writeUnits(view, 0, value);
      writeUnits(view, n, query);
      return !!ex.hc_contains(ptr, n, ptr + n, q);
    },
    navLayout(rows, counts, compact) {
      const n = rows.length, offset = Math.ceil(n * 2 / 8) * 8;
      const memory = scratch(offset + 8 * n);
      memory.set(rows);
      const view = new DataView(memory.buffer, ptr + offset, 8 * n);
      for (let i = 0; i < n; ++i) view.setFloat64(i * 8, counts[i], true);
      const tone = ex.hc_nav_layout(ptr, n, ptr + n, n, compact);
      const total = ex.hc_nav_badge(ptr + n, n, ptr + offset, n);
      const menu = ex.hc_nav_menu(ptr + n, n);
      return { layout: memory.slice(n, 2 * n), tone, total, menu };
    },
    navKey: ex.hc_nav_key,
    navFocus: ex.hc_nav_focus,
    navDisclosure: ex.hc_nav_disclosure,
    navAlert: ex.hc_nav_alert,
    searchSummary: ex.hc_search_summary,
    searchEscape: ex.hc_search_escape,
    themeMode: value => textCall(ex.hc_theme_mode, value),
    themeNext: ex.hc_theme_next,
    themeLight: ex.hc_theme_light,
    status: name => textCall(ex.hc_status, name),
    toastMs: ex.hc_toast_ms,
    shortcut: (key, ...args) => textCall(ex.hc_shortcut, key, ...args),
    shortcutTarget: ex.hc_shortcut_target
  };
}
const hc = bootBrowserPolicy();
const root = document.documentElement;
const shapes = {
  overview: 'M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z',
  activity: 'M2 12h5l4-9 4 18 3-9h4',
  waiting: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v6l4 2',
  review: 'M4 4h16v12h-9l-4 4v-4H4zM12 7v4m0 2v.1',
  settings: 'M4 7h9m5 0h2M4 17h2m5 0h9M13 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M6 17a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
  processes: 'M4 6h2m3 0h11M4 12h2m3 0h11M4 18h2m3 0h11',
  storage: 'M2 13l4-9h12l4 9v6H2zM2 13h20M6 16h1m3 0h1',
  network: 'M7 3v18m-5-5 5 5 5-5M17 21V3m-5 5 5-5 5 5',
  hardware: 'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3M9 19v3m6-3v3',
  alerts: 'M5 11a7 7 0 0 1 14 0v3l2 3H3l2-3zM10 21h4',
  checks: 'M21 12a9 9 0 1 1-4-7M8 11l4 4 10-11',
  temperature: 'M9 14V5a3 3 0 1 1 6 0v9a5 5 0 1 1-6 0M12 9v9m7-12h2m-2 5h2',
  stacks: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  containers: 'M2 6h20v12H2zM7 9v6m5-6v6m5-6v6',
  images: 'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M8 4l9 5',
  volumes: 'M3 6a9 4 0 1 0 18 0 9 4 0 1 0-18 0v12a9 4 0 0 0 18 0V6M3 12a9 4 0 0 0 18 0',
  networks: 'M9 2h6v6H9zM12 8v4M5 16v-4h14v4M2 16h6v6H2zm14 0h6v6h-6z',
  history: 'M3 4v6h6M3 10a9 9 0 1 1 1 7M12 7v6l4 2',
  cpu: 'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3M9 19v3m6-3v3',
  memory: 'M2 5h20v12H2zM6 9v4m4-4v4m4-4v4m4-4v4M5 17v3m5-3v3m4-3v3m5-3v3',
  more: 'M4 6h16M4 12h16M4 18h16',
  logout: 'M10 3H4v18h6M9 12h13m-5-5 5 5-5 5',
  refresh: 'M20 4v6h-6m6 0a8.5 8.5 0 1 0-2 8',
  close: 'M5 5l14 14M19 5 5 19',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  open: 'M14 3h7v7m0-7L10 14M9 5H4v15h15v-5',
  go: 'M4 12h16m-6-6 6 6-6 6',
  wrap: 'M3 5h18M3 11h14a4 4 0 0 1 0 8h-5m3-3-3 3 3 3M3 18h4',
  copy: 'M9 9h12v12H9zM5 15H3V3h12v2',
  download: 'M12 2v13m-5-5 5 5 5-5M3 16v5h18v-5',
  upload: 'M12 15V2m-5 5 5-5 5 5M3 14v6h18v-6',
  deploy: 'M12 15V2m-5 5 5-5 5 5M3 14v6h18v-6',
  start: 'M6 4l14 8-14 8z',
  pause: 'M7 5h3v14H7zm7 0h3v14h-3z',
  restart: 'M4 4v6h6M4 10a8.5 8.5 0 1 1 2 8',
  stop: 'M5 5h14v14H5z',
  add: 'M12 5v14M5 12h14',
  folder: 'M2 5h8l2 3h10v12H2z',
  file: 'M5 2h9l5 5v15H5zM14 2v6h5',
  auto: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 3v18m3-17v16m3-14v12',
  dark: 'M21 14A9 9 0 1 1 10 3a9 9 0 0 0 11 11',
  light: 'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2'
};
// Parsing one constant gives nodes the SVG namespace without naming its address.
const drawing = new DOMParser().parseFromString('<svg viewBox="0 0 24 24" aria-hidden="true" class="hc-icon"><path></path></svg>', 'text/html').body.firstChild;
function icon(name) {
  const node = document.importNode(drawing, true);
  node.firstChild.setAttribute('d', shapes[name] || '');
  return node;
}
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null && text !== '') node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
const put = (node, text) => { if (node.textContent !== String(text)) node.textContent = text; };
function label(node, text) {
  node.title = text;
  node.setAttribute('aria-label', text);
}
// Turn a button into a square icon button with an accessible name.
function tool(button, name, text) {
  button.classList.add('hc-tool');
  label(button, text);
  button.replaceChildren(icon(name));
  return button;
}

// Theme. A cookie, unlike local storage, is shared by apps on different ports of one host.
const modes = ['auto', 'dark', 'light'], bright = matchMedia('(prefers-color-scheme:light)');
let mode = 0, control = null;
function readMode() {
  try {
    const found = /(?:^|;\s*)hemo_theme=(\w+)/.exec(document.cookie);
    if (found) {
      const next = hc.themeMode(found[1]);
      if (next < modes.length) mode = next;
    }
  } catch {}
}
function paint() {
  const light = hc.themeLight(mode, bright.matches);
  root.dataset.theme = light ? 'light' : 'dark';
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = light ? '#f6f8fc' : '#101319';
  if (control) tool(control, modes[mode], 'Theme: ' + modes[mode] + '. Switch to ' + modes[hc.themeNext(mode)]);
}
function setTheme(next) {
  if (typeof next !== 'string') return;
  const code = hc.themeMode(next);
  if (code >= modes.length) return;
  mode = code;
  try { document.cookie = 'hemo_theme=' + modes[mode] + ';path=/;max-age=31536000;samesite=lax'; } catch {}
  paint();
}
function theme(button) {
  control = button;
  button.onclick = () => setTheme(modes[hc.themeNext(mode)]);
  paint();
}
const reread = () => { if (!document.hidden) { readMode(); paint(); } };
bright.addEventListener('change', paint);
document.addEventListener('visibilitychange', reread);
addEventListener('pageshow', reread);
readMode();
paint();

/* Navigation. items: {id, title, icon, href, more}. Items marked more always sit in the menu.
   On phones the bar keeps the first four and moves the rest there too. */
function nav(mount, items) {
  mount.classList.add('hc-nav');
  const links = new Map(), hidden = new Set(), alerts = new Map(), phone = matchMedia('(max-width:800px)'), menu = el('div', '', 'hc-menu'), more = el('button');
  let current = '';
  more.type = 'button';
  more.append(icon('more'), el('span', 'More'), el('small'));
  more.setAttribute('aria-expanded', 'false');
  menu.hidden = true;
  menu.id = (mount.id || 'hc') + '-more';
  more.setAttribute('aria-controls', menu.id);
  const inMore = node => more.contains(node) || menu.contains(node);
  const options = () => [...menu.children].filter(a => !a.hidden);
  function close(focus) {
    if (menu.hidden) return;
    menu.hidden = true;
    more.setAttribute('aria-expanded', 'false');
    if (focus) more.focus();
  }
  function open(last = false) {
    menu.hidden = false;
    more.setAttribute('aria-expanded', 'true');
    const choices = options();
    (last ? choices.at(-1) : choices[0])?.focus();
  }
  function disclosure(event, eligible = true, restoreFocus = false) {
    const action = hc.navDisclosure(event, (!menu.hidden ? 1 : 0) | (eligible ? 2 : 0) | (restoreFocus ? 4 : 0));
    if (action === 1) open();
    else if (action) close(action === 3);
  }
  function link(item) {
    const a = el('a');
    a.href = item.href || '#' + item.id;
    a.append(icon(item.icon || item.id), el('span', item.title), el('small'));
    if (!links.has(item.id)) links.set(item.id, []);
    links.get(item.id).push(a);
    return a;
  }
  function mark(node, value, tone) {
    put(node, value ?? '');
    node.className = hc.navAlert(+value, !!tone) ? 'hc-alert hc-' + tone : '';
  }
  function layout() {
    const focused = document.activeElement;
    const badges = items.map(x => alerts.get(x.id));
    const plan = hc.navLayout(items.map((x, i) =>
      (!hidden.has(x.id) ? 1 : 0) | (x.more ? 2 : 0) | (x.id === current ? 4 : 0) |
      (badges[i] ? 8 : 0) | (badges[i]?.tone === 'bad' ? 16 : 0)),
      badges.map(b => b?.value ?? 0), phone.matches);
    let replacement;
    // Toggle visibility here rather than in CSS so layout can capture focus before hiding it.
    for (const [i, x] of items.entries()) {
      const nodes = links.get(x.id), placement = plan.layout[i];
      const low = nodes.at(-1), top = x.more ? null : nodes[0];
      low.hidden = !(placement & 2);
      if (top) {
        top.hidden = !(placement & 1);
        if (focused === low && !top.hidden) replacement = top;
      }
      for (const a of nodes) {
        if (placement & 4) a.setAttribute('aria-current', 'page');
        else a.removeAttribute('aria-current');
      }
    }
    more.hidden = !(plan.menu & 1);
    if (more.hidden) close();
    if (mount.contains(focused) && focused.hidden) {
      // A resize or show() can remove the focused control. Prefer the same
      // destination, then More, then the active or first remaining bar link.
      const target = hc.navFocus((replacement ? 1 : 0) | (!more.hidden ? 2 : 0));
      (target === 1 ? replacement : target === 2 ? more : mount.querySelector(':scope > a[aria-current]:not([hidden])') ||
        mount.querySelector(':scope > a:not([hidden])'))?.focus();
    }
    mark(more.lastChild, plan.total || '', plan.tone === 1 ? 'bad' : badges[plan.tone - 2]?.tone);
    if (plan.menu & 2) more.setAttribute('aria-current', 'true');
    else more.removeAttribute('aria-current');
  }
  function select(id) {
    current = id;
    layout();
    disclosure(4, true, menu.contains(document.activeElement));
  }
  for (const item of items) {
    if (!item.more) mount.append(link(item));
    menu.append(link(item));
  }
  mount.append(more, menu);
  more.onclick = () => disclosure(0);
  menu.addEventListener('click', e => {
    disclosure(1, !e.defaultPrevented && e.target.closest('a') && !(e.ctrlKey || e.metaKey || e.shiftKey || e.altKey),
      e.detail === 0 && menu.contains(document.activeElement));
  });
  mount.addEventListener('focusout', e => {
    disclosure(2, inMore(e.target) && !inMore(e.relatedTarget));
  });
  document.addEventListener('click', e => disclosure(3, !inMore(e.target)));
  mount.addEventListener('keydown', e => {
    if (e.defaultPrevented || !inMore(e.target)) return;
    const choices = options();
    const key = ['Escape', 'ArrowDown', 'ArrowUp', 'Home', 'End'].indexOf(e.key) + 1;
    const action = hc.navKey(key, e.ctrlKey || e.metaKey || e.shiftKey || e.altKey,
      !menu.hidden, e.target === more, choices.indexOf(e.target), menu.contains(e.target) ? choices.length : 0);
    if (action === -1) return;
    e.preventDefault();
    if (action === -2) {
      e.stopPropagation();
      close(true);
    } else if (action < -2) open(action === -4);
    else choices[action]?.focus();
  });
  phone.addEventListener('change', layout);
  layout();
  return {
    select,
    get current() { return current; },
    // tone (warn, bad, info) turns a plain count into an alert.
    count(id, value, tone) {
      for (const a of links.get(id) || []) mark(a.lastChild, value, tone);
      if (hc.navAlert(+value, !!tone)) alerts.set(id, { value: +value, tone }); else alerts.delete(id);
      layout();
    },
    show(id, on) {
      if (hidden.has(id) !== on) return;
      if (on) hidden.delete(id); else hidden.add(id);
      layout();
    }
  };
}

// One vocabulary for the connection: live, connecting, paused, offline.
const states = [['ok', 'Live'], ['warn', 'Connecting…'], ['', 'Paused'], ['bad', 'Offline']];
function status(node, state, text) {
  const [tone, word] = states[hc.status(state)];
  node.classList.add('hc-status', 'hc-dot');
  for (const x of ['ok', 'warn', 'bad']) node.classList.toggle('hc-' + x, x === tone);
  put(node, text || word);
}
function toast(message, bad) {
  const node = el('div', message, 'hc-toast' + (bad ? ' hc-bad' : ''));
  node.setAttribute('role', bad ? 'alert' : 'status');
  const open = [...document.querySelectorAll('dialog[open]')].pop();
  (open || document.body).append(node);
  setTimeout(() => node.remove(), hc.toastMs(!!bad));
}
let serial = 0;
// Resolves true only when the named button was pressed. Cancel has the first focus.
function confirm({ title, note, items = [], accept = 'Continue', danger }) {
  return new Promise(done => {
    const box = el('dialog', '', 'hc-dialog'), head = el('h2', title), row = el('div', '', 'hc-buttons');
    const no = el('button', 'Cancel'), yes = el('button', accept, danger ? 'hc-danger' : 'hc-primary');
    let answer = false;
    head.id = 'hc-ask-' + ++serial;
    box.setAttribute('aria-labelledby', head.id);
    box.append(head);
    if (note) box.append(el('p', note));
    if (items.length) {
      const list = el('ul');
      for (const x of items) list.append(el('li', x));
      box.append(list);
    }
    no.type = yes.type = 'button';
    no.autofocus = true;
    no.onclick = () => box.close();
    yes.onclick = () => { answer = true; box.close(); };
    row.append(no, yes);
    box.append(row);
    box.onclose = () => { box.remove(); done(answer); };
    document.body.append(box);
    box.showModal();
  });
}
// "/" and Ctrl/Cmd+K reach the page's search box.
function searchKey(find) {
  document.addEventListener('keydown', e => {
    const kind = hc.shortcut(e.key.toLowerCase(), (e.ctrlKey || e.metaKey ? 1 : 0) | (e.shiftKey ? 2 : 0) |
      (e.altKey ? 4 : 0), e.defaultPrevented || e.isComposing);
    if (!kind) return;
    const input = typeof find === 'function' ? find() : find;
    if (!input || !input.checkVisibility({ visibilityProperty: true })) return;
    const path = e.composedPath();
    const editing = path.some(node =>
      node instanceof Element && (node.isContentEditable || Element.prototype.matches.call(node, 'input,select,textarea,[role="textbox"],[role="combobox"]')));
    const dialog = path.find(node => node instanceof HTMLDialogElement && node.open);
    if (!hc.shortcutTarget(kind, true, path.includes(input), editing,
      dialog ? input.closest('dialog[open]') !== dialog : !!document.querySelector('dialog[open]'))) return;
    input.focus();
    if (!input.matches(':focus')) return;
    e.preventDefault();
    input.select();
  });
}
window.Hemo = Object.freeze({ shapes, icon, el, put, label, tool, theme, setTheme, get mode() { return modes[mode]; }, nav, status, toast, confirm, searchKey });
})();
