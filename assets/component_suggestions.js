// A single open list per active description. Keep the menu inside its modal
// dialog, above scrolling tables, without attaching listeners to detached rows.
const componentSuggestInputs = new WeakSet();
let componentSuggestId = 0;

// A description search in the component library compares observed rates.
// Each option keeps the actual quantity unit and the original price precision.
function libraryOptionText(item) {
  const unit = (item.uom || '').trim();
  const per = unit.toUpperCase() === 'M' ? 'per m' : unit.toUpperCase() === 'EA' ? 'each' : unit ? 'per ' + unit : '';
  const price = item.unit_material == null ? 'Price not set' : [dedicatedPriceLabel(item.unit_material), per].join(' ').trim();
  const labour = item.labor_source === 'unset' ? 'Labour not set' :
    [(item.labor_pricing === 'fixed' ? dedicatedPriceLabel(item.unit_labor_price) + ' fixed' :
      dedicatedHours.format(item.unit_hours) + ' hrs'), per].join(' ').trim();
  const count = dedicatedCount(Number(item.usage_count || 0), 'row');
  const spec = [item.size, unit].filter(Boolean).join(' / ');
  const values = [spec, price, labour].filter(Boolean).map(part => '<span>' + escapeHtml(part) + '</span>');
  const existing = item.dedicated_component_id
    ? '<div class="component-existing">Open existing · ' + escapeHtml(item.short_name) + '</div>' : '';
  return '<div class="component-match-heading"><strong>' + escapeHtml(item.description) +
    '</strong><small>' + escapeHtml(count) + '</small></div>' +
    '<div class="component-match-detail">' + values.join('') + '</div>' + existing;
}

function componentOptionText(item, scope) {
  if (scope === 'library') return libraryOptionText(item);
  const shared = Boolean(item.dedicated_component_id);
  const unpriced = item.unit_material == null;
  const label = shared ? item.short_name : 'Catalog';
  const action = shared ? (unpriced ? 'Needs price' : 'Link') :
    item.usage_count === 1 ? '1 row' : Number(item.usage_count).toLocaleString('en-AU') + ' rows';
  const price = unpriced ? 'Price not set' : dedicatedPriceLabel(item.unit_material);
  const labour = item.labor_source === 'unset' ? 'Labour not set' : item.labor_pricing === 'fixed'
    ? dedicatedPriceLabel(item.unit_labor_price) + ' fixed' : dedicatedHours.format(item.unit_hours) + ' hrs';
  return '<div class="component-match-heading"><strong>' + escapeHtml(label) + '</strong><small>' +
    escapeHtml(action) + '</small></div><div class="component-match-name">' + escapeHtml(item.description) +
    '</div><div class="component-match-detail">' +
    [item.size, item.uom, price, labour].filter(Boolean).map(escapeHtml).join(' · ') + '</div>';
}

function bindComponentSuggestions(input, {scope, enabled, onSelect}) {
  if (componentSuggestInputs.has(input)) return;
  componentSuggestInputs.add(input);
  const id = 'component-results-' + (++componentSuggestId);
  input.setAttribute('role', 'combobox');
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  let list, timer, active = -1, items = [], controller;

  function dismiss() {
    clearTimeout(timer);
    controller?.abort();
    controller = null;
    list?.remove();
    list = null;
    items = [];
    active = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-controls');
    input.removeAttribute('aria-activedescendant');
  }
  function position() {
    if (!list) return;
    const bounds = input.getBoundingClientRect();
    const view = window.visualViewport;
    const left = view?.offsetLeft || 0, top = view?.offsetTop || 0;
    const right = left + (view?.width || window.innerWidth);
    const bottom = top + (view?.height || window.innerHeight);
    if (!input.isConnected || bounds.bottom < top || bounds.top > bottom ||
        bounds.left > right || bounds.right < left) return dismiss();
    const below = bottom - bounds.bottom - 14, above = bounds.top - top - 14;
    const up = below < 220 && above > below;
    const width = Math.min(right - left - 20, scope === 'library' ? bounds.width : Math.max(420, bounds.width));
    list.style.width = width + 'px';
    const maxHeight = scope === 'library' ? 326 : 340;
    list.style.maxHeight = Math.max(70, Math.min(maxHeight, up ? above : below)) + 'px';
    list.style.left = Math.max(left + 10, Math.min(bounds.left, right - width - 10)) + 'px';
    list.style.top = (up ? bounds.top - list.offsetHeight - 5 : bounds.bottom + 5) + 'px';
  }
  function highlight(index) {
    if (index < 0 || index >= items.length) return;
    if (active >= 0) list.children[active].setAttribute('aria-selected','false');
    active = index;
    const option = list.children[index];
    option.setAttribute('aria-selected','true');
    input.setAttribute('aria-activedescendant', option.id);
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
    }
  }
  function choose(index) {
    const item = items[index];
    if (!item || !enabled() || !input.isConnected || input.disabled || input.readOnly) return;
    if (scope === 'detail' && item.unit_material == null) return;
    dismiss();
    Promise.resolve(onSelect(item)).catch(error => toast(error.message, true));
  }
  function display(dialog, results, note, signal) {
    items = results;
    list = document.createElement('div');
    list.id = id;
    list.className = 'component-suggestions';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', 'Component suggestions');
    if (typeof list.showPopover === 'function') list.setAttribute('popover','manual');
    for (const [index, item] of items.entries()) {
      const option = document.createElement('div');
      option.id = id + '-' + index;
      option.setAttribute('role','option');
      option.setAttribute('aria-selected','false');
      if (scope === 'detail' && item.unit_material == null) option.setAttribute('aria-disabled','true');
      option.innerHTML = componentOptionText(item, scope);
      option.addEventListener('click', () => choose(index));
      list.append(option);
    }
    if (!items.length) {
      const status = document.createElement('div');
      status.setAttribute('role', 'status');
      status.textContent = note;
      list.append(status);
    }
    // Keep typing focus on the combobox during a mouse or touch selection.
    list.addEventListener('mousedown', event => event.preventDefault());
    dialog.append(list);
    list.showPopover?.();
    input.setAttribute('aria-controls', id);
    input.setAttribute('aria-expanded', 'true');
    position();
    window.addEventListener('resize', position, {signal});
    window.visualViewport?.addEventListener('resize', position, {signal});
    window.visualViewport?.addEventListener('scroll', position, {signal});
    dialog.addEventListener('scroll', event => {
      if (!list?.contains(event.target)) dismiss();
    }, {capture: true, signal});
  }
  function lookup(immediate = false) {
    dismiss();
    const query = input.value.trim();
    const dialog = input.closest('dialog');
    if (!dialog?.open || input.disabled || input.readOnly || !enabled() || (!query && !immediate)) return;
    controller = new AbortController();
    const {signal} = controller, userId = state.user?.id;
    dialog.addEventListener('close', dismiss, {once:true, signal});
    timer = setTimeout(async () => {
      let results = [], note = 'No matching components. You can enter a new description.';
      try {
        const data = await api('/api/dedicated-components/suggestions?q=' + encodeURIComponent(query), {signal});
        results = data.suggestions;
      } catch (error) {
        if (signal.aborted) return;
        note = 'Suggestions unavailable. Keep typing or try again.';
      }
      if (signal.aborted || !dialog.open || document.activeElement !== input || !input.isConnected ||
          userId !== state.user?.id || !enabled() || input.disabled || input.readOnly || query !== input.value.trim()) return;
      display(dialog, results, note, signal);
      if (immediate && results.length) highlight(0);
    }, immediate ? 0 : 160);
  }
  input.addEventListener('input', event => { if (!event.isComposing) lookup(); else dismiss(); });
  input.addEventListener('blur', dismiss);
  input.addEventListener('keydown', event => {
    if (event.isComposing || !enabled() || input.readOnly) return;
    if (event.key === 'Escape' && controller) {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!list) return lookup(true);
      if (!items.length) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      highlight(active === -1 ? (step === 1 ? 0 : items.length - 1) : (active + step + items.length) % items.length);
    } else if (event.key === 'Enter' && controller) {
      event.preventDefault();
      if (items.length) choose(active < 0 ? 0 : active);
      else dismiss();
    }
  });
}
