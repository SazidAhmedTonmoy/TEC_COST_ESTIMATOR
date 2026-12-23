// The library and the catalog editor use the same, current list of base rates.
let dedicatedRequest = 0;
let dedicatedEditing = null;
let dedicatedDraft = null;
const dedicatedHours = new Intl.NumberFormat('en-AU', {maximumSignificantDigits: 14});
const dedicatedRate = new Intl.NumberFormat('en-AU', {
  style: 'currency', currency: 'AUD', minimumFractionDigits: 2, maximumFractionDigits: 20
});

async function fetchDedicatedComponents() {
  const request = ++dedicatedRequest;
  const userId = state.user?.id;
  const { components } = await api('/api/dedicated-components');
  if (request === dedicatedRequest && userId === state.user?.id) state.dedicatedComponents = components;
  return components;
}

function resetDedicatedComponents() {
  dedicatedRequest++;
  dedicatedEditing = null;
  dedicatedDraft = null;
  state.dedicatedComponents = [];
  $('#dedicated-rows').replaceChildren();
  $('#dedicated-table').hidden = true;
  $('#dedicated-status').textContent = '';
  $('#dedicated-search').value = '';
  $('#dedicated-filter').value = 'all';
  $('#dedicated-form').reset();
}

function dedicatedCount(count, label) {
  return count.toLocaleString('en-AU') + ' ' + label + (count === 1 ? '' : 's');
}

function dedicatedPriceLabel(price) {
  // Hide spreadsheet floating-point noise in the list. The editor keeps the
  // actual rate, including sub-cent values for ties and small fixings.
  const value = Number(price.toPrecision(14));
  return value > 0 && value < 1e-20 ? '$' + value : dedicatedRate.format(value);
}

function dedicatedLabourLabel(component) {
  const fixed = component.labor_pricing === 'fixed';
  const value = fixed ? component.unit_labor_price : component.unit_hours;
  if (component.labor_source === 'unset' || value == null) return '<span class="helper-text">Not set</span>';
  const rate = fixed ? dedicatedPriceLabel(value) + ' fixed' : dedicatedHours.format(value) + ' hrs';
  return rate + (component.labor_source === 'catalog' ? '<small>From catalog</small>' : '');
}

function renderDedicatedComponents() {
  const list = state.dedicatedComponents || [];
  const terms = $('#dedicated-search').value.trim().toLowerCase().split(/\s+/);
  const filter = $('#dedicated-filter').value;
  const results = list.filter(c => {
    if (filter === 'pending' && c.unit_material != null) return false;
    if (filter === 'linked' && !c.catalog_count) return false;
    if (filter === 'unused' && c.catalog_count) return false;
    const text = [c.short_name, c.description, c.size, c.uom].join(' ').toLowerCase();
    return terms.every(term => text.includes(term));
  });
  $('#dedicated-status').textContent = results.length
    ? (results.length === list.length ? '' : results.length + ' of ') + dedicatedCount(list.length, 'component')
    : list.length ? 'No matches. Try another search or filter.' : 'No dedicated components yet.';
  $('#dedicated-table').hidden = !results.length;
  $('#dedicated-rows').innerHTML = results.map(c => {
    const shortName = escapeHtml(c.short_name);
    const price = c.unit_material == null
      ? '<span class="dedicated-pending">Needs price</span>'
      : '<strong>' + dedicatedPriceLabel(c.unit_material) + '</strong>' +
        (c.price_source === 'catalog' ? '<small>From catalog</small>' : '');
    return `<tr>
      <td><strong>${shortName}</strong></td>
      <td>${escapeHtml(c.description)}</td>
      <td data-label="Size">${escapeHtml(c.size || '—')}</td>
      <td data-label="Unit">${escapeHtml(c.uom)}</td>
      <td data-label="Base price (AUD)">${price}</td>
      <td data-label="Labour / unit">${dedicatedLabourLabel(c)}</td>
      <td data-label="Catalog items">${Number(c.catalog_count)}<small>${dedicatedCount(Number(c.row_count), 'row')}</small></td>
      <td><button type="button" class="button secondary small" data-dedicated-edit="${Number(c.id)}" aria-label="Edit ${shortName}">${c.unit_material == null ? 'Set price' : 'Edit'}</button></td>
    </tr>`;
  }).join('');
}

async function loadDedicatedComponents() {
  const controls = $$('.dedicated-filters > *, #dedicated-new');
  $('#dedicated-back').href = pageAddress('catalog', state.currentCatalogItem?.id);
  $('#dedicated-table').hidden = true;
  $('#dedicated-status').textContent = 'Loading components…';
  controls.forEach(control => control.disabled = true);
  const request = fetchDedicatedComponents();
  const token = dedicatedRequest;
  try {
    await request;
    if (token !== dedicatedRequest) return;
    renderDedicatedComponents();
    controls.forEach(control => control.disabled = false);
  } catch (error) {
    if (token !== dedicatedRequest) return;
    $('#dedicated-status').textContent = error.message;
    $('#dedicated-refresh').disabled = false;
  }
}

function updateDedicatedLabourFields() {
  const component = dedicatedEditing;
  const apply = $('#dedicated-apply-labor').checked;
  const required = !component || apply || component.labor_source !== 'unset';
  const basis = $('#dedicated-labor-basis').value;
  for (const key of ['hours', 'fixed']) {
    const input = $('#dedicated-' + key);
    $('#dedicated-' + key + '-label').hidden = key !== basis;
    input.disabled = key !== basis;
    input.required = key === basis && required;
    input.placeholder = required ? '' : 'Not set';
  }
  const price = component?.row_count
    ? 'Base price changes affect ' + dedicatedCount(component.row_count, 'row') + ' across ' +
      dedicatedCount(component.catalog_count, 'catalog item') + '. '
    : component ? '' : 'Matching rows will use this base price. ';
  const labour = apply
    ? 'Saving will replace labour on eligible ' + (component ? 'linked' : 'matching') + ' rows.'
    : component ? 'Labour changes set the default for future selections only.'
    : 'Leave the box clear to keep the labour already allowed on each row.';
  $('#dedicated-impact').textContent = (component?.price_source === 'catalog'
    ? 'The base price comes from matching catalog rows. ' : '') + price + labour;
}

function fillDedicatedRates(values) {
  $('#dedicated-form').elements.unit_material.value = values?.unit_material ?? '';
  const fixed = values?.labor_pricing === 'fixed';
  const unset = values?.labor_source === 'unset';
  $('#dedicated-labor-basis').value = fixed ? 'fixed' : 'hours';
  $('#dedicated-hours').value = unset || fixed ? '' : values?.unit_hours ?? 0;
  $('#dedicated-fixed').value = unset || !fixed ? '' : values.unit_labor_price ?? 0;
  updateDedicatedLabourFields();
}

function editDedicatedComponent(component, draft = null) {
  const form = $('#dedicated-form');
  const locked = Boolean(component?.is_seed || component?.row_count);
  form.reset();
  dedicatedEditing = component || null;
  dedicatedDraft = component ? draft : null;
  $('#dedicated-existing').hidden = !dedicatedDraft;
  $('#dedicated-apply-label').hidden = Boolean(component && !component.row_count);
  $('#dedicated-apply-text').textContent = component
    ? 'Replace labour on eligible linked catalog rows'
    : 'Apply labour to eligible matching catalog rows';
  $('#dedicated-apply-labor').checked = !component && Boolean(draft?.apply_labor);
  $('#dedicated-title').textContent = locked ? 'Update component rates' : component ? 'Edit dedicated component' : 'New dedicated component';
  $('#dedicated-error').textContent = '';
  const values = component || draft;
  for (const name of ['short_name', 'description', 'size', 'uom']) {
    form.elements[name].value = values?.[name] ?? (name === 'uom' ? 'EA' : '');
    form.elements[name].readOnly = locked;
  }
  form.elements.description.placeholder = component ? '' : 'Search catalog descriptions or enter a new one…';
  fillDedicatedRates(values);
  $('#dedicated-save').textContent = locked ? 'Save rates' : 'Save component';
  if (!$('#dedicated-dialog').open) $('#dedicated-dialog').showModal();
  const field = component ? form.elements.unit_material : form.elements.description;
  field.focus();
  field.select();
}

async function selectDedicatedSuggestion(item) {
  const dialog = $('#dedicated-dialog');
  if (dedicatedEditing || !dialog.open || $('#dedicated-save').disabled) return;
  const form = $('#dedicated-form');
  $('#dedicated-error').textContent = '';
  if (item.dedicated_component_id) {
    const matches = row => row.id === Number(item.dedicated_component_id);
    let existing = state.dedicatedComponents.find(matches);
    const fields = ['description', 'short_name', 'size', 'uom', 'unit_material',
      'labor_pricing', 'labor_source', 'unit_hours', 'unit_labor_price'];
    if (!existing || fields.some(key => key in item && existing[key] !== item[key])) {
      // A colleague may have created or repriced this entry since the page opened.
      const query = form.elements.description.value;
      try {
        await fetchDedicatedComponents();
      } catch (error) {
        $('#dedicated-error').textContent = error.message;
        return;
      }
      if (dedicatedEditing || !dialog.open || $('#dedicated-save').disabled || form.elements.description.value !== query) return;
      existing = state.dedicatedComponents.find(matches);
      if (!existing) {
        $('#dedicated-error').textContent = 'The library changed. Refresh and select the component again.';
        return;
      }
    }
    const draft = Object.fromEntries(new FormData(form));
    draft.labor_pricing = $('#dedicated-labor-basis').value;
    draft.unit_hours = $('#dedicated-hours').value;
    draft.unit_labor_price = $('#dedicated-fixed').value;
    draft.apply_labor = $('#dedicated-apply-labor').checked;
    editDedicatedComponent(existing, draft);
    return;
  }
  form.elements.description.value = item.description;
  form.elements.size.value = item.size || '';
  form.elements.uom.value = item.uom || 'EA';
  if (item.short_name) form.elements.short_name.value = item.short_name;
  fillDedicatedRates(item);
  const next = form.elements.short_name.value.trim() ? form.elements.unit_material : form.elements.short_name;
  next.focus();
  next.select();
}

async function saveDedicatedComponent(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = $('#dedicated-save');
  if (button.disabled || !form.reportValidity()) return;
  const item = dedicatedEditing;
  const userId = state.user?.id;
  const body = Object.fromEntries(new FormData(form));
  for (const key of Object.keys(body)) body[key] = body[key].trim();
  body.unit_material = form.elements.unit_material.valueAsNumber;
  const basis = $('#dedicated-labor-basis').value;
  const labour = $('#dedicated-' + basis);
  body.apply_labor = Boolean((!item || item.row_count) && $('#dedicated-apply-labor').checked);
  if (labour.value !== '') {
    body.labor_pricing = basis;
    body.unit_hours = basis === 'hours' ? labour.valueAsNumber : 0;
    body.unit_labor_price = basis === 'fixed' ? labour.valueAsNumber : 0;
  }
  if (item) body.version = item.version;
  $('#dedicated-error').textContent = '';
  const label = button.textContent;
  button.textContent = 'Saving…';
  for (const field of form.elements) field.disabled = true;
  try {
    const url = '/api/dedicated-components' + (item ? '/' + item.id : '');
    const result = await api(url, { method: 'POST', body });
    if (userId !== state.user?.id) return;
    dedicatedRequest++;
    state.dedicatedComponents = result.components;
    state.catalogCache.clear();
    clearSmartSearch();
    hideCatalogHover(0);
    const count = result.affected_catalogs;
    toast(count ? 'Saved. Updated ' + dedicatedCount(count, 'catalog item') + '.' : 'Component saved');
    if (state.view !== 'dedicated-components') return;
    if (!item) {
      $('#dedicated-search').value = '';
      $('#dedicated-filter').value = 'all';
    }
    $('#dedicated-dialog').close();
    renderDedicatedComponents();
    const edit = $('#dedicated-rows [data-dedicated-edit="' + Number(result.component.id) + '"]');
    (edit || $('#dedicated-search')).focus({preventScroll: Boolean(item)});
  } catch (error) {
    $('#dedicated-error').textContent = error.message;
  } finally {
    for (const field of form.elements) field.disabled = false;
    updateDedicatedLabourFields();
    button.textContent = label;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  $('#dedicated-search').addEventListener('input', renderDedicatedComponents);
  $('#dedicated-filter').addEventListener('change', renderDedicatedComponents);
  $('#dedicated-refresh').addEventListener('click', loadDedicatedComponents);
  $('#dedicated-new').addEventListener('click', () => editDedicatedComponent());
  $('#dedicated-rows').addEventListener('click', event => {
    const button = event.target.closest('[data-dedicated-edit]');
    if (!button) return;
    const item = state.dedicatedComponents.find(c => c.id === Number(button.dataset.dedicatedEdit));
    if (item) editDedicatedComponent(item);
  });
  const dialog = $('#dedicated-dialog');
  bindComponentSuggestions($('#dedicated-description'), {
    scope: 'library', enabled: () => !dedicatedEditing, onSelect: selectDedicatedSuggestion
  });
  $('#dedicated-return').addEventListener('click', () => editDedicatedComponent(null, dedicatedDraft));
  $('#dedicated-labor-basis').addEventListener('change', updateDedicatedLabourFields);
  $('#dedicated-apply-labor').addEventListener('change', updateDedicatedLabourFields);
  $('#dedicated-form').addEventListener('submit', saveDedicatedComponent);
  for (const button of $$('[data-dedicated-cancel]')) button.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if ($('#dedicated-save').disabled) event.preventDefault(); });
  window.addEventListener('hashchange', () => {
    if (dialog.open && state.view !== 'dedicated-components') dialog.close();
  });
});
