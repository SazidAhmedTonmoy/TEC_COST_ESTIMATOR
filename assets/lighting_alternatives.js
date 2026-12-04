const lightingCategories = new Set(['Lighting', 'General Lighting', 'External Lighting', 'Emergency & Exit Lighting']);
const alternativeWrites = new Map();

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

function supplyInput(line) {
  return '<label class="compact-supply">Supply cost / unit<input class="line-supply-cost" data-line-id="' + line.id +
    '" type="number" min="0" step="any" value="' + line.supply_unit_cost + '" title="Original fitting supply price before mark-ups"></label>';
}

function alternativeButton(line) {
  return '<button type="button" class="alternative-add" data-line-id="' + line.id +
    '" title="Add alternative supply price" aria-label="Add alternative supply price"><svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8h5c4 0 4 8 8 8h5m-4-4 4 4-4 4M3 16h4c2 0 3-2 4-4m2-2c1-2 2-2 4-2h4m-4-4 4 4-4 4"/></svg></button>';
}

function alternativeEditor(line) {
  const slots = Object.entries(line.alternative_supply_costs || {});
  if (!line.has_supply_allowance || !slots.length) return '';
  const fields = slots.map(([key, value]) => {
    const slot = escapeHtml(key);
    return '<div class="alternative-input"><label>Alternative cost ' + slot + '<input type="number" min="0" step="any" class="alternative-cost" data-line-id="' +
      line.id + '" data-slot="' + slot + '" value="' + (value ?? '') + '" placeholder="Original"></label><button type="button" class="alternative-remove" data-line-id="' +
      line.id + '" data-slot="' + slot + '" aria-label="Remove alternative cost ' + slot + '" title="Remove alternative cost ' + slot + '">×</button></div>';
  });
  return '<tr class="alternative-editor"><td class="alternative-spacer"></td><td colspan="10"><div class="alternative-fields">' + supplyInput(line) + fields.join('') + '</div></td></tr>';
}

function changeAlternative(control, action) {
  const projectId = state.projectId, lineId = Number(control.dataset.lineId), slot = control.dataset.slot;
  if (!state.projectData?.project.can_edit || !lineId) return;
  if (action === 'price' && !control.reportValidity()) return;
  const price = control.value === '' ? null : Number(control.value);
  const key = projectId + '/' + lineId;
  const save = async () => {
    if (state.projectId !== projectId) return;
    const line = state.projectData.lines.find(row => row.id === lineId);
    if (!line) return;
    const options = {...line.alternative_supply_costs};
    let addedSlot;
    if (action === 'add') {
      let next = 1;
      while (Object.hasOwn(options, next)) next++;
      options[next] = null;
      addedSlot = next;
    } else if (action === 'remove') {
      delete options[slot];
    } else if (Object.hasOwn(options, slot)) {
      options[slot] = price;
    } else return;
    const data = await api('/api/projects/' + projectId + '/lines/' + lineId, {
      method:'PATCH', body:{alternative_supply_costs:options, expected_revision:line.revision}
    });
    if (state.projectId === projectId && data.project.revision >= state.projectData.project.revision) {
      state.projectData = data;
      renderProject();
      if (addedSlot) {
        const field = document.querySelector('.alternative-cost[data-line-id="'+lineId+'"][data-slot="'+addedSlot+'"]');
        field?.focus({preventScroll:true});
      }
    }
  };
  const task = (alternativeWrites.get(key) || Promise.resolve()).then(save).catch(error => toast(error.message, true));
  alternativeWrites.set(key, task);
  task.finally(() => { if (alternativeWrites.get(key) === task) alternativeWrites.delete(key); });
}
