import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source = readFileSync('assets/estimator_ux.js', 'utf8');
function setup(read) {
  function element() {
    return {
      children: [],
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      addEventListener(name, handler) { this[name] = handler; },
      setAttribute(name, value) { this[name] = value; },
      removeAttribute(name) { delete this[name]; },
      showModal() { this.open = true; },
      close() { this.open = false; }
    };
  }
  const nodes = new Map();
  const document = {createElement: element, getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  }};
  const navigation = [];
  const state = {view: 'estimate', projectId: 7, projectLoadRequest: 1, user: {id: 3}};
  const context = vm.createContext({state, document, window: element(), api: read, URLSearchParams,
    location: {assign: url => navigation.push(url)}, dateLabel: due => due, toast() {}, canLeaveEstimate: () => true});
  vm.runInContext(source, context);
  return {context, state, navigation, button: document.getElementById('estimate-opportunities-button'),
    list: document.getElementById('estimate-opportunities-list'), dialog: document.getElementById('estimate-opportunities-dialog')};
}

test('an unlinked estimate stays disabled and a removed link cannot navigate', async () => {
  let items = [];
  const {context, button, navigation} = setup(async () => ({items}));
  await context.renderEstimateOpportunities(7);
  assert.equal(button.disabled, true);
  items = [{id:'only', name:'Electrical fitout'}];
  await context.renderEstimateOpportunities(7, true);
  assert.equal(button.disabled, false);
  items = [];
  await button.click();
  assert.equal(button.disabled, true);
  assert.deepEqual(navigation, []);
});

test('one link opens directly and multiple links open only the selected record', async () => {
  let items = [{id:'a & b', name:'Administration'}];
  const {context, button, dialog, list, navigation} = setup(async () => ({items}));
  await context.renderEstimateOpportunities(7);
  await button.click();
  assert.equal(new URL(navigation.pop(), 'http://fixture.test').searchParams.get('opportunity'), 'a & b');
  items = [...items, {id:'plant', name:'Plant room'}];
  await button.click();
  assert.equal(dialog.open, true);
  assert.equal(list.children.length, 2);
  const choice = list.children[1].children[0];
  context.canLeaveEstimate = () => false;
  await choice.click();
  assert.equal(navigation.length, 0);
  context.canLeaveEstimate = () => true;
  await choice.click();
  assert.deepEqual(navigation, ['/tenders/opportunities?opportunity=plant']);
});

test('a late response for the previous estimate cannot enable the current button', async () => {
  let finish;
  const {context, button, state} = setup(path => path.includes('/7/') ? new Promise(resolve => {finish = resolve;}) : Promise.resolve({items:[]}));
  const pending = context.renderEstimateOpportunities(7);
  state.projectId = 8;
  await context.renderEstimateOpportunities(8);
  finish({items:[{id:'old',name:'Previous project'}]});
  await pending;
  assert.equal(button.disabled, true);
  assert.match(button.title, /No opportunity/);
});
