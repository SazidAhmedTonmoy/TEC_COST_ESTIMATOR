const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const script = file => fs.readFileSync('assets/' + file + '.js', 'utf8');
const app = script('app');
const slice = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start) + 1));
const raw = {description: 'Grey <PVC> conduit', size: '25mm', uom: 'M', unit_material: 2.125,
  labor_pricing: 'fixed', unit_hours: 0, unit_labor_price: 3.752, labor_source: 'catalog', usage_count: 5,
  dedicated_component_id: null, short_name: ''};
const shared = {...raw, description:'450/750V TPS FLAT CU CABLE 2C&E', size:'2.5mm',
  short_name:'2C&E-2.5mm', dedicated_component_id: 2, unit_material: 1.89018,
  labor_pricing:'hours', unit_hours:0.05, unit_labor_price:0, usage_count:10};

class Field extends EventTarget {
  constructor() {
    super();
    Object.assign(this, {attributes:{}, children:[], dataset:{}, classList:{toggle(){}},
      value:'', isConnected:true, offsetHeight:44, offsetTop:0, clientHeight:160, scrollTop:0});
  }
  setAttribute(name, value) {this.attributes[name] = value;}
  removeAttribute(name) {delete this.attributes[name];}
  append(node) {this.children.push(node); node.parent = this;}
  remove() {this.parent.children = this.parent.children.filter(n => n !== this);}
  contains(node) {return this.children.includes(node) || node === this;}
  getBoundingClientRect() {return {left:20,right:280,width:260,top:450,bottom:490};}
  showPopover() {this.popoverOpen = true;}
  showModal() {this.open = true;}
  focus() {}
  select() {}
  reset() {}
  send(type, values={}) {
    const event = Object.assign(new Event(type,{cancelable:true}), values);
    this.dispatchEvent(event);
    return event;
  }
  key(key) {return this.send('keydown',{key});}
}

function fixture() {
  const controls = {}, window = new Field(), document = new Field();
  Object.assign(window, {innerWidth:375, innerHeight:600});
  document.createElement = () => Object.assign(new Field(), {style:{}});
  const $ = (selector, row = controls) => row[selector] ||= new Field();
  const dialog = $('#dedicated-dialog');
  const form = $('#dedicated-form');
  form.elements = {};
  for (const name of ['description','size','uom','short_name','unit_material']) form.elements[name] = $('#dedicated-' + name);
  const input = form.elements.description;
  input.closest = () => dialog;
  document.activeElement = input;
  const pending = [];
  const ui = vm.createContext({
    $, $$: () => [], document, window, AbortController,
    state: {user:{id:3}, dedicatedComponents:[{...shared, id:2, row_count:10, catalog_count:10, version:1}]},
    clearTimeout(timer) {if (timer) timer.cancel = true;},
    setTimeout(callback) {const timer = {callback}; pending.push(timer); return timer;},
    api: async path => {ui.request=path; return {suggestions:[raw,shared]};},
    refreshManualPricing: () => {ui.refreshed = true;}, toast:message => assert.fail(message),
    FormData:class { constructor(form) {return Object.entries(form.elements).map(([k,v])=>[k,v.value]);} }
  });
  for (const source of [slice('function escapeHtml', 'function catalogMappingTick'),
    script('component_suggestions'), script('dedicated_components'), script('dedicated_editor'),
    slice('function readManualComponents', 'function manualMarkupOptions')]) vm.runInContext(source, ui);
  document.send('DOMContentLoaded');
  ui.editDedicatedComponent();
  async function type(text, field=input) {
    document.activeElement=field;
    field.value=text;
    field.send('input');
    const timer = pending.pop();
    if (timer && !timer.cancel) await timer.callback();
  }
  return {ui, input, dialog, form, $, type, pending};
}

test('typing a description renders distinct rates, supports arrow keys and opens existing without creating a duplicate', async () => {
  const {ui, input, dialog, form, $, type} = fixture();
  form.elements.short_name.value = 'Draft short name';
  await type('2C&E 2.5mm');
  assert.equal(ui.request, '/api/dedicated-components/suggestions?q=2C%26E%202.5mm');
  const list = dialog.children[0];
  assert.equal(list.style.width,'260px');
  assert.ok(parseInt(list.style.top) < 450);
  assert.equal(list.popoverOpen, true);
  assert.equal(input.attributes['aria-expanded'],'true');
  assert.match(list.children[0].innerHTML, /Grey &lt;PVC&gt; conduit/);
  assert.match(list.children[0].innerHTML, /5 rows.*25mm \/ M.*\$2\.125 per m.*\$3\.752 fixed per m/);
  assert.match(list.children[1].innerHTML, /2\.5mm \/ M.*\$1\.89018 per m.*0\.05 hrs per m/);
  assert.match(list.children[1].innerHTML, /Open existing · 2C&amp;E-2.5mm/);
  input.key('ArrowDown');
  input.key('ArrowDown');
  assert.equal(input.attributes['aria-activedescendant'],list.children[1].id);
  assert.equal(input.key('Enter').defaultPrevented,true);
  assert.equal(dialog.children.length,0);
  assert.equal(form.elements.short_name.value,shared.short_name);
  assert.equal(form.elements.description.value,shared.description);
  assert.equal(form.elements.unit_material.value,shared.unit_material);
  assert.equal($('#dedicated-hours').value,shared.unit_hours);
  assert.equal($('#dedicated-existing').hidden,false);
  $('#dedicated-return').send('click');
  assert.equal(form.elements.short_name.value,'Draft short name');
});

test('clicking a catalog variant fills the new form, retains its short name, and keeps fixed prices separate from hours', async () => {
  const {input, form, dialog, $, type} = fixture();
  form.elements.short_name.value = 'MD25';
  await type('conduit');
  const list=dialog.children[0];
  assert.equal(list.send('mousedown').defaultPrevented,true);
  list.children[0].send('click');
  assert.equal(form.elements.short_name.value,'MD25');
  for (const name of ['description','size','uom','unit_material']) assert.equal(form.elements[name].value,raw[name]);
  assert.equal($('#dedicated-fixed').value,3.752);
  assert.equal($('#dedicated-labor-basis').value,'fixed');
  assert.equal($('#dedicated-hours').disabled,true);
  assert.equal($('#dedicated-apply-labor').checked,false);
  assert.equal(input.attributes['aria-expanded'],'false');
});

test('late replies, blur and Escape cannot overwrite a newer choice or submit the modal', async () => {
  const {ui, input, dialog, type} = fixture();
  const requests=[];
  ui.api=(_path, {signal}) => new Promise(resolve => requests.push({signal,resolve}));
  const first=type('cab'), second=type('cable');
  assert.equal(requests[0].signal.aborted,true);
  requests[1].resolve({suggestions:[shared]});
  await second;
  requests[0].resolve({suggestions:[raw]});
  await first;
  assert.equal(dialog.children.length,1);
  assert.match(dialog.children[0].children[0].innerHTML,/TPS FLAT/);
  assert.equal(input.key('Escape').defaultPrevented,true);
  assert.equal(dialog.open,true);
  assert.equal(dialog.children.length,0);
  const late=type('cable');
  input.send('blur');
  requests[2].resolve({suggestions:[raw]});
  await late;
  assert.equal(dialog.children.length,0);
});

test('catalog editor uses selected rates, preserves row data and handles manual labour and supply-only exceptions', async () => {
  const {ui, $, type} = fixture();
  const row = new Field();
  row.dataset.component = JSON.stringify({item_no:'OLD', unit_hours:7, unit_labor_price:22});
  const field = s => $('.component-' + s, row);
  const dialog=$('#manual-dialog');
  dialog.open=true;
  field('description').closest = () => dialog;
  field('dedicated').value='auto';
  field('ratio').value='3';
  field('labor-factor').value='2';
  field('material-factor').value='1.2';
  field('notes').value='Keep';
  $('#manual-work-type').value = 'assembly';
  ui.syncDedicatedRow(row,'assembly');
  ui.syncDedicatedRow(row,'assembly');
  await type('conduit',field('description'));
  dialog.children[0].children[0].send('click');
  let saved=ui.readManualComponents(row)[0];
  assert.equal(saved.unit_labor_price,3.752);
  assert.equal(saved.labor_pricing,'fixed');
  assert.equal(saved.unit_hours,0);
  assert.equal(saved.item_no,'');
  assert.equal(saved.dedicated_component_id,undefined);
  await type('2c',field('description'));
  dialog.children[0].children[1].send('click');
  saved=ui.readManualComponents(row)[0];
  assert.equal(ui.refreshed,true);
  assert.equal(saved.use_dedicated_labor,true);
  assert.equal(saved.dedicated_component_id,2);
  assert.equal(saved.unit_hours,0.05);
  assert.equal(saved.unit_labor_price,0);
  assert.equal(saved.unit_material,1.89018);
  assert.equal(saved.size,'2.5mm');
  assert.equal(saved.labor_factor,2);
  assert.equal(saved.quantity_per_unit,3);
  assert.equal(saved.notes,'Keep');
  assert.equal(field('description').readOnly,true);
  field('labor-value').value='.25';
  delete row.dataset.useDedicatedLabor;
  ui.syncDedicatedRow(row, 'assembly');
  saved=ui.readManualComponents(row)[0];
  assert.equal(saved.use_dedicated_labor,false);
  assert.equal(saved.unit_hours,.25);
  $('#manual-work-type').value='supply_only';
  ui.syncDedicatedRow(row,'supply_only',true);
  assert.equal(ui.readManualComponents(row)[0].unit_hours,0);
  assert.equal(ui.readManualComponents(row)[0].use_dedicated_labor,false);
  $('#manual-work-type').value='assembly';
  ui.state.dedicatedComponents[0].unit_hours=0;
  ui.syncDedicatedRow(row,'assembly',true);
  assert.equal(ui.readManualComponents(row)[0].unit_hours,0);
  assert.equal(field('labor-label').textContent,'Hours / unit');
});

test('library choices display zero and missing rates separately and keep detail options unchanged', () => {
  const {ui} = fixture();
  const ea = {...raw, uom:'EA', size:'188mm', labor_pricing:'hours', unit_hours:0, unit_material:0, usage_count:1};
  const text = ui.componentOptionText(ea,'library');
  assert.match(text,/1 row<.*188mm \/ EA.*\$0\.00 each.*0 hrs each/);
  const missing = ui.componentOptionText({...ea, labor_source:'unset', unit_material:null},'library');
  assert.match(missing,/Price not set.*Labour not set/);
  assert.doesNotMatch(missing,/0 hrs/);
  assert.match(ui.componentOptionText(raw,'detail'),/25mm · M · \$2\.125 · \$3\.752 fixed/);
  assert.doesNotMatch(ui.componentOptionText({...raw, uom:'<BOX>', size:'<tag>'},'library'),/<BOX>|<tag>/);
});
