const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const ROOT=path.join(__dirname,'..');
const read=name=>fs.readFileSync(path.join(ROOT,'assets',name),'utf8');
const elements=new Map();
function element(key){if(!elements.has(key)){
 const classes=new Set(), listeners=new Map();elements.set(key,{addEventListener(name,fn){listeners.set(name,fn);},emit(name){listeners.get(name)({target:this,currentTarget:this});},value:'',innerHTML:'',dataset:{},disabled:false,classList:{toggle(name,on){if(on===undefined){if(classes.has(name)){classes.delete(name);return false;}classes.add(name);return true;}if(on)classes.add(name);else classes.delete(name);return on;},contains(name){return classes.has(name);},add(name){classes.add(name);},remove(name){classes.delete(name);}},setAttribute(){},querySelectorAll(){return [];}});
 }return elements.get(key);}
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
// 3 December in Sydney, still 2 December in UTC.
const instant = '2026-12-02T13:30:00Z';
class Clock extends Date { constructor(...args){ super(...(args.length ? args : [instant])); } }
const boardCtx={console,Date:Clock,Map,Set,setInterval(){},window:{addEventListener(){}},document:{addEventListener(){}},$:(s)=>element(s),$$:()=>[],
 state:{user:{id:1,role:'admin'},projects:[]},sydneyMonth:()=> '2026-11',escapeHtml:esc,fmtMoney:n=>String(n||0),
 projectOutcome:()=>'',teamNames:()=>'',builderText:()=>'',dateLabel:s=>s||'',isOverdue:()=>false,projectStatus:()=>'',inReviewQueue:()=>false};
vm.createContext(boardCtx);
for(const file of ['builders.js','workspace.js'])vm.runInContext(read(file),boardCtx);
boardCtx.state.projects=[
 {id:1,name:'November project',status:'in_progress',created_at:'2026-11-03',submission_deadline:'2026-11-20',currency:'AUD',totals:{quoted:100}},
 {id:2,name:'Backlog from October',status:'submitted',created_at:'2026-10-03',submission_deadline:'2026-10-20',currency:'AUD',totals:{quoted:200}}
];
vm.runInContext("workspaceState.boardMonth='2026-11';workspaceState.filter='month';renderProjectBoard()",boardCtx);
assert.match(element('#project-board').innerHTML,/November project/);
assert.doesNotMatch(element('#project-board').innerHTML,/Backlog from October/);
element('#project-search').value='backlog';
vm.runInContext('renderProjectBoard()',boardCtx);
assert.match(element('#project-board').innerHTML,/Backlog from October/,'Search must ignore current month and status');
assert.doesNotMatch(element('#project-board').innerHTML,/November project/);
assert.equal(element('#project-search-scope').classList.contains('hidden'),false);
element('#project-search').value='';
vm.runInContext('renderProjectBoard()',boardCtx);
assert.doesNotMatch(element('#project-board').innerHTML,/Backlog from October/,'Clearing search must restore normal filtering');

const period = (month, iso) => JSON.parse(JSON.stringify(boardCtx.projectBoardPeriod(month, new Date(iso))));
assert.deepEqual(period('', instant), {start:'2026-11-19',end:'2026-12-18'});
assert.deepEqual(period('', '2026-12-31T13:00:00Z'), {start:'2026-12-18',end:'2027-01-16'});
assert.deepEqual(period('', '2026-10-03T16:30:00Z'), {start:'2026-09-20',end:'2026-10-19'});
assert.deepEqual(period('2028-02', instant), {start:'2028-02-01',end:'2028-02-29'});

boardCtx.state.projects = ['2026-11-18','2026-11-19','2026-12-03','2026-12-18','2026-12-19',''].map((date,i) => ({
  id:i+1,name:'Deadline '+(date || 'missing'),status:'submitted',submission_deadline:date,currency:'AUD'
}));
vm.runInContext('bindWorkspaceEvents();setProjectBoardFilter("recent")',boardCtx);
const boardIds = () => [...element('#project-board').innerHTML.matchAll(/data-open-project="(\d+)"/g)].map(m=>Number(m[1])).sort();
const month = element('#project-board-month'), tab = element('#project-period-filter');
const search = element('#project-search'), reset = element('#project-board-reset-month');
assert.deepEqual(boardIds(), [2,3,4]);
assert.equal(tab.textContent, 'Recent');
assert.equal(month.value, '');
assert.equal(reset.classList.contains('hidden'), true);
assert.match(element('#home-metrics').innerHTML, /Submitted<\/span><strong>3<\/strong>/);
month.value='2026-12';month.emit('change');
assert.deepEqual(boardIds(), [3,4,5]);
assert.equal(tab.textContent, 'Selected month');
assert.equal(reset.classList.contains('hidden'), false);
month.value='2026-11';month.emit('change');
assert.deepEqual(boardIds(), [1,2]);
search.value='missing';search.emit('input');
assert.deepEqual(boardIds(), [6]);
search.value='';search.emit('input');
assert.deepEqual(boardIds(), [1,2]);
reset.emit('click');
assert.equal(month.value, '');
assert.equal(tab.textContent, 'Recent');
assert.deepEqual(boardIds(), [2,3,4]);
month.value='2026-11';month.emit('change');month.value='';month.emit('change');
assert.equal(tab.textContent, 'Recent');
assert.deepEqual(boardIds(), [2,3,4]);

const shell = read('index.html');
assert.match(shell, /data-view="estimate"[^<]*>[\s\S]*?<\/a>\s*<a [^>]*data-view="takeoff" href="#\/takeoff"/);
const takeoff = shell.match(/<section id="takeoff-view"[^>]*>([\s\S]*?)<\/section>/)[1];
assert.match(takeoff,/id="takeoff-cards"/);
assert.match(takeoff,/data-to="new-draft">New takeoff/);
assert.doesNotMatch(shell,/id="estimate-takeoff|id="takeoff-picker"/);
boardCtx.location = {hash:'#/takeoff'};
vm.runInContext(read('navigation.js'), boardCtx);
for(const [hash,key,file] of [
 ['#/takeoff',null,null],['#/takeoff/8',8,null],['#/takeoff/draft-8','draft-8',null],
 ['#/takeoff/8/workbooks/all',8,0],['#/takeoff/draft-8/workbooks/3','draft-8',3]
]){
 boardCtx.location.hash=hash;
 const route=boardCtx.currentPageRoute();
 assert.equal(route.view,'takeoff');assert.equal(route.id,key);assert.equal(route.file,file);
 assert.equal(boardCtx.pageAddress('takeoff',key,file),hash);
}
vm.runInContext(read('takeoff.js'),boardCtx);
boardCtx.state.projectId=8;
vm.runInContext(`takeoffUI.cards=[
 {key:'draft-8',name:'Private draft',can_edit:true,files:[{label:'Lighting',filename:'Q999-Lighting.xlsx',item_count:7,in_estimate:2}]},
 {key:8,name:'Active estimate',can_edit:true,files:[]},
 {key:9,name:'Read only estimate',can_edit:false,files:[]}
]`,boardCtx);
element('#takeoff-type').value='all';
boardCtx.renderTakeoffCards();
const cards=element('#takeoff-cards');
assert.match(cards.innerHTML,/Current estimate/);
assert.match(cards.innerHTML,/View only/);
assert.match(cards.innerHTML,/data-to="delete-takeoff" data-key="draft-8"/);
assert.doesNotMatch(cards.innerHTML,/data-to="delete-takeoff" data-key="9"/);
assert.match(element('#takeoff-directory-stats').innerHTML,/2 of 7/);
assert.ok(cards.innerHTML.indexOf('Active estimate')<cards.innerHTML.indexOf('Private draft'));
element('#takeoff-search').value='q999';
boardCtx.renderTakeoffCards();
assert.match(cards.innerHTML,/Private draft/);assert.doesNotMatch(cards.innerHTML,/Active estimate/);
element('#takeoff-type').value='linked';boardCtx.renderTakeoffCards();
assert.match(cards.innerHTML,/No takeoffs match/);
assert.equal(element('#takeoff-directory-stats').hidden,true);
const chart=boardCtx.statusChart([{status:'ready'},{status:'review'},{status:'review'},{status:'generated'}],true);
assert.match(chart,/data-status="review"[^>]*>[^]*?Needs mapping <b>2<\/b>/);
assert.match(chart,/4 items/);
element('#takeoff-page-host').querySelector=()=>null;
vm.runInContext(`takeoffUI.data={files:[
 {id:4,rows:[{id:10,token:'ten',status:'ready'},{id:11,token:'eleven',status:'quantity'}]},
 {id:5,rows:[{id:12,token:'twelve',status:'ready'}]}
]};takeoffUI.file=4;`,boardCtx);
const selectReady=()=>boardCtx.toAction({dataset:{to:'select-all'},closest:()=>null});
const chosenIds=()=>Array.from(vm.runInContext('takeoffUI.selected.keys()',boardCtx));
selectReady();assert.deepEqual(chosenIds(),[10],'Selection stays within the open workbook');
vm.runInContext("takeoffUI.filter='quantity'",boardCtx);selectReady();assert.deepEqual(chosenIds(),[]);
vm.runInContext("takeoffUI.file=0;takeoffUI.filter='all'",boardCtx);selectReady();assert.deepEqual(chosenIds(),[10,12]);

const estimateCtx={console,Date,Map,Set,document:{addEventListener(){}},$:(s)=>element(s),$$:()=>[],
 state:{projectId:3,projectData:{project:{id:3,currency:'AUD',can_edit:true},lines:[]},view:'estimate'},
 estimateViewState:{collapsed:new Set(),expanded:new Set(),query:'',bulkCollapsed:true},
 scopeKey:c=>`3:${c}`,estimateSectionName:l=>l.category_key||l.category_snapshot||'Other',escapeHtml:esc,
 fmtMoney:n=>String(n||0),fmtNumber:n=>String(n||0),renderEstimateLine:()=>'<tr><td>Assembly</td></tr>',
 scopeNames:()=>[],fitEstimateText:()=>{},syncExpandEstimateAll:()=>{},
 restoreEstimateViewPreferences:()=>{},saveEstimateViewPreferences:()=>{}};
const lines=[{id:11,category_key:'Lighting',total_material:100,quoted_total:150},{id:12,category_key:'Power',total_material:50,quoted_total:80}];
estimateCtx.state.projectData.lines=lines;
vm.createContext(estimateCtx);
vm.runInContext(read('estimate_extras.js'),estimateCtx);
const allCategories=element('#toggle-all-categories');
allCategories.setAttribute=(key,value)=>{allCategories[key]=value;};
const estimateSrc=read('estimate_workspace.js');
vm.runInContext(estimateSrc.slice(estimateSrc.indexOf('function renderGroupedEstimate(lines){'),estimateSrc.indexOf('async function estimateOperation(')),estimateCtx);
estimateCtx.estimateViewState.collapsed.add('3:Lighting');estimateCtx.estimateViewState.collapsed.add('3:Power');
vm.runInContext('renderGroupedEstimate(state.projectData.lines)',estimateCtx);
assert.equal(element('#estimate-columns-heading').classList.contains('hidden'),true,'Shrink All hides item-level heading');
assert.match(element('#estimate-lines').innerHTML,/aria-label="Expand Lighting"[^>]*aria-expanded="false">▲</);
assert.equal(allCategories.textContent,'▲');
assert.equal(allCategories['aria-label'],'Expand all categories');
assert.equal(allCategories['aria-expanded'],'false');
estimateCtx.estimateViewState.collapsed.delete('3:Lighting');
vm.runInContext('renderGroupedEstimate(state.projectData.lines)',estimateCtx);
assert.equal(element('#estimate-columns-heading').classList.contains('hidden'),false,'Expanding a scope restores the heading');
assert.match(element('#estimate-lines').innerHTML,/aria-label="Collapse Lighting"[^>]*aria-expanded="true">▼</);
assert.equal(allCategories.textContent,'▼');
assert.equal(allCategories['aria-label'],'Collapse all categories');
assert.equal(allCategories['aria-expanded'],'true');

const app=read('app.js');
Object.assign(estimateCtx,{estimateLineHighlightLevel:()=>0,estimateHighlightTitle:()=>'',estimateLineHighlighted:()=>false,
 lightingCategories:new Set(),alternativeEditor:()=>'',alternativeAmounts:()=>'',catalogLaborLabel:()=>'',
 componentLabel:()=>'Lamp',componentLaborLabel:()=>''});
vm.runInContext(app.slice(app.indexOf('function renderEstimateLine(line)'),app.indexOf('let suggestionTimer;')),estimateCtx);
const assembly={...lines[0],display_name:'Batten',components:[{id:31}]};
assert.match(estimateCtx.renderEstimateLine(assembly),/aria-label="Expand component details"[^>]*aria-expanded="false">▲</);
estimateCtx.estimateViewState.expanded.add(assembly.id);
const expandedAssembly=estimateCtx.renderEstimateLine(assembly);
assert.match(expandedAssembly,/aria-label="Collapse component details"[^>]*aria-expanded="true">▼</);
assert.match(expandedAssembly,/aria-label="Copy component">\+</);

const revisionCtx={console,Date,Map,Set,document:{addEventListener(){}},$:(s)=>element(s),$$:()=>[],escapeHtml:esc,
 fmtMoney:(v,c)=>`${c||'AUD'} ${Number(v||0).toFixed(2)}`,fmtNumber:v=>String(v),
 productivityState:{revisionRows:[],revisionRequest:0,revisionProject:42,revisionSelectedId:null},
 api:async(url)=>{
  assert.match(url,/\/api\/projects\/42\/revisions\/10\?((compare=current)|(view=1))/);
  return {snapshot:{project:{currency:'AUD'},lines:[{name_snapshot:'Downlight',reference_name:'D1',notes:'DALI dimming',quantity:10,uom:'EA',quoted_total:200,category_snapshot:'Lighting'}],totals:{material:100,hours:1,labor:70,quoted:200}},
   comparison:{before_currency:'AUD',after_currency:'AUD',before_totals:{material:100,hours:1,labor:70,quoted:200},after_totals:{material:120,hours:2,labor:80,quoted:230},changes:[{name:'Downlight',kind:'Changed',fields:{quantity:{before:10,after:12},quoted_total:{before:200,after:230}}}],settings:{}}};
 }};
vm.createContext(revisionCtx);
vm.runInContext(read('lighting_alternatives.js'),revisionCtx);
const ps=read('productivity.js');
vm.runInContext(ps.slice(ps.indexOf('function revisionRow('),ps.indexOf('function renderImportPreview(')),revisionCtx);
(async()=>{
 vm.runInContext("renderRevisions([{id:10,label:'Original',author:'Author',currency:'AUD',created_at:'2026-11-01T10:00:00Z',quoted:200,can_delete:true,can_redeploy:true}])",revisionCtx);
 assert.match(element('#revision-list').innerHTML,/data-view-revision="10"/);
 assert.match(element('#revision-list').innerHTML,/data-compare-revision="10"/);
 assert.doesNotMatch(element('#revision-list').innerHTML,/View & compare/);
 await vm.runInContext('viewRevision(10)',revisionCtx);
 assert.match(element('#revision-comparison').innerHTML,/Read-only saved snapshot/);
 assert.match(element('#revision-comparison').innerHTML,/Remarks: DALI dimming/);
 vm.runInContext('showRevisionComparePicker(10)',revisionCtx);
 assert.match(element('#revision-comparison').innerHTML,/Show differences/);
 element('#revision-compare-target').value='current';
 await vm.runInContext('compareRevision(10)',revisionCtx);
 assert.match(element('#revision-diff-results').innerHTML,/Changed estimate items/);
 assert.match(element('#revision-diff-results').innerHTML,/Saved: Original/);
 console.log('v3.7.24 UX tests passed: global search, collapsed estimate headers, separate revision view and compare.');
})().catch(e=>{console.error(e);process.exitCode=1;});
