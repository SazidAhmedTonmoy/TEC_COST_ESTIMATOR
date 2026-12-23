const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');

const asset = name => fs.readFileSync('assets/' + name, 'utf8');
const main = asset('app.js');
const slice = (from, to) => main.slice(main.indexOf(from), main.indexOf(to, main.indexOf(from) + 1));

function editor() {
  const state = {dedicatedComponents: [
    {id: 4, short_name: '2C&E-2.5mm', description: '450/750V TPS FLAT CU CABLE 2C&E',
      size: '2.5mm', uom: 'M', unit_material: 1.89018},
    {id: 5, short_name: '<Missing>', description: 'Unpriced', size: '', uom: 'EA', unit_material: null}
  ]};
  const ctx = vm.createContext({
    state, document: {addEventListener() {}}, window: {addEventListener() {}},
    $: (selector, row) => row[selector]
  });
  for (const source of [slice('function escapeHtml', 'function catalogMappingTick'),
    asset('dedicated_components.js'), asset('dedicated_editor.js'), slice('function componentRow', 'function readManualComponents')]) {
    vm.runInContext(source, ctx);
  }
  return ctx;
}

test('selector and detail label preserve links, escape names and flag unset rates', () => {
  const ctx = editor();
  const html = ctx.componentRow({dedicated_component_id: 4});
  assert.match(html, /data-label="Detail"[\s\S]*?data-label="Dedicated Component"[\s\S]*?data-label="Size/);
  assert.match(html, /value="4" selected>2C&amp;E-2.5mm/);
  assert.match(html, /value="5" disabled>&lt;Missing&gt; · Needs price/);
  assert.match(ctx.dedicatedLabel({dedicated_short_name: '2C&E'}), /2C&amp;E/);
  assert.equal(ctx.dedicatedPriceLabel(0.08706), '$0.08706');
  assert.equal(ctx.dedicatedPriceLabel(0.8460000000000001), '$0.846');
  assert.match(asset('index.html'), /<th>Detail<\/th><th>Dedicated Component<\/th>/);
});

test('choice fills identity and price, keeps quantity, supports unlink, auto and install-only', () => {
  const ctx = editor();
  const row = {dataset: {component: '{}', autoDescription: '1'}, classList: {toggle() {}}};
  for (const key of ['.component-dedicated', '.component-material', '.component-description',
    '.component-size', '.component-uom', '.dedicated-summary', '.component-ratio']) row[key] = {};
  const select = row['.component-dedicated'];
  const price = row['.component-material'];
  select.value = '4';
  row['.component-ratio'].value = '15';
  ctx.syncDedicatedRow(row, 'assembly', true);
  assert.equal(price.value, 1.89018);
  assert.equal(price.readOnly, true);
  assert.equal(row['.component-ratio'].value, '15');
  assert.equal(row['.component-uom'].value, 'M');
  assert.equal(row['.component-size'].value, '2.5mm');
  assert.equal(row['.component-description'].value, ctx.state.dedicatedComponents[0].description);
  assert.equal(row.dataset.autoDescription, undefined);
  const linked = ctx.dedicatedFields(row, {});
  assert.equal(linked.dedicated_component_id, 4);
  ctx.state.dedicatedComponents[0].unit_material = 0;
  ctx.syncDedicatedRow(row, 'assembly');
  assert.equal(price.value, 0);
  ctx.syncDedicatedRow(row, 'installation_only');
  assert.equal(select.disabled, true);
  assert.equal('dedicated_component_id' in ctx.dedicatedFields(row, {...linked}), false);
  select.value = 'manual';
  ctx.syncDedicatedRow(row, 'assembly', true);
  assert.equal(price.readOnly, false);
  assert.equal(ctx.dedicatedFields(row, {...linked}).dedicated_component_id, null);
  select.value = 'auto';
  assert.equal('dedicated_component_id' in ctx.dedicatedFields(row, {...linked}), false);
});

test('saving a catalog item retains the exact keyword, category, sort and expanded page position', async () => {
  const controls = {}, queries = [];
  const $ = name => controls[name] ||= {value: '', classList: {add() {}}, reportValidity: () => true};
  $('#catalog-search-input').value = '  TPS cable  ';
  $('#catalog-category').value = 'Power';
  $('#catalog-sort').value = 'rating';
  $('#manual-uom').value = 'EA';
  $('#manual-name').value = 'Revised outlet';
  $('#manual-dialog').close = () => {};
  const box = $('#catalog-results');
  Object.assign(box, {scrollTop: 1200, querySelectorAll: () => ({length: 120}), querySelector: () => null});
  const ctx = vm.createContext({
    state: {manualSource: {}, manualEditId: 32, catalogCache: new Map(), view: 'catalog', catalogDetailRequest: 3},
    $, readManualComponents: () => [{description:'Cable',uom:'M'}], hideCatalogHover() {}, hideSmartSuggestions() {},
    loadDashboard() {}, toast(message) {assert.doesNotMatch(message, /Refresh/);},
    catalogName: x => x.name, escapeHtml: x=>x, workTypeLabel: ()=>'Assembly', variantText: ()=>'',
    ratingStamp: () => '', dataStatusLabel: () => '', showCatalogDetail(id) {ctx.id = id;},
    async api(path, request) {
      if (request) {
        assert.equal(path, '/api/catalog/32');
        assert.equal(request.method, 'PUT');
        return {item: {id:32, display_name:'Revised outlet'}};
      }
      const params = new URL(path, 'http://localhost').searchParams;
      queries.push(params);
      const offset = Number(params.get('offset'));
      box.scrollTop = 0;
      return {results: Array.from({length:60}, (_,i)=>({id:i+offset+1, name:'Cable '+i})), has_more: offset===0, total:120};
    }
  });
  vm.runInContext(slice('async function saveManualItem', 'async function deleteCurrentCatalog'), ctx);
  await ctx.saveManualItem({preventDefault() {}});
  assert.equal($('#catalog-search-input').value, '  TPS cable  ');
  assert.equal(ctx.id, 32);
  assert.equal(box.scrollTop, 1200);
  assert.equal((box.innerHTML.match(/class="catalog-result /g)||[]).length, 120);
  assert.deepEqual(queries.map(x=>x.get('offset')), ['0','60']);
  for (const q of queries) {
    assert.equal(q.get('q'), 'TPS cable');
    assert.equal(q.get('category'), 'Power');
    assert.equal(q.get('sort'), 'rating');
  }
});

test('library search, price source, linked counts and pending filters use the central list', async () => {
  const ctx = editor();
  const fields = {};
  ctx.$ = key => fields[key] ||= {value: ''};
  ctx.$$ = () => [];
  ctx.state.user = {id:1};
  ctx.pageAddress = () => '#/catalog/12';
  const components = ctx.state.dedicatedComponents.map((c,i)=>({...c,
    price_source:i ? 'unset' : 'catalog', catalog_count:i?0:4, row_count:i?0:6}));
  ctx.api = async url => {
    assert.equal(url, '/api/dedicated-components');
    return {components};
  };
  await ctx.loadDedicatedComponents();
  const rows = ctx.$('#dedicated-rows');
  assert.match(rows.innerHTML, /1.89018/);
  assert.match(rows.innerHTML, /From catalog/);
  assert.match(rows.innerHTML, /6 rows/);
  assert.match(rows.innerHTML, /Needs price/);
  ctx.$('#dedicated-search').value = '2c&e 2.5';
  ctx.renderDedicatedComponents();
  assert.doesNotMatch(rows.innerHTML, /Needs price/);
  ctx.$('#dedicated-search').value = '';
  ctx.$('#dedicated-filter').value = 'pending';
  ctx.renderDedicatedComponents();
  assert.match(rows.innerHTML, /Set price/);
  assert.doesNotMatch(rows.innerHTML, /From catalog/);
});

test('a shared price save updates the library and clears cached catalog details', async () => {
  const ctx = editor();
  const fields = {};
  ctx.$ = key => fields[key] ||= {value:'', focus(){}, close(){}, showModal(){}};
  const entries = ['short_name','description','size','uom','unit_material'].map(name=>
    ({name, value:'', focus(){},select(){}}));
  entries.forEach(field => {entries[field.name]=field;});
  const form = {elements:entries, reset(){}, reportValidity:()=>true};
  fields['#dedicated-form'] = form;
  ctx.FormData = class {
    constructor(source){return source.elements.map(field=>[field.name,String(field.value)]);}
  };
  Object.assign(ctx.state, {user:{id:2},view:'dedicated-components',catalogCache:new Map([[26, {}]])});
  const original = {...ctx.state.dedicatedComponents[0], is_seed:1, catalog_count:3,row_count:4,version:7};
  const updated = {...original,version:8,unit_material:2.135};
  ctx.editDedicatedComponent(original);
  assert.ok(entries.uom.readOnly);
  assert.match(ctx.$('#dedicated-impact').textContent, /4 rows across 3 catalog items/);
  entries.unit_material.valueAsNumber = updated.unit_material;
  let call;
  ctx.api=async (url,{method,body})=>{
    call = {url, method, version:body.version, price:body.unit_material};
    return {component:updated, components:[updated], affected_catalogs:3};
  };
  ctx.hideCatalogHover=ctx.clearSmartSearch=()=>{};
  ctx.toast=message=>{ctx.message=message;};
  await ctx.saveDedicatedComponent({preventDefault(){},currentTarget:form});
  assert.deepEqual(call,{url:'/api/dedicated-components/4',method:'POST',version:7,price:2.135});
  assert.equal(ctx.state.catalogCache.size,0);
  assert.equal(ctx.state.dedicatedComponents[0].unit_material,2.135);
  assert.match(ctx.message, /Updated 3 catalog items/);
});
