const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup(overrides = {}) {
  const ctx = vm.createContext({
    document: {addEventListener() {}}, window: {addEventListener() {}},
    $$: (selector, root) => root.querySelectorAll(selector),
    ...overrides
  });
  const js = fs.readFileSync('assets/app.js', 'utf8');
  vm.runInContext(js.slice(js.indexOf('function escapeHtml'), js.indexOf('function fmtMoney')), ctx);
  vm.runInContext(fs.readFileSync('assets/light_prices.js', 'utf8'), ctx);
  return ctx;
}

const item = {
  id: 3, labels_revision: 5, light_type: 'Linear', symbols: ['LT12', 'D1'],
  description: 'LT12 V Fold Linear 1560mm (Select One)', display_name: 'V Fold Linear 1560mm',
  included_count: 1, source_count: 2,
  sources: [{id: 2, project: 'A & B', reference: 'Q12'}, {id: 3, project: 'Second', reference: 'Q14'}]
};

test('Light Price shows concise names, type, symbols and links to individual quotes on the same card', () => {
  const card = {dataset: {lightId: '2'}};
  const ctx = setup({$$: () => [card]});
  const html = ctx.lightCard(item);
  assert.match(html, /<strong>V Fold Linear 1560mm<\/strong>/);
  assert.match(html, /class="light-type">Linear/);
  assert.match(html, /class="light-symbol">LT12/);
  assert.match(html, /class="light-symbol">D1/);
  assert.doesNotMatch(html, /Select One|No catalogue number|Project not set/);
  assert.match(ctx.lightSourcePicker(item), /A &amp; B.*value="3" selected/);
  assert.equal(ctx.matchingLightCard(item), card);
  assert.equal(ctx.matchingLightCard({...item, sources: []}), undefined);
  assert.equal(ctx.lightSourcePicker({...item, sources: []}), '');
});

test('Manual symbol entry supports multiple codes and rejects excessive entries', () => {
  const ctx = setup();
  assert.deepEqual([...ctx.lightSymbolValues(['lt12', 'D1, d2; LT12\nB3M', 'D1'])], ['LT12', 'D1', 'D2', 'B3M']);
  assert.throws(() => ctx.lightSymbolValues(['x'.repeat(41)]), /40 characters/);
  assert.throws(() => ctx.lightSymbolValues(Array.from({length: 101}, (_,i) => 'B'+i)), /100 drawing symbols/);
  assert.doesNotMatch(ctx.lightSymbolField('"><script>'), /<script>/);
});

test('Label edits include pending input and the version, preserve unchanged values and allow clear or reset', () => {
  const ctx = setup();
  function changes(value, symbols, auto) {
    const form = {
      querySelector: () => ({value, dataset:{auto}}),
      querySelectorAll: () => symbols.map(value => ({value}))
    };
    return JSON.parse(JSON.stringify(ctx.lightLabelChanges(item, form)));
  }
  assert.deepEqual(changes('Linear', ['lt12','D1','']), {labels_revision: 5});
  assert.deepEqual(changes('Strip light', ['LT12','dl4','D3, d4']), {
    labels_revision: 5, light_type: 'Strip light', symbols: ['LT12', 'DL4', 'D3', 'D4']
  });
  assert.deepEqual(changes('Linear', [''], 'true'), {labels_revision: 5, light_type: '', symbols: []});
});
