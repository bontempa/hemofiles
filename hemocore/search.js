// Local filtering only. Host owns the list, permissions and navigation.
// Inlined into the classic UI script and the standalone search module by snapshot.py.
// No fetch, eval, JS fallback, global registration or mutable caller memory.
function bootBrowserPolicy() {
  const bytes = Uint8Array.from(atob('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'), char => char.charCodeAt(0));
  const ex = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
  ex.__wasm_call_ctors();
  if (ex.hc_version() !== 1) throw new Error('Incompatible hemo-core browser ABI');
  for (const name of ['hc_nav_visibility', 'hc_search_tally', 'hc_confirm_accepted', 'hc_shortcut_dialog']) {
    if (typeof ex[name] !== 'function') throw new Error('Regenerate assets with matching hemo-core browser WASM');
  }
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
    navVisibility: ex.hc_nav_visibility,
    navAlert: ex.hc_nav_alert,
    searchTally(rows) {
      const n = rows.length, offset = Math.ceil(n / 4) * 4;
      const memory = scratch(offset + 8);
      memory.set(rows);
      ex.hc_search_tally(ptr, n, ptr + offset, 2);
      const view = new DataView(memory.buffer, ptr + offset, 8);
      return [view.getUint32(0, true), view.getUint32(4, true)];
    },
    searchSummary: ex.hc_search_summary,
    searchEscape: ex.hc_search_escape,
    themeMode: value => textCall(ex.hc_theme_mode, value),
    themeNext: ex.hc_theme_next,
    themeLight: ex.hc_theme_light,
    status: name => textCall(ex.hc_status, name),
    toastMs: ex.hc_toast_ms,
    confirmAccepted: ex.hc_confirm_accepted,
    shortcut: (key, ...args) => textCall(ex.hc_shortcut, key, ...args),
    shortcutDialog: ex.hc_shortcut_dialog,
    shortcutTarget: ex.hc_shortcut_target
  };
}
let policy;
export function mountSearch(slot, list, label = 'Search') {
  if (slot.childNodes.length || slot.contains(list) || list.contains(slot)) {
    throw new Error('Provide a separate empty search mount');
  }
  const hc = policy ??= bootBrowserPolicy();
  const bar = document.createElement('div');
  bar.className = 'hc-search';
  bar.setAttribute('role', 'search');
  bar.setAttribute('aria-label', label);
  const caption = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'search';
  input.name = 'filter';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.placeholder = 'Filter by name…';
  caption.append(label, input);
  const clear = document.createElement('button');
  clear.type = 'button';
  clear.textContent = 'Clear';
  const status = document.createElement('output');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  bar.append(caption, clear, status);
  slot.append(bar);

  const filtered = new Set();
  function resetRows() {
    for (const row of filtered) row.removeAttribute('data-hc-filtered');
    filtered.clear();
  }
  function refresh() {
    resetRows();
    // Preserve browser Unicode lowercasing without normalization or case-fold substitution.
    const query = input.value.toLowerCase(), rows = list.querySelectorAll('[data-hc-name]');
    const facts = new Uint8Array(rows.length);
    for (const [i, row] of rows.entries()) {
      if (row.hidden) continue;
      if (hc.contains(row.dataset.hcName.toLowerCase(), query)) facts[i] = 2;
      else {
        facts[i] = 1;
        filtered.add(row);
        row.setAttribute('data-hc-filtered', '');
      }
    }
    const [total, matched] = hc.searchTally(facts);
    status.textContent = ['No items', 'No matches', `${matched} of ${total}`][hc.searchSummary(total, matched)];
  }
  function reset() {
    input.value = '';
    refresh();
    input.focus();
  }
  input.addEventListener('input', refresh);
  input.addEventListener('keydown', event => {
    if (hc.searchEscape(event.key === 'Escape', event.isComposing, !!input.value)) {
      event.preventDefault();
      event.stopPropagation();
      reset();
    }
  });
  clear.addEventListener('click', reset);
  refresh();
  return { refresh, destroy() { resetRows(); bar.remove(); } };
}
