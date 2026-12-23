const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');

const library = fs.readFileSync('assets/dedicated_components.js', 'utf8');
const linked = {
  id: 2, version: 7, short_name: 'TPS cable', description: '2C&E TPS', size: '2.5mm', uom: 'M',
  unit_material: 1.23, catalog_count: 4, row_count: 6, labor_source: 'catalog',
  labor_pricing: 'hours', unit_hours: 0.0125, unit_labor_price: 0
};

function fixture() {
  const fields = new Map();
  const $ = selector => {
    if (!fields.has(selector)) fields.set(selector, {
      value: '', get valueAsNumber() { return this.value === '' ? NaN : Number(this.value); },
      addEventListener(type, callback) { this[type] = callback; },
      select() {}, focus() {}, showModal() { this.open = true; }, close() { this.open = false; }
    });
    return fields.get(selector);
  };
  const form = $('#dedicated-form');
  const names = ['short_name', 'description', 'size', 'uom', 'unit_material'];
  form.elements = names.map(name => $('#dedicated-' + name));
  names.forEach((name, i) => { form.elements[name] = form.elements[i]; });
  form.reset = () => {};
  form.reportValidity = () => ['hours', 'fixed'].every(key => {
    const field = $('#dedicated-' + key);
    return !field.required || field.value !== '';
  });
  const ui = vm.createContext({
    $, $$: () => [], document: {addEventListener(type, callback) { this[type] = callback; }},
    window: {addEventListener() {}}, state: {view: 'dedicated-components', user: {id: 1},
      catalogCache: new Map(), dedicatedComponents: [linked]},
    FormData: class { constructor(source) { return names.map(k => [k, String(source.elements[k].value)]); } },
    bindComponentSuggestions(input, options) {
      assert.equal(input, $('#dedicated-description'));
      assert.equal(options.scope, 'library');
      ui.suggestions = options;
    },
    async api(url, {body}) {
      ui.payload = body;
      ui.url = url;
      const component = {...linked, ...body};
      return {component, components: [component], affected_catalogs: 0};
    },
    escapeHtml: s => s, clearSmartSearch() {}, hideCatalogHover() {}, toast() {}
  });
  vm.runInContext(library, ui);
  ui.document.DOMContentLoaded();
  ui.save = () => form.submit({preventDefault() {}, currentTarget: form});
  return ui;
}

test('library distinguishes hours, fixed, zero and unset labour', () => {
  const ui = fixture();
  assert.match(ui.dedicatedLabourLabel(linked), /0\.0125 hrs.*From catalog/);
  assert.match(ui.dedicatedLabourLabel({...linked, labor_pricing: 'fixed', unit_labor_price: 1.005}), /\$1\.005 fixed/);
  assert.match(ui.dedicatedLabourLabel({...linked, unit_hours: 0}), /0 hrs/);
  assert.match(ui.dedicatedLabourLabel({...linked, labor_source: 'unset'}), /Not set/);
});

test('existing rows keep labour by default and propagation requires an explicit opt-in per edit', async () => {
  const ui = fixture(), $ = ui.$;
  ui.editDedicatedComponent(linked);
  assert.equal(ui.suggestions.enabled(), false);
  assert.equal($('#dedicated-apply-labor').checked, false);
  assert.match($('#dedicated-impact').textContent, /future selections only/);
  $('#dedicated-hours').value = '0.0321';
  await ui.save();
  assert.equal(ui.payload.version, 7);
  assert.equal(ui.payload.unit_hours, 0.0321);
  assert.equal(ui.payload.apply_labor, false);
  ui.editDedicatedComponent(linked);
  $('#dedicated-labor-basis').value = 'fixed';
  $('#dedicated-labor-basis').change();
  assert.ok($('#dedicated-hours').disabled);
  $('#dedicated-fixed').value = '8.125';
  $('#dedicated-apply-labor').checked = true;
  $('#dedicated-apply-labor').change();
  assert.match($('#dedicated-impact').textContent, /replace labour/);
  await ui.save();
  assert.equal(ui.payload.unit_labor_price, 8.125);
  assert.equal(ui.payload.unit_hours, 0);
  assert.equal(ui.payload.apply_labor, true);
  ui.editDedicatedComponent(linked);
  assert.equal($('#dedicated-apply-labor').checked, false);
});

test('no recorded labour stays unset when editing price and zero is an explicit allowance', async () => {
  const ui = fixture(), $ = ui.$;
  const item = {...linked, labor_source: 'unset'};
  ui.editDedicatedComponent(item);
  await ui.save();
  assert.ok(!('labor_pricing' in ui.payload));
  ui.editDedicatedComponent(item);
  $('#dedicated-apply-labor').checked = true;
  $('#dedicated-apply-labor').change();
  assert.equal($('#dedicated-hours').required, true);
  $('#dedicated-hours').value = '0';
  await ui.save();
  assert.equal(ui.payload.unit_hours, 0);
  assert.equal(ui.payload.apply_labor, true);
});

test('a version conflict keeps the entered rate visible for review and restores controls', async () => {
  const ui = fixture(), $ = ui.$;
  ui.editDedicatedComponent(linked);
  $('#dedicated-hours').value = '0.045';
  ui.api = async () => { throw new Error('The component changed. Refresh the library.'); };
  await ui.save();
  assert.equal($('#dedicated-dialog').open, true);
  assert.match($('#dedicated-error').textContent, /Refresh the library/);
  assert.equal($('#dedicated-hours').value, '0.045');
  assert.equal($('#dedicated-hours').disabled, false);
  assert.equal($('#dedicated-fixed').disabled, true);
  assert.equal(ui.state.dedicatedComponents[0].version, linked.version);
});

test('raw suggestions keep a typed short name and submit the selected material and labour rates', async () => {
  const ui = fixture(), $ = ui.$;
  $('#dedicated-new').click();
  assert.equal(ui.suggestions.enabled(), true);
  assert.equal($('#dedicated-hours').valueAsNumber, 0);
  $('#dedicated-short_name').value = 'My anchor';
  await ui.suggestions.onSelect({description:'Nylon anchor', short_name:'', size:'75mm', uom:'EA',
    unit_material: 0.089, labor_pricing:'fixed', unit_labor_price: 0.25, unit_hours:0});
  await ui.save();
  assert.equal(ui.url, '/api/dedicated-components');
  assert.equal(ui.payload.short_name, 'My anchor');
  assert.equal(ui.payload.description, 'Nylon anchor');
  assert.equal(ui.payload.size, '75mm');
  assert.equal(ui.payload.uom, 'EA');
  assert.equal(ui.payload.unit_material, 0.089);
  assert.equal(ui.payload.unit_labor_price, 0.25);
  assert.equal(ui.payload.apply_labor, false);
});

test('applying new labour to matching rows requires a deliberate opt-in', async () => {
  const ui = fixture(), $ = ui.$;
  $('#dedicated-new').click();
  assert.equal($('#dedicated-apply-label').hidden, false);
  assert.equal($('#dedicated-apply-labor').checked, false);
  assert.match($('#dedicated-impact').textContent, /Matching rows will use this base price.*keep the labour already allowed/);
  await ui.suggestions.onSelect({description:'Black cable ties', short_name:'Tie', size:'188mm',
    uom:'EA', unit_material:0.047, labor_pricing:'hours', unit_hours:0.01});
  $('#dedicated-apply-labor').checked = true;
  $('#dedicated-apply-labor').change();
  assert.match($('#dedicated-impact').textContent, /replace labour.*matching/);
  await ui.save();
  assert.equal(ui.payload.short_name, 'Tie');
  assert.equal(ui.payload.unit_hours, 0.01);
  assert.equal(ui.payload.apply_labor, true);
});

test('linked suggestions open the existing version and allow returning to the new draft', async () => {
  const ui = fixture(), $ = ui.$;
  $('#dedicated-new').click();
  $('#dedicated-description').value = 'TPS';
  $('#dedicated-hours').value = '0.03';
  await ui.suggestions.onSelect({dedicated_component_id: 2});
  assert.equal($('#dedicated-existing').hidden, false);
  assert.equal($('#dedicated-short_name').readOnly, true);
  assert.equal($('#dedicated-hours').valueAsNumber, linked.unit_hours);
  $('#dedicated-return').click();
  assert.equal($('#dedicated-description').value, 'TPS');
  assert.equal($('#dedicated-hours').valueAsNumber, 0.03);
  assert.equal(ui.suggestions.enabled(), true);
  await ui.suggestions.onSelect({dedicated_component_id: 2});
  await ui.save();
  assert.equal(ui.url, '/api/dedicated-components/2');
  assert.equal(ui.payload.version, linked.version);
});
