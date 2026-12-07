/* Shared surface for the estimate and the standalone Takeoff page. */
const takeoffUI = {
  key:null, user:null, request:0, view:null, data:null, drafts:[], selected:new Map(),
  file:0, filter:'all', page:0, busy:false, error:'', notice:'', dialog:null, catalogSearch:0
};
const takeoffStatuses = {ready:'Ready',review:'Mapping review',quantity:'Quantity review',generated:'Generated',changed:'Source changed'};
const takeoffScopes = {any:'Any new work',lighting:'General lighting',emergency:'Emergency lighting',controls:'Lighting controls',power:'Power',
  communications:'Communications',distribution:'Distribution',containment:'Tray, conduit & pits',submains:'Submains',
  demolition:'Demolition / removal',existing:'Existing / retained',other:'Other'};
const takeoffModes = {item:'Separate item per source row',group:'Sum matching rows into one item',linear:'Linear profile per run',
  suspended:'Suspended profile + 2 anchors/m',track:'Track per run',route:'Cable route metres',allowance:'Conditional zero-quantity allowance'};
const takeoffTriggers = {general:'General lighting',emergency:'Emergency lighting',dali:'DALI general lighting'};
const takeoffChecks = {'':'Standard keyword match',phase:'Require confirmed single phase',rating:'Match outlet current rating',new_board:'New boards only'};
const toEscape = value => escapeHtml(value);
const toFormat = value => Number(value).toLocaleString('en-AU',{maximumFractionDigits:4});
const toCatalogId = id => 'CAT-'+String(id).padStart(6,'0');
const toRows = () => (takeoffUI.data?.files || []).flatMap(f=>f.rows);
const toRow = id => toRows().find(r=>r.id===Number(id));
const toRule = id => takeoffUI.data?.rules.find(r=>r.id===Number(id));
function toOptions(options,current) {
  return Object.entries(options).map(([k,v])=>`<option value="${toEscape(k)}" ${String(current)===k?'selected':''}>${toEscape(v)}</option>`).join('');
}
function toPath(key) {
  return String(key).startsWith('draft-') ? '/api/takeoff/drafts/'+String(key).slice(6) : '/api/projects/'+Number(key)+'/takeoff';
}
function toButton(action,label,extra='',primary=false) {
  return `<button type="button" class="button ${primary?'primary':'secondary'} small" data-to="${action}" ${extra}>${toEscape(label)}</button>`;
}
function resetTakeoff() {
  takeoffUI.request++;
  Object.assign(takeoffUI,{key:null,user:null,view:null,data:null,drafts:[],selected:new Map(),file:0,filter:'all',page:0,busy:false,error:'',notice:'',dialog:null});
  for(const id of ['#takeoff-page-host','#estimate-takeoff-host','#takeoff-picker','#takeoff-dialog-body']){
    const el=$(id); if(el)el.replaceChildren();
  }
}
function takeoffCurrent(key,user) {
  return state.user?.id===user && takeoffUI.key===key && takeoffUI.user===user;
}
function prepareTakeoff(key,view) {
  const user=state.user?.id, same=takeoffCurrent(key,user);
  if(!same) {
    takeoffUI.request++;
    Object.assign(takeoffUI,{key,user,data:null,selected:new Map(),file:0,filter:'all',page:0,busy:false,error:'',notice:''});
    $('#estimate-takeoff').open=true;
    if($('#takeoff-dialog').open)$('#takeoff-dialog').close();
  }
  takeoffUI.view=view;
  return same;
}
function syncEstimateTakeoff() {
  const key=state.projectData?.project?.id;
  $('#estimate-takeoff').hidden=!key;
  if(!key) {
    $('#estimate-takeoff-host').replaceChildren();
    return;
  }
  const previous=takeoffUI.view, same=prepareTakeoff(key,'estimate');
  if(!same || previous!=='estimate' || !takeoffUI.data && !takeoffUI.loading)void refreshTakeoff();
}
async function openTakeoffPage(id) {
  const key=id==null?null:(String(id).startsWith('draft-')?String(id):Number(id)), user=state.user?.id;
  prepareTakeoff(key,'takeoff');
  renderTakeoffPicker();
  const drafts=api('/api/takeoff/drafts').then(result=>{
    if(!takeoffCurrent(key,user)||state.view!=='takeoff')return;
    takeoffUI.drafts=result.drafts;
    renderTakeoffPicker();
  }).catch(error=>{if(takeoffCurrent(key,user))toast(error.message,true);});
  await Promise.all([drafts,refreshTakeoff()]);
}
function renderTakeoffPicker() {
  const selector=$('#takeoff-picker');
  selector.innerHTML='<option value="">Choose a takeoff</option><optgroup label="Estimates">'+
    state.projects.filter(p=>p.can_view).map(p=>`<option value="${p.id}">${toEscape(p.name)}</option>`).join('')+'</optgroup>'+
    '<optgroup label="Standalone takeoffs">'+takeoffUI.drafts.map(d=>`<option value="draft-${d.id}">${toEscape(d.name)}</option>`).join('')+'</optgroup>';
  selector.value=takeoffUI.key??'';
}
async function refreshTakeoff() {
  const {key,user}=takeoffUI, request=++takeoffUI.request;
  takeoffUI.loading=true;takeoffUI.error='';renderTakeoff();
  try {
    const data=key?await api(toPath(key)):null;
    if(request!==takeoffUI.request || !takeoffCurrent(key,user))return;
    takeoffUI.data=data;
    const ready=new Map(toRows().filter(r=>r.status==='ready').map(r=>[r.id,r.token]));
    for(const [id,token] of takeoffUI.selected)if(ready.get(id)!==token)takeoffUI.selected.delete(id);
    if(takeoffUI.file && !data?.files.some(f=>f.id===takeoffUI.file))takeoffUI.file=0;
  } catch(error) {
    if(request===takeoffUI.request && takeoffCurrent(key,user)){takeoffUI.error=error.message;takeoffUI.data=null;}
  } finally {
    if(request===takeoffUI.request && takeoffCurrent(key,user)){takeoffUI.loading=false;renderTakeoff();}
  }
}
function filteredTakeoffRows(){
  return toRows().filter(r=>(!takeoffUI.file||r.file_id===takeoffUI.file)&&(takeoffUI.filter==='all'||r.status===takeoffUI.filter));
}
function takeoffRowHtml(r,edit) {
  const reason=r.reason||r.mapping_note||r.plan.warning||'';
  const allowEdit=edit && !r.line_id;
  const project=takeoffUI.data.project_id;
  const ref=toEscape(r.ref||r.description);
  const provenance=`${r.filename} · ${r.sheet} · row ${r.row}`;
  const detail=[r.route,r.ref?r.description:'',r.section].filter(Boolean).join(' · ');
  const qty=r.quantity==null?(r.raw_quantity && r.raw_quantity!=='0'?r.raw_quantity:'Unmeasured'):toFormat(r.quantity);
  const editNote=Object.keys(r.overrides).length?' · Reviewed measurement':'';
  const info=[r.note,r.supplier,...Object.entries(r.locations).map(([k,v])=>k+': '+v)].filter(Boolean).join(' · ');
  const mapped = r.item?[r.item.id?toCatalogId(r.item.id):'',r.item.name].filter(Boolean).join(' · '):r.target;
  let result=r.status==='generated'||r.status==='changed'?`<a href="${pageAddress('estimate',project)}" data-to="find-line" data-id="${r.line_id}" class="text-button">Estimate item #${r.line_id}</a>`:'';
  if(allowEdit){
    result+=`<button class="text-button" type="button" data-to="row-map" data-id="${r.id}">${r.rule_id?'Mapping':'Map item'}</button>`;
    result+=`<button class="text-button" type="button" data-to="measure" data-id="${r.id}">Measure</button>`;
  }
  return `<tr><td><input type="checkbox" data-to-select="${r.id}" aria-label="Select ${ref}" ${edit&&r.status==='ready'?'':'disabled'} ${takeoffUI.selected.has(r.id)?'checked':''}></td>
    <td><strong>${ref}</strong><small>${toEscape(detail)}</small><small title="${toEscape(info)}">${toEscape(provenance)}</small></td>
    <td class="to-qty">${toEscape(qty)} ${toEscape(r.unit)}${r.length?`<small>${toFormat(r.length)} m/run</small>`:''}${editNote?'<small>Reviewed</small>':''}</td>
    <td>${toEscape(mapped||'—')}${r.status==='ready'&&r.plan.quantity!==r.quantity?`<small>Estimate quantity ${toFormat(r.plan.quantity)} ${toEscape(r.item.base_uom||'EA')}</small>`:''}</td>
    <td><span class="to-status to-${r.status}">${takeoffStatuses[r.status]}</span>${reason?`<small>${toEscape(reason)}</small>`:''}<div class="to-row-actions">${result}</div></td></tr>`;
}
function renderTakeoff() {
  const inline=state.view==='estimate';
  if((!inline && state.view!=='takeoff')||takeoffUI.view!==state.view)return;
  const host=$(inline?'#estimate-takeoff-host':'#takeoff-page-host');
  const {data,key,busy,error,notice}=takeoffUI;
  if(inline)$('#estimate-takeoff-summary').textContent='';
  if(!key){host.innerHTML='<p class="helper-text">Choose an estimate above or start a standalone takeoff.</p>';return;}
  if(error){host.innerHTML=`<p role="alert">${toEscape(error)} ${toButton('retry','Retry')}</p>`;return;}
  if(!data){host.innerHTML='<p role="status" class="helper-text">Opening takeoff…</p>';return;}
  const all=toRows(), files=data.files, edit=data.can_edit, ready=all.filter(r=>r.status==='ready').length;
  const count=`${files.length} workbook${files.length===1?'':'s'} · ${all.length} rows · ${ready} ready`;
  if(inline)$('#estimate-takeoff-summary').textContent=count;
  const link=inline?`<a class="text-button" href="${pageAddress('takeoff',key)}">Open full takeoff ↗</a>`:
    data.project_id?`<a class="text-button" href="${pageAddress('estimate',data.project_id)}">Open estimate ↗</a>`:toButton('attach','Link to estimate');
  const top=`<div class="takeoff-toolbar"><div class="to-context">${inline?'':`<h2>${toEscape(data.name)}</h2><small>${data.project_id?'Linked estimate':'Standalone takeoff'} · ${count}</small>`}</div>
    <div class="to-actions">${link} ${!inline?toButton('retry','Refresh'):''} ${toButton('rules','Mappings')} ${edit?toButton('upload','Upload workbooks','',true):'<small>Read-only</small>'}</div>
    <input class="hidden" type="file" accept=".xlsx" multiple data-to-files aria-label="Upload takeoff workbooks"></div>`;
  let html=top;
  if(notice)html+=`<p class="to-notice" role="status">${toEscape(notice)}</p>`;
  if(!files.length)html+='<p class="helper-text to-empty">Upload up to four Excel takeoff workbooks at a time. Each workbook becomes a list.</p>';
  else{
    const options={all:'All rows',...takeoffStatuses};
    const overlaps=files.reduce((n,f)=>n+f.overlaps,0);
    html+=`<div class="takeoff-tabs" aria-label="Workbook lists">${[{id:0,label:'All lists',rows:all},...files].map(f=>
      `<button type="button" data-to="file" data-id="${f.id}" aria-pressed="${f.id===takeoffUI.file}" title="${toEscape(f.filename||'All workbooks')}">${toEscape(f.label)} <small>${f.rows.length}</small></button>`).join('')}</div>
      <div class="takeoff-toolbar to-review"><label>Show <select data-to-filter>${toOptions(options,takeoffUI.filter)}</select></label>
      <div class="to-actions">${edit?toButton('select-all','Select all ready',ready?'':'disabled')+toButton('clear','Clear selection',takeoffUI.selected.size?'':'disabled')+toButton('generate','Generate estimate ('+takeoffUI.selected.size+')',takeoffUI.selected.size?'':'disabled',true):''}</div></div>`;
    const visible=filteredTakeoffRows(), pageSize=60;
    takeoffUI.page=Math.min(takeoffUI.page,Math.max(0,Math.ceil(visible.length/pageSize)-1));
    const page=visible.slice(takeoffUI.page*pageSize,(takeoffUI.page+1)*pageSize);
    const eligible=page.filter(r=>r.status==='ready');
    html+=`<div class="takeoff-table-wrap"><table class="takeoff-table"><thead><tr><th><input type="checkbox" data-to-page-select aria-label="Select ready rows on this page" ${edit&&eligible.length?'':'disabled'} ${eligible.length&&eligible.every(r=>takeoffUI.selected.has(r.id))?'checked':''}></th><th>Reference / source</th><th>Takeoff quantity</th><th>Catalog assembly</th><th>Review</th></tr></thead><tbody>${page.map(r=>takeoffRowHtml(r,edit)).join('')||'<tr><td colspan="5">No rows in this view.</td></tr>'}</tbody></table></div>
      <div class="takeoff-toolbar to-footer"><small>${visible.length?`${takeoffUI.page*pageSize+1}–${takeoffUI.page*pageSize+page.length} of ${visible.length}`:'0 rows'}${overlaps?' · '+overlaps+' repeated sheet rows reconciled':''}</small>
      ${visible.length>pageSize?`<div>${toButton('prev','Previous',takeoffUI.page?'':'disabled')} ${toButton('next','Next',(takeoffUI.page+1)*pageSize<visible.length?'':'disabled')}</div>`:''}</div>`;
    const pending=data.allowances.filter(a=>a.triggered&&!a.added);
    if(pending.length)html+=`<div class="to-allowances"><strong>Pending allowances</strong>${pending.map(a=>`<small>${toEscape(a.target)} · ${toEscape(a.reason||'Ready to add at zero quantity')}</small>`).join('')}${edit&&pending.some(a=>!a.reason)?toButton('allowances','Add ready allowances'):''}</div>`;
  }
  const scroll=host.querySelector('.takeoff-table-wrap')?.scrollTop||0;
  host.innerHTML=html;host.inert=busy;host.setAttribute('aria-busy',String(busy||takeoffUI.loading));
  const table=host.querySelector('.takeoff-table-wrap');if(table)table.scrollTop=scroll;
}

function toDialog(type,title,html,detail={}) {
  takeoffUI.dialog={type,key:takeoffUI.key,...detail};
  takeoffUI.catalogSearch++;
  $('#takeoff-dialog-title').textContent=title;
  $('#takeoff-dialog-body').innerHTML=html;
  $('#takeoff-dialog-error').textContent='';
  const dialog=$('#takeoff-dialog');if(!dialog.open)dialog.showModal();
}
function ruleList(query='') {
  const text=query.toLocaleLowerCase();
  return (takeoffUI.data?.rules||[]).filter(r=>[r.keywords.join(' '),r.target,r.catalog&&toCatalogId(r.catalog),r.hold,takeoffScopes[r.scope]].join(' ').toLocaleLowerCase().includes(text))
    .map(r=>`<button type="button" class="to-rule-row" data-to="edit-rule" data-id="${r.id}"><span><strong>${toEscape(r.keywords.join(' / ')||takeoffTriggers[r.trigger]+' allowance')}</strong><small>${toEscape(takeoffScopes[r.scope])} · ${toEscape(takeoffModes[r.mode])}</small></span><span>${toEscape([r.catalog?toCatalogId(r.catalog):'',r.target].filter(Boolean).join(' · '))}<small>${toEscape(r.enabled?r.hold:'Disabled')}</small></span></button>`).join('')||'<p>No matching mappings.</p>';
}
function showRules(){
  toDialog('rules','Keyword mappings',`<div class="takeoff-toolbar"><input type="search" data-to-rule-filter aria-label="Search mappings" placeholder="Search keywords, catalog name or ID">${takeoffUI.data.can_edit?toButton('new-rule','New mapping','',true):''}</div><div class="to-rule-list">${ruleList()}</div>`);
}
function editRule(r, row) {
  const edit=takeoffUI.data.can_edit;
  const rule=r||{keywords:row?[row.ref||row.description]:[],scope:row?.scope||'any',mode:'item',enabled:true};
  const values=`<label>Scope<select name="scope">${toOptions(takeoffScopes,rule.scope)}</select></label>
    <label>Quantity method<select name="mode">${toOptions(takeoffModes,rule.mode)}</select></label>
    <label class="to-wide" data-to-keywords>Keyword alternatives (one per line)<textarea name="keywords" rows="3">${toEscape(rule.keywords.join('\n'))}</textarea></label>
    <label class="to-wide" data-to-trigger>Allowance trigger<select name="trigger">${toOptions(takeoffTriggers,rule.trigger||'general')}</select></label>
    <label class="to-wide">Find catalog item<input type="search" data-to-catalog-search placeholder="Search the catalog by name or CAT number" autocomplete="off"></label>
    <div class="to-wide to-catalog-options" data-to-catalog-results></div>
    <label>Catalog ID<input name="catalog" placeholder="CAT-000620" value="${rule.catalog?toCatalogId(rule.catalog):''}"></label>
    <label>Exact catalog name<input name="target" maxlength="500" value="${toEscape(rule.target)}"></label>
    <label>Source check<select name="check">${toOptions(takeoffChecks,rule.check||'')}</select></label>
    <label>Estimate review note<input name="note" maxlength="800" value="${toEscape(rule.note)}"></label>
    <label class="to-wide">Hold for review until resolved<input name="hold" maxlength="500" value="${toEscape(rule.hold)}" placeholder="Enter a reason to hold matching rows"></label>
    <label class="to-check"><input name="enabled" type="checkbox" ${rule.enabled?'checked':''}> Mapping enabled</label>
    <label class="to-check"><input name="allow_unit" type="checkbox" ${rule.allow_unit?'checked':''}> I verified a 1:1 quantity for different units</label>`;
  toDialog('rule',r?'Edit mapping':'New mapping',`<form data-to-form="rule"><fieldset class="to-form" ${edit?'':'disabled'}>${values}</fieldset>
    <p class="helper-text">Saved mappings apply to pending rows across projects.</p><div class="to-dialog-actions">${toButton('rules','All mappings')}${edit?'<button type="submit" class="button primary small">Save mapping</button>':''}</div></form>`, {rule:r});
  ruleModeFields();
}
function ruleModeFields() {
  const form=$('[data-to-form="rule"]'); if(!form)return;
  const allowance=form.elements.mode.value==='allowance';
  form.querySelector('[data-to-keywords]').hidden=allowance;
  form.querySelector('[data-to-trigger]').hidden=!allowance;
}
let toCatalogTimer;
async function searchTakeoffCatalog(query,request) {
  if(request!==takeoffUI.catalogSearch)return;
  const box=$('[data-to-catalog-results]');if(!box)return;
  if(!query.trim()){box.replaceChildren();return;}
  box.textContent='Searching…';
  try {
    const id=query.trim().match(/^CAT[- ]?0*(\d+)$/i);
    const results=id?[(await api('/api/catalog/'+Number(id[1]))).item].filter(x=>x?.is_active):
      (await api('/api/catalog/search?include_incomplete=1&group_variants=0&limit=15&q='+encodeURIComponent(query))).results;
    if(request!==takeoffUI.catalogSearch||!box.isConnected)return;
    box.innerHTML=results.map(i=>`<button type="button" class="to-catalog-choice" data-to="pick-catalog" data-id="${i.id}" data-name="${toEscape(i.name)}"><strong>${toCatalogId(i.id)}</strong> ${toEscape(i.name)} <small>${toEscape(i.base_uom||'EA')}</small></button>`).join('')||'No catalog items found.';
  }catch(e){if(request===takeoffUI.catalogSearch)box.textContent=e.message;}
}

function showMeasure(row) {
  const locations=Object.entries(row.locations).map(([k,v])=>k+' '+v).join(' · ');
  const labels={quantity:'Total quantity',length:'Length per run (m)',runs:'Number of runs'};
  toDialog('measure','Review measurement',`<p><strong>${toEscape(row.ref||row.description)}</strong> · ${toEscape(row.filename)} / ${toEscape(row.sheet)} / row ${row.row}</p><p>${toEscape(row.note||row.reason)}</p>
    <p class="helper-text">Workbook total ${toEscape(row.raw_quantity||'blank')} ${toEscape(row.unit)}${locations?' · '+toEscape(locations):''}. A blank override uses the workbook value.</p>
    <form data-to-form="measure"><div class="to-form"><label>Unit<input name="unit" maxlength="30" value="${toEscape(row.overrides.unit)}" placeholder="${toEscape(row.unit)}"></label>${Object.entries(labels).map(([k,l])=>`<label>${l}<input type="number" name="${k}" min="${k==='runs'?'1':'0'}" step="${k==='runs'?'1':'any'}" value="${row.overrides[k]??''}" placeholder="${row[k]??''}"></label>`).join('')}</div><div class="to-dialog-actions"><button class="button primary small">Save measurement</button></div></form>`,
    {row});
}
function showAttach(generate=false) {
  const options={'':'Choose an estimate',new:'Create a new estimate'};
  for(const p of state.projects.filter(p=>p.can_edit))options['p'+p.id]=p.name;
  toDialog('attach',generate?'Generate estimate from takeoff':'Link takeoff to estimate',`<form data-to-form="attach" class="to-form">
    <label class="to-wide">Estimate<select required name="project">${toOptions(options,'')}</select></label>
    <label class="to-wide" data-to-new-name hidden>New estimate name<input name="name" maxlength="180" value="${toEscape(takeoffUI.data.name)}"></label>
    <div class="to-wide to-dialog-actions"><button type="submit" class="button primary">${generate?'Link & generate '+takeoffUI.selected.size+' rows':'Link takeoff'}</button></div></form>`, {generate});
}
function selectionPayload(){
  return [...takeoffUI.selected].map(([id,token])=>({id,token}));
}
function generationMessage(r) {
  const count=(n,s)=>n+' '+s+(n===1?'':'s');
  return `${count(r.generated,'source row')} applied · ${count(r.lines_added,'estimate item')} added · ${count(r.allowances_added,'allowance')} added.${r.warnings.length?' Pending allowance mappings: '+r.warnings.join(' / '):''}`;
}
async function takeoffGenerate(key,selection){
  if(Number(key)===state.projectId && hasUncommittedProjectSettings()){
    throw new Error('Finish saving estimate settings before generating items.');
  }
  return api(toPath(key)+'/generate',{method:'POST',body:{selected:selection}});
}
async function updateActiveEstimate(pid) {
  if(pid===state.projectId && !hasUncommittedProjectSettings())await loadProject(pid,{force:true});
  await loadDashboard(false);
}
async function toAction(el) {
  const action=el.dataset.to,{key,user,data}=takeoffUI;
  const host=el.closest('#estimate-takeoff-host,#takeoff-page-host');
  if(action==='close'){$('#takeoff-dialog').close();return;}
  if(action==='new-draft'){
    toDialog('draft','New standalone takeoff','<form class="to-form" data-to-form="draft"><label class="to-wide">Takeoff name<input required name="name" maxlength="180" autofocus></label><div class="to-wide to-dialog-actions"><button type="submit" class="button primary small">Create takeoff</button></div></form>');return;
  }
  if(action==='retry'){await refreshTakeoff();return;}
  if(!data || takeoffUI.busy)return;
  if(action==='upload'){host.querySelector('[data-to-files]').click();return;}
  if(action==='rules'){showRules();return;}
  if(action==='edit-rule'||action==='new-rule'){editRule(toRule(el.dataset.id));return;}
  if(action==='pick-catalog'){
    const form=el.closest('form');form.elements.catalog.value=toCatalogId(Number(el.dataset.id));form.elements.target.value=el.dataset.name;
    form.querySelector('[data-to-catalog-search]').value=el.dataset.name;form.querySelector('[data-to-catalog-results]').replaceChildren();return;
  }
  if(action==='row-map'){
    const row=toRow(el.dataset.id);
    if(row.rule_id){
      toDialog('row-map','Mapping for '+(row.ref||row.description),`<p>${toEscape(row.description||row.ref)}</p><p>${toEscape(row.reason||row.mapping_note||row.target)}</p><div class="to-dialog-actions">${toButton('specific-rule','New specific mapping',`data-id="${row.id}"`)} ${toButton('edit-rule','Edit matched mapping',`data-id="${row.rule_id}"`,true)}</div>`);
    }else editRule(null,row);
    return;
  }
  if(action==='specific-rule'){editRule(null,toRow(el.dataset.id));return;}
  if(action==='measure'){showMeasure(toRow(el.dataset.id));return;}
  if(action==='attach'){showAttach();return;}
  if(action==='file'){takeoffUI.file=Number(el.dataset.id);takeoffUI.page=0;renderTakeoff();return;}
  if(action==='next'||action==='prev'){takeoffUI.page+=action==='next'?1:-1;renderTakeoff();return;}
  if(action==='select-all'||action==='clear'){
    takeoffUI.selected.clear();
    if(action==='select-all')for(const r of toRows())if(r.status==='ready')takeoffUI.selected.set(r.id,r.token);
    renderTakeoff();return;
  }
  if(action==='find-line'){
    if(state.view!=='estimate'||state.projectId!==data.project_id)await openProject(data.project_id);
    if(state.projectId!==data.project_id)return;
    const line=state.projectData?.lines.find(l=>l.id===Number(el.dataset.id));if(!line)return;
    estimateViewState.collapsed.delete(scopeKey(estimateSectionName(line)));estimateViewState.query='';
    $('#estimate-find-input').value='';renderGroupedEstimate(state.projectData.lines);
    document.querySelector(`tr.assembly-row[data-line-id="${line.id}"]`)?.scrollIntoView({block:'center'});return;
  }
  if(action==='generate'||action==='allowances'){
    if(!data.project_id){showAttach(true);return;}
    await runTakeoffWrite(async()=>{
      const result=await takeoffGenerate(key,action==='allowances'?[]:selectionPayload());
      if(takeoffCurrent(key,user)){
        takeoffUI.notice=generationMessage(result);takeoffUI.selected.clear();
        await updateActiveEstimate(data.project_id);
      }
    });
  }
}
async function runTakeoffWrite(work) {
  if(takeoffUI.busy)return;
  const {key,user}=takeoffUI;
  takeoffUI.busy=true;renderTakeoff();
  try {await work();}
  finally {
    if(takeoffCurrent(key,user)){
      takeoffUI.busy=false;
      await refreshTakeoff();
    }
  }
}
async function takeoffSubmit(form) {
  const dialog=takeoffUI.dialog,{key,user}=takeoffUI;
  if(!dialog || dialog.key!==key || form.dataset.busy)return;
  form.dataset.busy='1';form.inert=true;$('#takeoff-dialog-error').textContent='';
  const f=new FormData(form);
  try{
    switch(form.dataset.toForm){
      case 'draft':{
        const d=await api('/api/takeoff/drafts',{method:'POST',body:{name:f.get('name')}});
        if(!takeoffCurrent(key,user))return;
        $('#takeoff-dialog').close();location.hash=pageAddress('takeoff','draft-'+d.id);return;
      }
      case 'rule':{
        const id=String(f.get('catalog')||'').trim();
        if(id && !/^(?:CAT[- ]?)?\d+$/i.test(id))throw new Error('Enter a catalog ID such as CAT-000620.');
        const payload={id:dialog.rule?.id,expected_revision:dialog.rule?.revision,keywords:String(f.get('keywords')||'').split('\n').filter(x=>x.trim()),
          scope:f.get('scope'),mode:f.get('mode'),trigger:f.get('trigger'),catalog:id?Number(id.replace(/^CAT[- ]?/i,'')):null,target:f.get('target'),
          hold:f.get('hold'),note:f.get('note'),check:f.get('check'),enabled:f.has('enabled'),allow_unit:f.has('allow_unit')};
        await api('/api/takeoff/rules',{method:'POST',body:payload});
        if(!takeoffCurrent(key,user))return;
        takeoffUI.notice='Mapping saved. Pending rows have been matched again.';break;
      }
      case 'measure':{
        await api(toPath(key)+'/measurement',{method:'POST',body:{id:dialog.row.id,expected:dialog.row.measurement_version,
          quantity:f.get('quantity'),length:f.get('length'),runs:f.get('runs'),unit:f.get('unit')}});
        if(!takeoffCurrent(key,user))return;
        takeoffUI.notice='Reviewed measurement saved.';break;
      }
      case 'attach':{
        const target=f.get('project'),selection=selectionPayload();
        const result=await api(toPath(key)+'/attach',{method:'POST',body:target==='new'?{new_name:f.get('name')}:{project_id:Number(target.slice(1))}});
        if(!takeoffCurrent(key,user))return;
        $('#takeoff-dialog').close();
        const pid=result.project_id;
        try {
          if(dialog.generate)toast(generationMessage(await takeoffGenerate(pid,selection)));
        } finally {
          if(takeoffCurrent(key,user)){
            location.hash=pageAddress('takeoff',pid);
            await updateActiveEstimate(pid);
            if(takeoffUI.key===pid)await refreshTakeoff();
          }
        }
        return;
      }
    }
    $('#takeoff-dialog').close();await refreshTakeoff();
  } finally {form.inert=false;delete form.dataset.busy;}
}
document.addEventListener('click',event=>{
  const el=event.target.closest('[data-to]');if(!el)return;
  if(el.tagName==='A'&&(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey))return;
  event.preventDefault();toAction(el).catch(e=>toast(e.message,true));
});
document.addEventListener('submit',event=>{
  const form=event.target.closest('[data-to-form]');if(!form)return;
  event.preventDefault();takeoffSubmit(form).catch(e=>{
    if($('#takeoff-dialog').open)$('#takeoff-dialog-error').textContent=e.message;else toast(e.message,true);
  });
});
document.addEventListener('input',event=>{
  const input=event.target;
  if(input.matches('[data-to-rule-filter]'))$('.to-rule-list').innerHTML=ruleList(input.value);
  if(input.matches('[data-to-catalog-search]')){
    const request=++takeoffUI.catalogSearch;clearTimeout(toCatalogTimer);
    toCatalogTimer=setTimeout(()=>searchTakeoffCatalog(input.value,request),200);
  }
});
document.addEventListener('change',event=>{
  const el=event.target;
  if(el.id==='takeoff-picker'){
    if(el.value)location.hash=pageAddress('takeoff',el.value);
    else if(takeoffUI.key)renderTakeoffPicker();
  }else if(el.matches('[data-to-files]')){
    const files=[...el.files];el.value='';
    if(!files.length)return;
    if(files.length>4){toast('Choose up to four workbooks per upload.',true);return;}
    const {key,user}=takeoffUI;const body=new FormData();files.forEach(f=>body.append('files',f));
    runTakeoffWrite(async()=>{
      const r=await api(toPath(key)+'/import',{method:'POST',headers:{'X-Takeoff-File-Version':takeoffUI.data.file_version},body});
      if(takeoffCurrent(key,user))takeoffUI.notice=`${r.imported} workbook${r.imported===1?'':'s'} imported · ${r.unchanged} already uploaded.`;
    }).catch(e=>toast(e.message,true));
  }else if(el.matches('[data-to-select],[data-to-page-select]')){
    const rows=el.hasAttribute('data-to-select')?[toRow(el.dataset.toSelect)]:filteredTakeoffRows().slice(takeoffUI.page*60,(takeoffUI.page+1)*60);
    for(const r of rows)if(r?.status==='ready'){if(el.checked)takeoffUI.selected.set(r.id,r.token);else takeoffUI.selected.delete(r.id);}
    renderTakeoff();
  }else if(el.matches('[data-to-filter]')){
    takeoffUI.filter=el.value;takeoffUI.page=0;renderTakeoff();
  }else if(el.matches('[data-to-form="rule"] [name="mode"]'))ruleModeFields();
  else if(el.matches('[data-to-form="attach"] [name="project"]')){
    const label=el.form.querySelector('[data-to-new-name]');label.hidden=el.value!=='new';el.form.elements.name.required=!label.hidden;
  }
});
