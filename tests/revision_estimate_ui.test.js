const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function asset(name) {
  return fs.readFileSync(path.join(__dirname, '..', 'assets', name), 'utf8');
}
const productivity = asset('productivity.js');
const controls = productivity.slice(productivity.indexOf('function revisionEstimateAction('), productivity.indexOf('function renderRevisions('));

for (const blocked of [false, true]) {
  test('open editable revision ' + (blocked ? 'with a blocked popup' : 'in a separate editor'), async () => {
    const row = {id: 4, can_open: true};
    const button = {dataset: {openRevision: '4'}, disabled: false};
    const original = 'https://example.test/#/estimate/3';
    let targetUrl, notice, requests = 0;
    const tab = {location: {replace(url) { targetUrl = url; }}};
    const context = vm.createContext({
      URL, window: {open: () => blocked ? null : tab}, location: {href: original},
      productivityState: {revisionProject: 3, revisionRows: [row]}, revisionRow: () => row,
      async api(url, options) {
        assert.equal(url, '/api/projects/3/revisions/4/open');
        assert.equal(options.method, 'POST');
        requests++;
        return {project_id: 47};
      },
      pageAddress: (view, id) => '#/' + view + '/' + id, renderRevisions() {}, toast: s => notice = s
    });
    vm.runInContext(controls, context);
    assert.match(context.revisionEstimateAction(row), /data-open-revision="4"/);
    await context.openRevisionEstimate(button);
    assert.equal(requests, 1);
    assert.equal(button.disabled, false);
    assert.equal(context.location.href, original);
    assert.match(context.revisionEstimateAction(row), /href="#\/estimate\/47" target="_blank" rel="noopener"/);
    assert.equal(context.revisionEstimateAction({can_open: false, working_project_id: 47}), '');
    if (blocked) assert.match(notice, /Select Open as estimate/);
    else {
      assert.equal(tab.opener, null);
      assert.equal(targetUrl, 'https://example.test/#/estimate/47');
    }
  });
}

test('separate estimate URLs survive sign-in and reload with a Tenders homepage', async () => {
  const workspace = asset('workspace.js');
  const startup = workspace.slice(workspace.indexOf('async function enterWorkspace('), workspace.indexOf('async function bootWorkspace('));
  async function boot(id) {
    const location = {hash: '#/estimate/' + id, search: ''};
    const state = {projectId: null};
    const context = vm.createContext({
      URLSearchParams, Event, location, state, window: {addEventListener() {}, dispatchEvent() {}},
      document: {body: {classList: {add() {}, remove() {}}}, querySelector() { return null; }},
      setAccount(user) { state.user = user; }, async loadSettings() {}, async loadDashboard() {},
      setView(view) { state.view = view; }, async loadProject(pid) { state.projectId = pid; },
      history: {replaceState(_data, _title, address) { location.hash = address; }},
      toast(message) { throw new Error(message); }
    });
    vm.runInContext(asset('navigation.js') + startup, context);
    await context.enterWorkspace({user: {homepage: 'tenders'}});
    assert.equal(state.projectId, id);
    assert.equal(location.hash, '#/estimate/' + id);
    return state;
  }
  const main = await boot(3);
  const revision = await boot(47);
  await boot(revision.projectId);
  assert.equal(main.projectId, 3);
});
