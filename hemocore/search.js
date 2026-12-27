// Local filtering only. Host owns the list, permissions and navigation.
export function mountSearch(slot, list, label = 'Search') {
  if (slot.childNodes.length || slot.contains(list) || list.contains(slot)) {
    throw new Error('Provide a separate empty search mount');
  }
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
    const query = input.value.toLowerCase();
    let total = 0;
    for (const row of list.querySelectorAll('[data-hc-name]')) {
      if (row.hidden) continue;
      total++;
      if (!row.dataset.hcName.toLowerCase().includes(query)) {
        filtered.add(row);
        row.setAttribute('data-hc-filtered', '');
      }
    }
    status.textContent = !total ? 'No items' : filtered.size === total
      ? 'No matches' : `${total - filtered.size} of ${total}`;
  }
  function reset() {
    input.value = '';
    refresh();
    input.focus();
  }
  input.addEventListener('input', refresh);
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.isComposing && input.value) {
      event.preventDefault();
      event.stopPropagation();
      reset();
    }
  });
  clear.addEventListener('click', reset);
  refresh();
  return { refresh, destroy() { resetRows(); bar.remove(); } };
}
