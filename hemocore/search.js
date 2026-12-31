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
  function contains(value, query) {
    const n = value.length * 2, q = query.length * 2;
    const memory = scratch(n + q);
    const view = new DataView(memory.buffer, ptr, memory.byteLength);
    writeUnits(view, 0, value);
    writeUnits(view, n, query);
    return !!ex.hc_contains(ptr, n, ptr + n, q);
  }
  const BATCH_ROWS = 256, BATCH_UNITS = 16384;
  function searchMatches(values, query) {
    const result = new Uint8Array(values.length);
    if (typeof ex.hc_search_batch !== 'function' || query.length > BATCH_UNITS) {
      for (let i = 0; i < values.length; i++) result[i] = contains(values[i], query) ? 1 : 0;
      return result;
    }
    if (values.length === 1) {
      result[0] = contains(values[0], query) ? 1 : 0;
      return result;
    }
    let index = 0;
    while (index < values.length) {
      const start = index;
      let units = 0, textBytes = 0;
      while (index < values.length && index - start < BATCH_ROWS) {
        const size = values[index].length;
        if (size > BATCH_UNITS) break;
        if (index > start && units + size > BATCH_UNITS) break;
        units += size;
        textBytes += size * 2;
        index++;
      }
      if (index === start) {
        result[index] = contains(values[index], query) ? 1 : 0;
        index++;
        continue;
      }
      const count = index - start;
      const endsOffset = Math.ceil(textBytes / 4) * 4;
      const matchesOffset = endsOffset + count * 4;
      const queryOffset = Math.ceil((matchesOffset + count) / 4) * 4;
      const queryBytes = query.length * 2;
      const memory = scratch(queryOffset + queryBytes);
      const view = new DataView(memory.buffer, ptr, memory.byteLength);
      let offset = 0;
      for (let i = 0; i < count; i++) {
        const value = values[start + i];
        writeUnits(view, offset, value);
        offset += value.length * 2;
        view.setUint32(endsOffset + i * 4, offset, true);
      }
      writeUnits(view, queryOffset, query);
      let ok = false;
      try {
        const matched = ex.hc_search_batch(ptr, textBytes, ptr + endsOffset, count,
          ptr + queryOffset, queryBytes, ptr + matchesOffset, count);
        ok = matched >= 0 && matched <= count;
      } catch (_) { ok = false; }
      if (!ok) {
        for (let i = 0; i < count; i++)
          result[start + i] = contains(values[start + i], query) ? 1 : 0;
        continue;
      }
      for (let i = 0; i < count; i++)
        result[start + i] = memory[matchesOffset + i] ? 1 : 0;
    }
    return result;
  }
  return {
    contains,
    searchMatches,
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
  const cached = new WeakMap();
  let lastQuery = null;
  function resetRows() {
    for (const row of filtered) row.removeAttribute('data-hc-filtered');
    filtered.clear();
    lastQuery = null;
  }
  function refresh() {
    // Preserve browser Unicode lowercasing without normalization or case-fold substitution.
    const query = input.value.toLowerCase(), rows = list.querySelectorAll('[data-hc-name]');
    const facts = new Uint8Array(rows.length);
    const incremental = lastQuery !== null && query.startsWith(lastQuery);
    const pending = [], names = [];
    for (const [i, row] of rows.entries()) {
      if (row.hidden) {
        if (filtered.delete(row)) row.removeAttribute('data-hc-filtered');
        continue;
      }
      const raw = row.dataset.hcName;
      let record = cached.get(row);
      const changed = !record || record.name !== raw;
      if (changed) {
        record = { name: raw, lower: raw.toLowerCase() };
        cached.set(row, record);
      }
      if (incremental && !changed && filtered.has(row)) {
        facts[i] = 1;
        continue;
      }
      facts[i] = 1;
      pending.push(i, row);
      names.push(record.lower);
    }
    if (names.length) {
      const matches = hc.searchMatches(names, query);
      for (let i = 0; i < names.length; i++) {
        const row = pending[i * 2 + 1];
        if (matches[i]) {
          facts[pending[i * 2]] = 2;
          if (filtered.delete(row)) row.removeAttribute('data-hc-filtered');
        } else if (!filtered.has(row)) {
          filtered.add(row);
          row.setAttribute('data-hc-filtered', '');
        }
      }
    }
    for (const row of [...filtered]) {
      if (!list.contains(row) || !row.hasAttribute('data-hc-name')) {
        row.removeAttribute('data-hc-filtered');
        filtered.delete(row);
      }
    }
    lastQuery = query;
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
