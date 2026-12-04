const lightingCategories = new Set(['Lighting', 'General Lighting', 'External Lighting', 'Emergency & Exit Lighting']);
let priceDraft = null;

function savingLabel(original, alternative) {
  if (!original) return alternative ? 'No base cost' : 'Same cost';
  const change = (original - alternative) / original;
  if (Math.abs(change) < 0.0000001) return 'Same cost';
  return Math.abs(change * 100).toLocaleString('en-AU', {maximumFractionDigits: 2}) + (change > 0 ? '% lower' : '% higher');
}

function alternativeAmounts(row, key, original, currency) {
  return Object.entries(row.alternative_totals || {}).map(([slot, prices]) =>
    '<small class="alternative-amount">Alt ' + escapeHtml(slot) + ' · ' + fmtMoney(prices[key], currency) +
    ' <span>' + savingLabel(original, prices[key]) + '</span></small>').join('');
}

function projectComparison(totals, currency, caption = 'Included estimate · compared with original pricing', heading = 'Lighting supply alternatives') {
  const alternatives = Object.entries(totals.alternative_totals || {});
  if (!alternatives.length) return '';
  const metrics = ['supply', 'material', 'quoted'];
  const original = metrics.map(key => '<td>' + fmtMoney(totals[key], currency) + '</td>').join('');
  const rows = alternatives.map(([slot, amounts]) => '<tr><th scope="row">Alternative ' + escapeHtml(slot) + '</th>' +
    metrics.map(key => '<td>' + fmtMoney(amounts[key], currency) + '<small>' + savingLabel(totals[key], amounts[key]) + '</small></td>').join('') + '</tr>');
  return '<h3>' + escapeHtml(heading) + '</h3><div class="table-scroll"><table><caption>' + escapeHtml(caption) + '</caption><thead><tr><th>Option</th><th>Supply cost</th><th>Total material</th><th>Quoted total</th></tr></thead><tbody><tr><th scope="row">Original</th>' + original + '</tr>' + rows.join('') + '</tbody></table></div>';
}

function selectedPrices(row) {
  return row?.alternative_totals?.[state.estimatePriceSlot] || null;
}

function priceFigure(row, key, base, currency) {
  const prices = selectedPrices(row);
  if (!prices) return fmtMoney(base, currency);
  const value = prices[key], change = savingLabel(base, value);
  const percent = change.match(/^([\d.,]+%) (lower|higher)$/);
  const delta = percent ? '<small class="scenario-delta" aria-label="'+change+' than original">'+
    (percent[2] === 'lower' ? '↓' : '↑') + percent[1] + '</small>' : '';
  return '<span class="scenario-figure" title="' + change + '">' + fmtMoney(value, currency) + delta + '</span>';
}

function syncPriceSelectors(data) {
  const slots = [...new Set(data.lines.flatMap(line => Object.keys(line.alternative_totals || {})))]
    .sort((a, b) => Number(a) - Number(b));
  if (state.priceProject !== data.project.id || !slots.includes(state.estimatePriceSlot)) state.estimatePriceSlot = '';
  state.priceProject = data.project.id;
  for (const select of $$('.estimate-price-select')) {
    select.closest('label').hidden = !slots.length;
    select.innerHTML = '<option value="">Original</option>' + slots.map(slot =>
      '<option value="' + escapeHtml(slot) + '">Alternative ' + escapeHtml(slot) + '</option>').join('');
    select.value = state.estimatePriceSlot;
  }
}

function alternativeButton(line) {
  const count = Object.keys(line.alternative_supply_costs || {}).length;
  return '<button type="button" class="supply-prices-button" data-line-id="' + line.id +
    '" aria-haspopup="dialog" aria-label="Supply prices for ' + escapeHtml(line.display_name || line.name_snapshot) +
    '" title="View or edit fitting supply prices"><svg aria-hidden="true" viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2 5h3c4 0 5 10 9 10h4m-3-3 3 3-3 3M2 15h3c2 0 3-2 4-4m3-5 2-1h4m-3-3 3 3-3 3"/></svg>Prices' +
    (count ? '<span class="price-count">' + count + '</span>' : '') + '</button>';
}

function draftPriceRow(slot, value, editable) {
  const label = slot ? 'Alternative ' + escapeHtml(slot) : 'Original';
  return '<div class="supply-price-row"><label><span>' + label + '</span><input type="number" min="0" max="1000000000000" step="any" ' +
    'data-price-slot="' + escapeHtml(slot) + '" aria-label="' + label + ' supply cost per unit" placeholder="Original" value="' +
    (value ?? '') + '"' + (editable ? '' : ' readonly') + '></label>' +
    (editable && slot ? '<button class="remove-price" type="button" data-remove-slot="' + escapeHtml(slot) +
    '" aria-label="Remove ' + label + '" title="Remove ' + label + '">×</button>' : '') + '</div>';
}

function nextPriceSlot(slots) {
  let number = 1;
  while (slots.has(String(number))) number++;
  return String(number);
}

function openSupplyPrices(control) {
  const line = state.projectData?.lines.find(item => item.id === Number(control.dataset.lineId));
  if (!line?.has_supply_allowance) return;
  const form = $('#supply-prices-form'), dialog = $('#supply-prices-dialog');
  const editable = Boolean(state.projectData.project.can_edit);
  priceDraft = {projectId:state.projectId, lineId:line.id, revision:line.revision, original:line.supply_unit_cost,
    originalOverride:line.supply_unit_cost_override, slots:{...line.alternative_supply_costs}, editable, saving:false};
  $('#supply-prices-item').textContent = line.display_name || line.name_snapshot;
  $('#supply-price-fields').innerHTML = draftPriceRow('', priceDraft.original, editable) +
    Object.entries(priceDraft.slots).map(([slot, value]) => draftPriceRow(slot, value, editable)).join('');
  $('#supply-prices-error').textContent = '';
  form.querySelector('[data-add-price]').hidden = !editable;
  form.querySelector('[type=submit]').hidden = !editable;
  form.querySelector('[data-dismiss-prices]').textContent = editable ? 'Cancel' : 'Close';
  dialog.showModal();
}

function priceChanges(draft, fields) {
  const options = {};
  let original;
  for (const field of fields) {
    const value = field.value === '' ? null : Number(field.value);
    if (field.dataset.priceSlot) options[field.dataset.priceSlot] = value;
    else original = value;
  }
  const body = {};
  if (JSON.stringify(options) !== JSON.stringify(draft.slots)) body.alternative_supply_costs = options;
  if (original === null ? draft.originalOverride != null : original !== draft.original) body.supply_unit_cost_override = original;
  return body;
}

function bindSupplyPrices() {
  const dialog = $('#supply-prices-dialog'), form = $('#supply-prices-form'), fields = $('#supply-price-fields');
  $('#estimate-lines').addEventListener('click', event => {
    const button = event.target.closest('.supply-prices-button');
    if (button) openSupplyPrices(button);
  });
  for (const select of $$('.estimate-price-select')) select.addEventListener('change', () => {
    state.estimatePriceSlot = select.value;
    $$('.estimate-price-select').forEach(other => {other.value = select.value;});
    renderGroupedEstimate(state.projectData.lines);
    renderScopeBreakdown(state.projectData);
  });
  form.addEventListener('click', event => {
    if (!priceDraft || priceDraft.saving) return;
    if (event.target.closest('[data-dismiss-prices]')) return dialog.close();
    if (!priceDraft.editable) return;
    const remove = event.target.closest('[data-remove-slot]');
    if (remove) {
      remove.closest('.supply-price-row').remove();
      form.querySelector('[data-add-price]').focus();
    }
    if (event.target.closest('[data-add-price]')) {
      const used = new Set(Array.from(fields.querySelectorAll('input'), field => field.dataset.priceSlot));
      fields.insertAdjacentHTML('beforeend', draftPriceRow(nextPriceSlot(used), null, true));
      fields.lastElementChild.querySelector('input').focus();
    }
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const draft = priceDraft;
    if (!draft?.editable || draft.saving || state.projectId !== draft.projectId || !form.reportValidity()) return;
    const body = priceChanges(draft, fields.querySelectorAll('input'));
    if (!Object.keys(body).length) return dialog.close();
    draft.saving = true;
    form.querySelector('fieldset').disabled = true;
    $('#supply-prices-error').textContent = '';
    try {
      const data = await api('/api/projects/' + draft.projectId + '/lines/' + draft.lineId, {
        method:'PATCH', body:{...body, expected_revision:draft.revision}
      });
      if (state.projectId === draft.projectId && data.project.revision >= state.projectData.project.revision) {
        state.projectData = data;
        renderProject();
      }
      dialog.close();
    } catch (error) {
      $('#supply-prices-error').textContent = error.message;
    } finally {
      draft.saving = false;
      form.querySelector('fieldset').disabled = false;
    }
  });
  dialog.addEventListener('cancel', event => {if (priceDraft?.saving) event.preventDefault();});
  dialog.addEventListener('close', () => {
    const draft = priceDraft;
    priceDraft = null;
    if (draft && state.projectId === draft.projectId) $('#estimate-lines .supply-prices-button[data-line-id="'+draft.lineId+'"]')?.focus({preventScroll:true});
  });
}
