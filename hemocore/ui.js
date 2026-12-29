/* hemo suite: shared behaviour. A classic script that defines window.Hemo. Put it in <head>
   so the theme is set before the first paint. It never builds markup from strings of data. */
(() => {
'use strict';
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
let mode = 'auto', control = null;
function readMode() {
  try {
    const found = /(?:^|;\s*)hemo_theme=(\w+)/.exec(document.cookie);
    if (found && modes.includes(found[1])) mode = found[1];
  } catch {}
}
function paint() {
  const light = mode === 'auto' ? bright.matches : mode === 'light';
  root.dataset.theme = light ? 'light' : 'dark';
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = light ? '#f6f8fc' : '#101319';
  if (control) tool(control, mode, 'Theme: ' + mode + '. Switch to ' + modes[(modes.indexOf(mode) + 1) % 3]);
}
function setTheme(next) {
  if (!modes.includes(next)) return;
  mode = next;
  try { document.cookie = 'hemo_theme=' + mode + ';path=/;max-age=31536000;samesite=lax'; } catch {}
  paint();
}
function theme(button) {
  control = button;
  button.onclick = () => setTheme(modes[(modes.indexOf(mode) + 1) % 3]);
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
    node.className = +value > 0 && tone ? 'hc-alert hc-' + tone : '';
  }
  function layout() {
    const focused = document.activeElement;
    const shown = items.filter(x => !hidden.has(x.id)), bar = shown.filter(x => !x.more);
    const fits = shown.length <= 5 && bar.length === shown.length;
    // More stands for the views it hides at this width: their alerts, and the open one.
    const within = shown.filter(x => x.more || phone.matches && !fits && bar.indexOf(x) >= 4);
    let replacement, overflowedFocus = false;
    for (const x of items) {
      const nodes = links.get(x.id), overflow = within.includes(x);
      const low = nodes.at(-1), top = x.more ? null : nodes[0];
      low.hidden = !overflow;
      if (top) {
        top.hidden = hidden.has(x.id);
        top.classList.toggle('hc-wide', overflow);
        if (focused === top) overflowedFocus = overflow;
        if (focused === low && !overflow && !top.hidden) replacement = top;
      }
    }
    more.hidden = within.length === 0;
    if (more.hidden) close();
    if (mount.contains(focused) && (focused.hidden || overflowedFocus)) {
      // A resize or show() can remove the focused control. Prefer the same
      // destination, then More, then the active or first remaining bar link.
      (replacement || (!more.hidden ? more : mount.querySelector(':scope > a[aria-current]:not([hidden])') ||
        mount.querySelector(':scope > a:not([hidden])')))?.focus();
    }
    const inside = within.filter(x => alerts.has(x.id)).map(x => alerts.get(x.id));
    mark(more.lastChild, inside.reduce((n, x) => n + x.value, 0) || '', inside.some(x => x.tone === 'bad') ? 'bad' : inside[0]?.tone);
    if (within.some(x => x.id === current)) more.setAttribute('aria-current', 'true');
    else more.removeAttribute('aria-current');
  }
  function select(id) {
    current = id;
    for (const [key, nodes] of links) for (const a of nodes) {
      if (key === id) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    layout();
    close(menu.contains(document.activeElement));
  }
  for (const item of items) {
    if (!item.more) mount.append(link(item));
    menu.append(link(item));
  }
  mount.append(more, menu);
  more.onclick = () => { if (menu.hidden) open(); else close(false); };
  menu.addEventListener('click', e => {
    if (!e.defaultPrevented && e.target.closest('a') && !(e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) {
      close(e.detail === 0 && menu.contains(document.activeElement));
    }
  });
  mount.addEventListener('focusout', e => {
    if (inMore(e.target) && !inMore(e.relatedTarget)) close(false);
  });
  document.addEventListener('click', e => { if (!inMore(e.target)) close(false); });
  mount.addEventListener('keydown', e => {
    if (e.defaultPrevented || !inMore(e.target)) return;
    if (e.key === 'Escape' && !menu.hidden) {
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (e.target === more && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      open(e.key === 'ArrowUp');
    } else if (!menu.hidden && menu.contains(e.target)) {
      const choices = options(), index = choices.indexOf(e.target), count = choices.length;
      let next;
      if (e.key === 'ArrowDown') next = (index + 1) % count;
      else if (e.key === 'ArrowUp') next = (index + count - 1) % count;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = count - 1;
      else return;
      e.preventDefault();
      choices[next]?.focus();
    }
  });
  phone.addEventListener('change', layout);
  layout();
  return {
    select,
    get current() { return current; },
    // tone (warn, bad, info) turns a plain count into an alert.
    count(id, value, tone) {
      for (const a of links.get(id) || []) mark(a.lastChild, value, tone);
      if (tone && +value > 0) alerts.set(id, { value: +value, tone }); else alerts.delete(id);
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
const states = { live: ['ok', 'Live'], connecting: ['warn', 'Connecting…'], paused: ['', 'Paused'], offline: ['bad', 'Offline'] };
function status(node, state, text) {
  const [tone, word] = states[state];
  node.classList.add('hc-status', 'hc-dot');
  for (const x of ['ok', 'warn', 'bad']) node.classList.toggle('hc-' + x, x === tone);
  put(node, text || word);
}
function toast(message, bad) {
  const node = el('div', message, 'hc-toast' + (bad ? ' hc-bad' : ''));
  node.setAttribute('role', bad ? 'alert' : 'status');
  const open = [...document.querySelectorAll('dialog[open]')].pop();
  (open || document.body).append(node);
  setTimeout(() => node.remove(), bad ? 6000 : 2600);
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
    if (e.defaultPrevented || e.isComposing) return;
    const slash = e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey;
    const palette = (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k';
    if (!slash && !palette) return;
    const input = typeof find === 'function' ? find() : find;
    if (!input || !input.checkVisibility({ visibilityProperty: true })) return;
    const path = e.composedPath();
    if ((slash || !path.includes(input)) && path.some(node =>
      node instanceof Element && (node.isContentEditable || Element.prototype.matches.call(node, 'input,select,textarea,[role="textbox"],[role="combobox"]')))) return;
    const dialog = path.find(node => node instanceof HTMLDialogElement && node.open);
    if (dialog ? input.closest('dialog[open]') !== dialog : document.querySelector('dialog[open]')) return;
    input.focus();
    if (!input.matches(':focus')) return;
    e.preventDefault();
    input.select();
  });
}
window.Hemo = Object.freeze({ shapes, icon, el, put, label, tool, theme, setTheme, get mode() { return mode; }, nav, status, toast, confirm, searchKey });
})();
