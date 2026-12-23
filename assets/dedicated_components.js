// The library and the catalog editor use the same, current list of base rates.
let dedicatedRequest = 0;
let dedicatedEditing = null;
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

function editDedicatedComponent(component) {
  const form = $('#dedicated-form');
  const locked = Boolean(component?.is_seed || component?.row_count);
  form.reset();
  dedicatedEditing = component || null;
  $('#dedicated-title').textContent = locked ? 'Update base price' : component ? 'Edit dedicated component' : 'New dedicated component';
  $('#dedicated-error').textContent = '';
  for (const name of ['short_name', 'description', 'size', 'uom']) {
    form.elements[name].value = component?.[name] ?? (name === 'uom' ? 'EA' : '');
    form.elements[name].readOnly = locked;
  }
  form.elements.unit_material.value = component?.unit_material ?? '';
  const impact = component?.row_count
    ? 'Saving updates ' + dedicatedCount(component.row_count, 'row') + ' across ' + dedicatedCount(component.catalog_count, 'catalog item') + '.'
    : locked ? 'Select this component in a catalog pricing breakdown to use its price.'
      : 'Matching catalog rows will link automatically and use this price. You can also select this component in a pricing breakdown.';
  $('#dedicated-impact').textContent = (component?.price_source === 'catalog'
    ? 'The current price is the most common positive rate in matching catalog rows. ' : '') + impact;
  $('#dedicated-save').textContent = locked ? 'Save price' : 'Save component';
  $('#dedicated-dialog').showModal();
  const field = component ? form.elements.unit_material : form.elements.short_name;
  field.focus();
  field.select();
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
  $('#dedicated-form').addEventListener('submit', saveDedicatedComponent);
  for (const button of $$('[data-dedicated-cancel]')) button.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if ($('#dedicated-save').disabled) event.preventDefault(); });
  window.addEventListener('hashchange', () => {
    if (dialog.open && state.view !== 'dedicated-components') dialog.close();
  });
});
