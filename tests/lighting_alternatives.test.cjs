const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');

const source = readFileSync(require.resolve('../assets/lighting_alternatives.js'), 'utf8');

test('two quick adds use different slots, and removing an offer keeps the other slot number', async () => {
  const state = {projectId:1, projectData:{project:{revision:0,can_edit:true}, lines:[
    {id:7, revision:0, has_supply_allowance:true, supply_unit_cost:100, alternative_supply_costs:{}}
  ]}};
  const context = vm.createContext({
    state, escapeHtml:String, renderProject(){}, document:{querySelector(){return null}}, toast:assert.fail,
    async api(url, {body}) {
      assert.equal(url, '/api/projects/1/lines/7');
      const line = state.projectData.lines[0];
      assert.equal(body.expected_revision, line.revision);
      return {project:{can_edit:true,revision:line.revision+1}, lines:[
        {...line, revision:line.revision+1, alternative_supply_costs:body.alternative_supply_costs}
      ]};
    }
  });
  vm.runInContext(source, context);
  const change = (action, slot, value='') => context.changeAlternative(
    {dataset:{lineId:'7',slot},value,reportValidity:()=>true}, action);
  const finish = () => vm.runInContext("alternativeWrites.get('1/7')", context);
  change('add');
  change('add');
  await finish();
  const line = () => state.projectData.lines[0];
  assert.deepEqual(Object.keys(line().alternative_supply_costs), ['1','2']);
  let editor = context.alternativeEditor(line());
  assert.ok(editor.indexOf('Supply cost / unit') < editor.indexOf('Alternative cost 1'));
  assert.ok(editor.includes('Remove alternative cost 2'));
  assert.match(editor, /<div class="alternative-editor"/);
  assert.doesNotMatch(editor, /<tr/);
  assert.match(editor, /\+ Alt/);
  assert.match(context.alternativeButton(line()), /aria-expanded="true"/);
  change('price','2','0');
  change('remove','1');
  await finish();
  assert.deepEqual(Object.keys(line().alternative_supply_costs), ['2']);
  assert.equal(line().alternative_supply_costs['2'], 0);
  change('price','2','');
  await finish();
  assert.equal(line().alternative_supply_costs['2'], null);
  assert.equal(line().supply_unit_cost, 100);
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


test('compact comparison preserves exact price, signed percentage and neutral states', () => {
  const context = vm.createContext({escapeHtml:value=>String(value).replaceAll('<','&lt;'),fmtMoney:n=>'$'+n});
  vm.runInContext(source, context);
  assert.equal(context.alternativeAmounts({}, 'quoted', 100, 'AUD'), '');
  const html = context.alternativeAmounts({alternative_totals:{1:{quoted:75},2:{quoted:110},3:{quoted:100},4:{quoted:99.999}}}, 'quoted', 100, 'AUD');
  assert.match(html, /alternative-amounts/);
  assert.match(html, /A1/);
  assert.match(html, /\$75/);
  assert.match(html, /−25%/);
  assert.match(html, /\+10%/);
  assert.match(html, /is-neutral/);
  assert.match(html, /↓&lt;0.01%/);
  assert.doesNotMatch(html, /<small/);
  assert.equal(context.alternativeDelta(0, 10).percent, 'N/A');
});
