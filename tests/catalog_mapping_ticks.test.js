const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('assets/app.js', 'utf8');
const helpers = source.slice(source.indexOf('function escapeHtml'), source.indexOf('function componentLabel'));

test('catalog names show an accessible tick for mapped items only', () => {
  const ctx = vm.createContext({});
  vm.runInContext(helpers, ctx);
  const item = {id: 24, name: 'Lamp & track', specification: '4m'};
  const mapped = ctx.catalogName({...item, has_takeoff_mapping: true});
  assert.match(mapped, /Lamp &amp; track/);
  assert.match(mapped, /data-catalog-mapping-id="24"[^>]*aria-label="Has a takeoff keyword mapping"/);
  assert.doesNotMatch(mapped, / hidden/);
  assert.match(ctx.catalogName(item), / hidden>✓/);
});

test('mapping refresh updates existing ticks in place and discards obsolete responses', async () => {
  const items = [1, 2].map(id => ({dataset: {catalogMappingId: String(id)}, hidden: false}));
  const reads = [];
  const ctx = vm.createContext({
    state: {user: {id: 5}, catalogCache: new Map([[1, {}]])},
    document: {querySelector: () => items[0]},
    $$: () => items,
    api: path => {
      assert.equal(path, '/api/catalog/mapped-ids');
      return new Promise(resolve => reads.push(resolve));
    }
  });
  vm.runInContext(helpers, ctx);
  const first = ctx.refreshCatalogMappingTicks();
  const second = ctx.refreshCatalogMappingTicks();
  reads[1]({ids: [2]});
  await second;
  reads[0]({ids: [1]});
  await first;
  assert.equal(ctx.state.catalogCache.size, 0);
  assert.deepEqual(items.map(item => item.hidden), [true, false]);
});
