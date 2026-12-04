const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');

const source = readFileSync(require.resolve('../assets/lighting_alternatives.js'), 'utf8');

function load(extra = {}) {
  const ctx = vm.createContext({state:{estimatePriceSlot:''}, escapeHtml:String, fmtMoney:n=>'$'+n, ...extra});
  vm.runInContext(source, ctx);
  return ctx;
}

test('price drafts add independent slots and distinguish a blank price from free supply', () => {
  const ctx=load(), slots=new Set();
  slots.add(ctx.nextPriceSlot(slots)); slots.add(ctx.nextPriceSlot(slots));
  assert.deepEqual([...slots], ['1','2']);
  slots.delete('1');
  assert.equal(ctx.nextPriceSlot(slots), '1');
  const draft={original:100,originalOverride:null,slots:{'1':90,'2':95}};
  const field=(slot,value)=>({dataset:{priceSlot:slot},value});
  const changes=(fields)=>JSON.parse(JSON.stringify(ctx.priceChanges(draft, fields)));
  assert.deepEqual(changes([field('','100'),field('1','90'),field('2','95')]), {});
  assert.deepEqual(changes([field('','100'),field('2','0')]), {alternative_supply_costs:{'2':0}});
  assert.deepEqual(changes([field('','110'),field('1',''),field('2','95')]),
    {supply_unit_cost_override:110,alternative_supply_costs:{'1':null,'2':95}});
  assert.deepEqual(draft.slots, {'1':90,'2':95});
  assert.match(ctx.draftPriceRow('2',0,true), /value="0"/);
  assert.match(ctx.draftPriceRow('2',null,true), /Remove Alternative 2/);
  assert.doesNotMatch(ctx.draftPriceRow('2',null,false), /data-remove-slot/);
});

test('estimate rows show one price and open an editor without adding worksheet-style rows', () => {
  const line={id:17,name_snapshot:'Exit light',quantity:2,category_snapshot:'Lighting',
    total_material:200,supply_material:180,unit_supply_material:90,unit_installation_material:10,
    total_labor:100,direct_total:300,quoted_total:330,components:[],has_supply_allowance:true,
    alternative_supply_costs:{1:60},alternative_totals:{1:{material:140,supply:120,quoted:264}}};
  const state={projectData:{project:{currency:'AUD'}}};
  const ctx=load({state,estimateViewState:{expanded:new Set()},estimateLineHighlightLevel:()=>0,
    estimateHighlightTitle:()=>'',estimateLineHighlighted:()=>false,cleanEstimateTitle:String,
    estimateSectionName:l=>l.category_snapshot,catalogLaborLabel:()=>'',fmtNumber:String});
  const app=readFileSync(require.resolve('../assets/app.js'),'utf8');
  vm.runInContext(app.slice(app.indexOf('function renderEstimateLine('),app.indexOf('let suggestionTimer')),ctx);
  const row=ctx.renderEstimateLine(line);
  assert.equal((row.match(/<tr\b/g)||[]).length,1);
  assert.match(row,/class="supply-prices-button"/);
  assert.match(row,/<details class="line-options"[^>]*><summary>Item details/);
  assert.match(row,/\$330/);
  assert.doesNotMatch(row,/\$264|data-price-slot|alternative-editor/);
  state.estimatePriceSlot='1';
  const alt=ctx.renderEstimateLine(line);
  assert.match(alt,/\$264/);
  assert.match(alt,/\$240/);
  assert.doesNotMatch(alt,/\$330/);
  assert.match(ctx.priceFigure({},'material',50,'AUD'),/\$50/);
  assert.equal(line.quoted_total,330);
});

test('pricing selector resets on project changes and allows a priced zero option', () => {
  const elements=[{closest:()=>({})},{closest:()=>({})}];
  const state={};
  const ctx=load({state,$$:()=>elements});
  const project={project:{id:1},lines:[{alternative_totals:{2:{quoted:0},1:{quoted:50}}}]};
  ctx.syncPriceSelectors(project);
  state.estimatePriceSlot='2';
  ctx.syncPriceSelectors(project);
  assert.equal(elements[0].value,'2');
  assert.ok(elements[0].innerHTML.indexOf('Alternative 1')<elements[0].innerHTML.indexOf('Alternative 2'));
  ctx.syncPriceSelectors({...project,project:{id:2}});
  assert.equal(elements[0].value,'');
});

test('comparison states show savings, higher prices and a missing percentage base', () => {
  const context = vm.createContext({escapeHtml:String, fmtMoney:n=>'$'+n});
  vm.runInContext(source, context);
  assert.equal(context.savingLabel(100, 75), '25% lower');
  assert.equal(context.savingLabel(50, 55), '10% higher');
  assert.equal(context.savingLabel(0, 5), 'No base cost');
  assert.equal(context.savingLabel(0, 0), 'Same cost');
  assert.equal(context.projectComparison({}), '');
  const html = context.projectComparison({supply:100,material:200,quoted:300,
    alternative_totals:{1:{supply:75,material:175,quoted:275}}}, 'AUD');
  assert.match(html,/Alternative 1/);
  assert.match(html,/25% lower/);
  assert.match(html,/12.5% lower/);
  assert.match(html,/8.33% lower/);
});

test('opening or cancelling only reads prices; Save submits the line revision and keeps a rejected draft', async () => {
  function element() {
    const handlers = {};
    return {dataset:{}, textContent:'', addEventListener(type,cb){handlers[type]=cb;},
      fire(type,extra={}) {return handlers[type]?.({preventDefault(){},...extra});}};
  }
  const ids = new Map(), node = s => {if (!ids.has(s)) ids.set(s,element()); return ids.get(s);};
  const dialog=node('#supply-prices-dialog'), form=node('#supply-prices-form'), fields=node('#supply-price-fields');
  dialog.showModal=()=>{dialog.open=true;};
  dialog.close=()=>{dialog.open=false;dialog.fire('close');};
  form.querySelector=node;
  form.reportValidity=()=>true;
  const inputs=[{dataset:{priceSlot:''},value:'100'},{dataset:{priceSlot:'1'},value:'42'}];
  fields.querySelectorAll=()=>inputs;
  const line={id:7,revision:5,name_snapshot:'Batten',has_supply_allowance:true,supply_unit_cost:100,alternative_supply_costs:{1:50}};
  const state={projectId:3,projectData:{project:{id:3,revision:8,can_edit:true},lines:[line]}};
  const calls=[];
  let conflict=true;
  const ctx=load({state,$:node,$$:()=>[],renderProject(){},api:async(url,request)=>{
    calls.push({url,request});
    if(conflict) throw Error('This item changed. Reopen it to use the latest prices.');
    return {project:{id:3,can_edit:true,revision:9},lines:[{...line,revision:6,alternative_supply_costs:request.body.alternative_supply_costs}]};
  }});
  ctx.bindSupplyPrices();
  const button={dataset:{lineId:'7'}};
  node('#estimate-lines .supply-prices-button[data-line-id="7"]').focus=()=>{};
  const open=()=>node('#estimate-lines').fire('click',{target:{closest:()=>button}});
  open();
  assert.equal(dialog.open,true);
  assert.equal(calls.length,0);
  form.fire('click',{target:{closest:s=>s==='[data-dismiss-prices]'}});
  assert.equal(dialog.open,false);
  assert.equal(calls.length,0);
  open();
  await form.fire('submit');
  assert.equal(dialog.open,true);
  assert.match(node('#supply-prices-error').textContent,/changed/);
  assert.equal(inputs[1].value,'42');
  conflict=false;
  await form.fire('submit');
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1])),{url:'/api/projects/3/lines/7',request:{
    method:'PATCH',body:{alternative_supply_costs:{1:42},expected_revision:5}
  }});
  assert.equal(dialog.open,false);
  assert.equal(state.projectData.lines[0].alternative_supply_costs[1],42);
  state.projectData.project.can_edit=false;
  open();
  assert.equal(node('[type=submit]').hidden,true);
  await form.fire('submit');
  assert.equal(calls.length,2);
});
