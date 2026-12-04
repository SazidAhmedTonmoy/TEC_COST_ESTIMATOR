const lightingCategories = new Set(['Lighting', 'General Lighting', 'External Lighting', 'Emergency & Exit Lighting']);
const alternativeWrites = new Map();
let activeAlternativeEditor = null;

function savingLabel(original, alternative) {
  if (!original) return alternative ? 'No base cost' : 'Same cost';
  const change = (original - alternative) / original;
  if (Math.abs(change) < 0.0000001) return 'Same cost';
  const percent = Math.abs(change * 100);
  const amount = percent < 0.01 ? '<0.01' : percent.toLocaleString('en-AU', {maximumFractionDigits: 2});
  return amount + (change > 0 ? '% lower' : '% higher');
}

// One line per offer: absolute price and signed change from the original.
function alternativeDelta(original, alternative) {
  const label = savingLabel(original, alternative);
  const difference = Number(alternative) - Number(original);
  const kind = label === 'No base cost' || label === 'Same cost' ? 'neutral' : difference < 0 ? 'lower' : 'higher';
  const percent = label === 'No base cost' ? 'N/A' : label === 'Same cost' ? '0%' :
    (label.startsWith('<') ? (kind === 'lower' ? '↓' : '↑') : (kind === 'lower' ? '−' : '+')) + label.replace(/ (lower|higher)$/, '');
  return {label, kind, percent};
}

function alternativeDeltaMarkup(original, alternative) {
  const {label, kind, percent} = alternativeDelta(original, alternative);
  return '<span class="alternative-delta is-' + kind + '" title="' + escapeHtml(label) + '" aria-label="' + escapeHtml(label) + '">' + escapeHtml(percent) + '</span>';
}

function alternativeAmounts(row, key, original, currency) {
  const entries = Object.entries(row.alternative_totals || {});
  if (!entries.length) return '';
  return '<span class="alternative-amounts">' + entries.map(([slot, prices]) => {
    const label = savingLabel(original, prices[key]);
    const amount = fmtMoney(prices[key], currency);
    return '<span class="alternative-amount" title="' + escapeHtml('Alternative ' + slot + ': ' + amount + ' · ' + label) + '">' +
      '<span class="alternative-slot" aria-label="Alternative ' + escapeHtml(slot) + '">A' + escapeHtml(slot) + '</span>' +
      '<span class="alternative-value">' + escapeHtml(amount) + '</span>' + alternativeDeltaMarkup(original, prices[key]) + '</span>';
  }).join('') + '</span>';
}

function projectComparison(totals, currency, caption = 'Included estimate · compared with original pricing', heading = 'Lighting supply alternatives') {
  const alternatives = Object.entries(totals.alternative_totals || {});
  if (!alternatives.length) return '';
  const metrics = ['supply', 'material', 'quoted'];
  const original = metrics.map(key => '<td>' + fmtMoney(totals[key], currency) + '</td>').join('');
  const rows = alternatives.map(([slot, amounts]) => '<tr><th scope="row">Alternative ' + escapeHtml(slot) + '</th>' +
    metrics.map(key => '<td><span class="alternative-comparison-value">' + fmtMoney(amounts[key], currency) + alternativeDeltaMarkup(totals[key], amounts[key]) + '</span></td>').join('') + '</tr>');
  return '<h3 class="alternative-comparison-title">' + escapeHtml(heading) + '</h3><div class="table-scroll alternative-comparison-table"><table><caption>' + escapeHtml(caption) + '</caption><thead><tr><th>Option</th><th>Supply cost</th><th>Total material</th><th>Quoted total</th></tr></thead><tbody><tr><th scope="row">Original</th>' + original + '</tr>' + rows.join('') + '</tbody></table></div>';
}

function supplyInput(line) {
  return '<label class="compact-supply">Supply cost / unit<input class="line-supply-cost" data-line-id="' + line.id +
    '" type="number" min="0" step="any" value="' + line.supply_unit_cost + '" title="Original fitting supply price before mark-ups"></label>';
}

function alternativeEditorIsOpen(line) {
  return activeAlternativeEditor?.projectId === state.projectId && activeAlternativeEditor?.lineId === Number(line.id);
}

function alternativeButton(line) {
  const count = Object.keys(line.alternative_supply_costs || {}).length;
  const open = alternativeEditorIsOpen(line);
  const label = count ? 'Manage ' + count + ' alternative supply price' + (count === 1 ? '' : 's') : 'Add alternative supply price';
  return '<button type="button" class="alternative-toggle' + (count ? ' has-alternatives' : '') + '" data-line-id="' + line.id +
    '" aria-controls="alternative-editor-' + line.id + '" aria-expanded="' + open + '" title="' + label + '" aria-label="' + label + '">' +
    '<span aria-hidden="true">Alt</span><span class="alternative-count" aria-hidden="true">' + (count || '+') + '</span></button>';
}

function alternativeEditor(line) {
  const slots = Object.entries(line.alternative_supply_costs || {});
  if (!line.has_supply_allowance) return '';
  const fields = slots.map(([key, value]) => {
    const slot = escapeHtml(key);
    return '<div class="alternative-input"><label><span>Alt ' + slot + '</span><input type="number" min="0" step="any" class="alternative-cost" data-line-id="' +
      line.id + '" data-slot="' + slot + '" value="' + escapeHtml(value ?? '') + '" placeholder="Original" aria-label="Alternative cost ' + slot + ' per unit"></label><button type="button" class="alternative-remove" data-line-id="' +
      line.id + '" data-slot="' + slot + '" aria-label="Remove alternative cost ' + slot + '" title="Remove alternative cost ' + slot + '">×</button></div>';
  });
  // Keep the original price in its usual quantity cell when no offers exist.
  return '<div class="alternative-editor" id="alternative-editor-' + line.id + '" role="group" aria-label="Alternative supply prices per unit"' +
    (alternativeEditorIsOpen(line) ? '' : ' hidden') + '><div class="alternative-editor-heading"><span>Supply prices / unit</span><button type="button" class="alternative-toggle alternative-close" data-line-id="' + line.id + '" aria-label="Close alternative prices" title="Close alternative prices">×</button></div><div class="alternative-fields">' +
    (slots.length ? supplyInput(line) : '') + fields.join('') + '<button type="button" class="alternative-add" data-line-id="' + line.id + '" title="Add alternative supply price">+ Alt</button></div></div>';
}

// Fit the open editor into the existing space below the numeric columns.
// Native table columns and the mobile card layout remain unchanged.
let alternativeLayoutObserver = null;
function layoutAlternativeEditor() {
  alternativeLayoutObserver?.disconnect();
  alternativeLayoutObserver = null;
  const editor = document.querySelector('#estimate-lines .alternative-editor:not([hidden])');
  if (!editor) return;
  const cell = editor.closest('.assembly-cell');
  const row = cell?.closest('.assembly-row');
  if (!row) return;
  const table = row.closest('table');
  editor.classList.remove('is-inline');
  row.style.removeProperty('--alternative-editor-min-height');
  const desktop = getComputedStyle(row).display === 'table-row';
  // Watch the settled geometry, not height changes made by this layout function.
  const observeWidth = () => {
    if (typeof ResizeObserver === 'undefined' || !table) return;
    const widths = [table.getBoundingClientRect().width, cell.getBoundingClientRect().width];
    alternativeLayoutObserver = new ResizeObserver(() => {
      if (!editor.isConnected || editor.hidden) { alternativeLayoutObserver?.disconnect(); return; }
      if (Math.abs(table.getBoundingClientRect().width - widths[0]) > 1 ||
          Math.abs(cell.getBoundingClientRect().width - widths[1]) > 1 ||
          (getComputedStyle(row).display === 'table-row') !== desktop) layoutAlternativeEditor();
    });
    alternativeLayoutObserver.observe(table);
    alternativeLayoutObserver.observe(cell);
  };
  if (!desktop || !row.getBoundingClientRect().width) { observeWidth(); return; }
  // Remove the editor from normal flow before measuring the true column geometry.
  editor.classList.add('is-inline');
  const rowRect = row.getBoundingClientRect();
  const cellRect = cell.getBoundingClientRect();
  const width = Math.floor(rowRect.right - cellRect.right - 16);
  if (width < 230) { editor.classList.remove('is-inline'); observeWidth(); return; }
  editor.style.setProperty('--alternative-editor-width', width + 'px');
  // Measure every numeric cell, including any number of alternative totals.
  // A DOM Range includes the plain-text cost values as well as their child elements.
  const range = document.createRange();
  let contentBottom = rowRect.top;
  for (const metric of Array.from(row.cells).slice(1)) {
    range.selectNodeContents(metric);
    contentBottom = Math.max(contentBottom, range.getBoundingClientRect().bottom);
  }
  const top = Math.ceil(contentBottom - cellRect.top + 5);
  editor.style.setProperty('--alternative-editor-top', top + 'px');
  const needed = Math.ceil(cellRect.top - rowRect.top + top + editor.getBoundingClientRect().height + 7);
  // Existing row height is preserved when there is space; grow only if required.
  row.style.setProperty('--alternative-editor-min-height', needed + 'px');
  observeWidth();
}

function toggleAlternativeEditor(control) {
  const lineId = Number(control.dataset.lineId);
  const line = state.projectData?.lines.find(row => row.id === lineId);
  if (!state.projectData?.project.can_edit || !line?.has_supply_allowance) return;
  // A single open editor keeps the estimate compact; opening one does not save anything.
  const previous = activeAlternativeEditor;
  const wasOpen = alternativeEditorIsOpen(line);
  if (previous) {
    const old = document.getElementById('alternative-editor-' + previous.lineId);
    if (old) {
      old.hidden = true;
      old.classList.remove('is-inline');
      old.closest('.assembly-row')?.style.removeProperty('--alternative-editor-min-height');
    }
    document.querySelector('.alternative-toggle[aria-controls="alternative-editor-' + previous.lineId + '"]')?.setAttribute('aria-expanded', 'false');
  }
  activeAlternativeEditor = wasOpen ? null : {projectId:state.projectId, lineId};
  const toggle = document.querySelector('.alternative-toggle[aria-controls="alternative-editor-' + lineId + '"]');
  if (wasOpen) {
    layoutAlternativeEditor();
    if (control.classList.contains('alternative-close')) toggle?.focus({preventScroll:true});
    return;
  }
  const editor = document.getElementById('alternative-editor-' + lineId);
  if (editor) editor.hidden = false;
  layoutAlternativeEditor();
  toggle?.setAttribute('aria-expanded', 'true');
  editor?.querySelector('.alternative-cost, .alternative-add')?.focus({preventScroll:true});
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
      if (addedSlot) activeAlternativeEditor = {projectId, lineId};
      // The last removed alternative returns the original input to its existing location.
      const closeEmpty = action === 'remove' && !Object.keys(options).length && activeAlternativeEditor?.projectId === projectId && activeAlternativeEditor?.lineId === lineId;
      if (closeEmpty) activeAlternativeEditor = null;
      renderProject();
      if (closeEmpty) document.querySelector('.alternative-toggle[aria-controls="alternative-editor-' + lineId + '"]')?.focus({preventScroll:true});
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
