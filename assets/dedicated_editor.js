// The selector is a native keyboard-accessible list on desktop and mobile.
// Auto-match is decided by the server. A manual rate persists as an opt-out.
function dedicatedOptions(value, fallback = '') {
  const entries = state.dedicatedComponents || [];
  const choices = [
    ['auto', 'Auto-match'], ['manual', 'Manual price'],
    ...entries.map(c => [String(c.id), c.short_name + (c.unit_material == null ? ' · Needs price' : ''), c.unit_material == null])
  ];
  if (!choices.some(([key]) => key === value)) choices.push([value, fallback || 'Loading…']);
  return choices.map(([key, name, unset]) =>
    '<option value="' + escapeHtml(key) + '"' + (value === key ? ' selected' : '') +
    (unset && value !== key ? ' disabled' : '') + '>' + escapeHtml(name) + '</option>'
  ).join('');
}

function dedicatedCell(component) {
  const selected = component.dedicated_component_id ? String(component.dedicated_component_id)
    : component.dedicated_excluded ? 'manual' : 'auto';
  return '<td data-label="Dedicated Component" class="dedicated-choice">' +
    '<select class="component-dedicated" aria-label="Dedicated Component">' +
    dedicatedOptions(selected, component.dedicated_short_name) + '</select>' +
    '<small class="dedicated-summary"></small></td>';
}

function populateComponentDetail(row, item, workType) {
  const original = JSON.parse(row.dataset.component || '{}');
  delete row.dataset.autoDescription;
  delete row.dataset.useDedicatedLabor;
  $('.component-description', row).value = item.description;
  $('.component-uom', row).value = item.uom || 'EA';
  $('.component-size', row).value = item.size || '';
  if (item.unit_material != null) $('.component-material', row).value = item.unit_material;
  // A new material must not inherit the previous product code or the amount
  // for the opposite labour basis when switching back and forth.
  original.item_no = '';
  if (item.labor_pricing && workType !== 'supply_only') {
    const fixed = item.labor_pricing === 'fixed';
    const input = $('.component-labor-value', row);
    row.dataset.laborMode = item.labor_pricing;
    $('.component-labor-mode', row).value = item.labor_pricing;
    original.unit_hours = fixed ? 0 : (item.unit_hours ?? 0);
    original.unit_labor_price = fixed ? (item.unit_labor_price ?? 0) : 0;
    input.value = fixed ? original.unit_labor_price : original.unit_hours;
    input.setAttribute('aria-label', fixed ? 'Unit labour price' : 'Unit labour hours');
    $('.component-labor-label', row).textContent = fixed ? 'Price / unit' : 'Hours / unit';
    if (item.id && item.labor_source !== 'unset') row.dataset.useDedicatedLabor = '1';
  }
  row.dataset.component = JSON.stringify(original);
}

function chooseDetailSuggestion(row, item) {
  const select = $('.component-dedicated', row);
  const workType = $('#manual-work-type').value;
  if (select.disabled || workType === 'installation_only' || item.unit_material == null) return;
  if (item.dedicated_component_id) {
    // Search results may include newer shared rates than the open dropdown.
    const id = item.dedicated_component_id;
    const entries = state.dedicatedComponents || [];
    const index = entries.findIndex(c => c.id === id);
    const fresh = {...entries[index], ...item, id};
    if (index === -1) entries.push(fresh);
    else entries[index] = fresh;
    state.dedicatedComponents = entries;
    select.innerHTML = dedicatedOptions(String(id));
    select.value = String(id);
    syncDedicatedRow(row, workType, true);
  } else {
    if (select.value !== 'manual') select.value = 'auto';
    populateComponentDetail(row, item, workType);
  }
  refreshManualPricing();
}

function syncDedicatedRow(row, workType, userSelection = false) {
  const select = $('.component-dedicated', row);
  const original = JSON.parse(row.dataset.component || '{}');
  const input = $('.component-description', row);
  if (typeof bindComponentSuggestions === 'function') {
    bindComponentSuggestions(input, {
      scope: 'detail',
      enabled: () => !select.disabled && !input.readOnly,
      onSelect: item => chooseDetailSuggestion(row, item)
    });
  }
  const disabled = workType === 'installation_only' || Boolean(original.is_supply_copy);
  select.disabled = disabled;
  const key = disabled ? 0 : Number(select.value);
  const entry = key && state.dedicatedComponents?.find(c => c.id === key);
  const price = $('.component-material', row);
  const hint = $('.dedicated-summary', row);
  const linked = Boolean(key);
  row.classList.toggle('dedicated-linked', linked);
  for (const field of ['.component-size', '.component-uom', '.component-description', '.component-material']) {
    $(field, row).readOnly = linked;
  }
  if (userSelection) {
    delete row.dataset.useDedicatedLabor;
    if (entry) populateComponentDetail(row, entry, workType);
  }
  if (entry && entry.unit_material != null) price.value = entry.unit_material;
  const summary = disabled ? 'No shared material' : entry ? (entry.unit_material == null
    ? 'Set price in library' : dedicatedPriceLabel(entry.unit_material) + ' / ' + entry.uom)
    : linked ? 'Shared rate' : select.value === 'manual' ? 'Independent rate' : '';
  if (hint.textContent !== summary) hint.textContent = summary;
  select.title = entry ? [entry.description, entry.size, summary].filter(Boolean).join(' · ')
    : disabled ? 'This row cannot use a shared material price.'
    : 'Auto-match links exact matches on catalog save. Choose Manual price for a separate allowance.';
  price.title = linked ? 'Change this rate in Dedicated Components or choose Manual price.' : '';
}

function dedicatedFields(row, original) {
  // Remove old linkage when a copied row changes its selection.
  const value = $('.component-dedicated', row).value;
  const pending = original.dedicated_pending;
  delete original.dedicated_component_id;
  delete original.dedicated_short_name;
  delete original.dedicated_pending;
  delete original.dedicated_excluded;
  delete original.use_dedicated_labor;
  if ($('.component-dedicated', row).disabled || value === 'auto') return original;
  if (value === 'manual') return {...original, dedicated_component_id: null, dedicated_excluded: 1};
  const key = Number(value);
  const entry = state.dedicatedComponents?.find(c => c.id === key);
  return {...original, dedicated_component_id: key, dedicated_short_name: entry?.short_name,
    use_dedicated_labor: row.dataset.useDedicatedLabor === '1',
    dedicated_pending: entry ? entry.unit_material == null : Boolean(pending)};
}

async function refreshDedicatedChoices(token) {
  const userId = state.user?.id;
  try {
    await fetchDedicatedComponents();
    if (userId !== state.user?.id || token !== state.ratingDialogToken || !$('#manual-dialog').open) return;
    for (const select of $$('#manual-components .component-dedicated')) {
      select.innerHTML = dedicatedOptions(select.value);
    }
    refreshManualPricing();
  } catch (error) {
    if (token === state.ratingDialogToken && $('#manual-dialog').open) toast('Component list unavailable. Reopen the editor to retry.', true);
  }
}

function dedicatedLabel(component) {
  if (!component.dedicated_short_name) return '<span class="helper-text">—</span>';
  return '<a class="dedicated-name" href="#/dedicated-components" title="Open Dedicated Components">' +
    escapeHtml(component.dedicated_short_name) + '</a>';
}

// Fetch a fresh detail on return from another tab. Existing estimate lines stay
// at their saved prices. An open editor keeps every unsaved quantity and note.
window.addEventListener('focus', () => {
  if (!state.user) return;
  state.catalogCache.clear();
  if ($('#manual-dialog').open) {
    refreshDedicatedChoices(state.ratingDialogToken);
  } else if (state.view === 'catalog' && state.currentCatalogItem && !pageNavigation.applying) {
    showCatalogDetail(state.currentCatalogItem.id).catch(error => toast(error.message, true));
  } else if (state.view === 'dedicated-components' && !$('#dedicated-dialog').open) {
    loadDedicatedComponents().catch(error => toast(error.message, true));
  }
});
