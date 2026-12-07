/* Takeoff directory, workbook review and estimate generation. */
const takeoffUI = {
  key:null, user:null, request:0, data:null, cards:null, selected:new Map(), file:null,
  filter:'all', page:0, loading:false, busy:false, error:'', notice:'', dialog:null, catalogSearch:0
};
const takeoffPageSize = 25;
const takeoffStatuses = {ready:'Ready',review:'Needs mapping',quantity:'Check quantity',generated:'Added to estimate',changed:'Source changed'};
const takeoffScopes = {any:'Any new work',lighting:'General lighting',emergency:'Emergency lighting',controls:'Lighting controls',power:'Power',
  communications:'Communications',distribution:'Distribution',containment:'Tray, conduit & pits',submains:'Submains',
  demolition:'Demolition / removal',existing:'Existing / retained',other:'Other'};
const takeoffModes = {item:'Separate item per source row',group:'Sum matching rows into one item',linear:'Linear profile per run',
  suspended:'Suspended profile + 2 anchors/m',track:'Track per run',route:'Cable route metres',allowance:'Conditional zero-quantity allowance'};
const takeoffTriggers = {general:'General lighting',emergency:'Emergency lighting',dali:'DALI general lighting'};
const takeoffChecks = {'':'Standard keyword match',phase:'Require confirmed single phase',rating:'Match outlet current rating',new_board:'New boards only'};
const toEscape = value => escapeHtml(value);
const toFormat = value => Number(value).toLocaleString('en-AU',{maximumFractionDigits:4});
const toCount = (number, noun) => `${toFormat(number)} ${noun}${number===1?'':'s'}`;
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
  takeoffUI.catalogSearch++;
  Object.assign(takeoffUI,{key:null,user:null,data:null,cards:null,file:null,selected:new Map(),filter:'all',page:0,
    loading:false,busy:false,error:'',notice:'',dialog:null});
  if($('#takeoff-dialog').open)$('#takeoff-dialog').close();
  for(const id of ['#takeoff-page-host','#takeoff-cards','#takeoff-dialog-body'])$(id).replaceChildren();
  $('#takeoff-search').value='';
  $('#takeoff-type').value='all';
}
function takeoffCurrent(key,user) {
  return state.view==='takeoff' && state.user?.id===user && takeoffUI.key===key && takeoffUI.user===user;
}
async function openTakeoffPage(key=null,file=null) {
  const user=state.user?.id;
  const same=takeoffCurrent(key,user);
  const changed=!same || file!==takeoffUI.file;
  if(changed && $('#takeoff-dialog').open)$('#takeoff-dialog').close();
  if(!same){
    takeoffUI.request++;
    Object.assign(takeoffUI,{key,user,data:null,loading:false,busy:false,error:'',notice:'',dialog:null});
  }
  if(changed){
    takeoffUI.selected.clear();
    Object.assign(takeoffUI,{file,filter:'all',page:0,notice:''});
  }
  $('#takeoff-directory').hidden=key!==null;
  $('#takeoff-page-host').hidden=key===null;
  const missingFile=file!==null && file!==0 && !takeoffUI.data?.files.some(f=>f.id===file);
  if(key===null || !takeoffUI.data || missingFile || file===0 && !takeoffUI.data.files.length)await refreshTakeoff();
  else renderTakeoff();
  if(changed && takeoffCurrent(key,user)){
    const heading=$(key===null?'#takeoff-directory h2':'#takeoff-page-host h2');
    heading?.focus();
  }
}
async function refreshTakeoff() {
  const {key,user}=takeoffUI, request=++takeoffUI.request;
  takeoffUI.loading=true;
  takeoffUI.error='';
  renderTakeoff();
  try {
    const result=await api(key===null?'/api/takeoff/directory':toPath(key));
    if(request!==takeoffUI.request || !takeoffCurrent(key,user))return;
    if(key===null){
      takeoffUI.cards=result.takeoffs;
    }else{
      takeoffUI.data=result;
      if(takeoffUI.file!==null && (!result.files.length || takeoffUI.file!==0 && !result.files.some(f=>f.id===takeoffUI.file))){
        takeoffUI.file=null;
        takeoffUI.filter='all';
        takeoffUI.page=0;
        takeoffUI.selected.clear();
        takeoffUI.notice=result.files.length?'This workbook is no longer available. Choose another workbook.':'There are no workbooks to review.';
        history.replaceState(null,'',pageAddress('takeoff',key));
      }
      const ready=new Map(toRows().filter(r=>r.status==='ready').map(r=>[r.id,r.token]));
      for(const [id,token] of takeoffUI.selected)if(ready.get(id)!==token)takeoffUI.selected.delete(id);
    }
  }catch(error){
    if(request===takeoffUI.request && takeoffCurrent(key,user)){
      takeoffUI.error=error.message;
      if(key===null)takeoffUI.cards=null;
      else takeoffUI.data=null;
    }
  }finally{
    if(request===takeoffUI.request && takeoffCurrent(key,user)){
      takeoffUI.loading=false;
      renderTakeoff();
    }
  }
}
function directoryCard(card) {
  const linked=typeof card.key==='number', current=linked && card.key===state.projectId;
  const total=card.files.reduce((n,file)=>n+file.item_count,0);
  const badges=[current?'Current estimate':'',!card.can_edit?'View only':''].filter(Boolean);
  const summary=card.files.length?toCount(card.files.length,'workbook')+' · '+toCount(total,'item'):'No workbooks yet';
  return `<a class="takeoff-card${current?' is-current':''}" href="${pageAddress('takeoff',card.key)}">
    <span class="to-card-meta">${linked?'Linked estimate':'Standalone takeoff'}${badges.map(b=>`<span class="to-badge">${b}</span>`).join('')}</span>
    <strong>${toEscape(card.name)}</strong><span class="to-card-footer"><span>${summary}</span><span aria-hidden="true">→</span></span></a>`;
}
function renderTakeoffCards() {
  const target=$('#takeoff-cards'), {cards,error,loading}=takeoffUI;
  target.setAttribute('aria-busy',String(loading));
  if(error){target.innerHTML=`<p role="alert">${toEscape(error)} ${toButton('retry','Try again')}</p>`;return;}
  if(!cards){target.innerHTML='<p class="helper-text" role="status">Loading takeoffs…</p>';return;}
  const query=$('#takeoff-search').value.trim().toLocaleLowerCase(), type=$('#takeoff-type').value;
  const visible=cards.filter(card=>{
    const draft=typeof card.key==='string';
    return (type==='all'||(type==='draft')===draft) && (!query ||
      [card.name,...card.files.flatMap(f=>[f.label,f.filename])].some(s=>s.toLocaleLowerCase().includes(query)));
  });
  visible.sort((a,b)=>Number(b.key===state.projectId)-Number(a.key===state.projectId) ||
    Number(Boolean(b.files.length))-Number(Boolean(a.files.length)) || a.name.localeCompare(b.name,'en-AU',{numeric:true}));
  target.innerHTML=visible.length?visible.map(directoryCard).join(''):
    `<p class="to-empty" role="status">${cards.length?'No takeoffs match your search or filter.':'No takeoffs yet. Choose New takeoff to start.'}</p>`;
}
function filteredTakeoffRows() {
  const {data,file,filter}=takeoffUI;
  if(!data || file===null)return [];
  const rows=file===0?toRows():data.files.find(f=>f.id===file)?.rows||[];
  return filter==='all'?rows:rows.filter(r=>r.status===filter);
}
function takeoffRowHtml(r,edit,selectable) {
  const reason=r.reason||r.mapping_note||r.plan.warning||'';
  const ref=toEscape(r.ref||r.description);
  const detail=[r.route,r.ref?r.description:'',r.section].filter(Boolean).join(' · ');
  const source=(takeoffUI.file===0?r.filename+' · ':'')+r.sheet+' · row '+r.row;
  const info=[r.note,r.supplier,...Object.entries(r.locations).map(([k,v])=>k+': '+v)].filter(Boolean).join(' · ');
  const quantity=r.quantity==null?(r.raw_quantity && r.raw_quantity!=='0'?r.raw_quantity:'Not measured'):toFormat(r.quantity);
  const unit=/^(?:metre|meter)s?$/i.test(r.unit)?'m':r.unit;
  const item=r.item?.name||r.target||'No catalog match';
  let actions='';
  if(r.line_id)actions=`<a href="${pageAddress('estimate',takeoffUI.data.project_id)}" data-to="find-line" data-id="${r.line_id}" class="text-button">View estimate item</a>`;
  else if(edit){
    const mapping=`<button class="text-button" type="button" data-to="row-map" data-id="${r.id}">${r.rule_id?'Edit mapping':'Choose mapping'}</button>`;
    const measure=`<button class="text-button" type="button" data-to="measure" data-id="${r.id}">Edit quantity</button>`;
    actions=r.status==='quantity'?measure+mapping:mapping+measure;
  }
  const check=r.status==='ready'?`<input type="checkbox" data-to-select="${r.id}" aria-label="Select ${ref}" ${takeoffUI.selected.has(r.id)?'checked':''}>`:'';
  return `<tr>${selectable?`<td class="to-select-cell">${check}</td>`:''}
    <td class="to-item-cell"><strong>${ref}</strong>${detail?`<small>${toEscape(detail)}</small>`:''}<small title="${toEscape(info)}">${toEscape(source)}</small></td>
    <td data-label="Quantity" class="to-qty">${toEscape(quantity)}${r.quantity==null?`<small>${toEscape(unit)}</small>`:' '+toEscape(unit)}${r.length?`<small>${toFormat(r.length)} m/run</small>`:''}${Object.keys(r.overrides).length?'<small>Reviewed</small>':''}</td>
    <td data-label="Catalog item">${toEscape(item)}${r.item?.id?`<small>${toCatalogId(r.item.id)}</small>`:''}${r.status==='ready'&&r.plan.quantity!==r.quantity?`<small>Estimate quantity ${toFormat(r.plan.quantity)} ${toEscape(r.item.base_uom||'EA')}</small>`:''}</td>
    <td data-label="Status"><span class="to-status to-${r.status}">${takeoffStatuses[r.status]}</span>${reason?`<small>${toEscape(reason)}</small>`:''}${actions?`<div class="to-row-actions">${actions}</div>`:''}</td></tr>`;
}
function workbookCard(file) {
  const ready=file.rows.filter(r=>r.status==='ready').length;
  const added=file.rows.filter(r=>r.status==='generated').length;
  const review=file.rows.length-ready-added;
  const counts=[ready?toFormat(ready)+' ready':'',review?toFormat(review)+' to review':'',added?toFormat(added)+' added':''].filter(Boolean);
  return `<a class="takeoff-card to-workbook-card" href="${pageAddress('takeoff',takeoffUI.key,file.id)}">
    <strong>${toEscape(file.label)}</strong><span class="to-card-source">${toEscape(file.filename)}</span>
    <span class="to-card-footer"><span>${[toCount(file.rows.length,'item'),...counts].join(' · ')}</span><span aria-hidden="true">→</span></span></a>`;
}
function takeoffOverview(data) {
  const files=data.files;
  const review=files.length?`<a class="button secondary small" href="${pageAddress('takeoff',takeoffUI.key,0)}">Review all items</a>`:'';
  let html=`<div class="panel"><div class="takeoff-heading"><h3>Workbooks${files.length?` <span class="to-count">${files.length}</span>`:''}</h3>
    <div class="to-actions"><button type="button" class="text-button" data-to="retry">Refresh</button>${review}</div></div>`;
  if(files.length)html+=`<div class="takeoff-cards">${files.map(workbookCard).join('')}</div>`;
  else html+=`<p class="to-empty"><strong>No workbooks yet</strong>${data.can_edit?'<span>Use Upload workbooks to add up to four Excel files at a time.</span>':''}</p>`;
  html+='</div>';
  const pending=data.allowances.filter(a=>a.triggered&&!a.added);
  if(pending.length){
    html+=`<div class="panel to-allowances"><h3>Pending allowances</h3>${pending.map(a=>`<p><strong>${toEscape(a.target)}</strong><small>${toEscape(a.reason||'Ready to add at zero quantity')}</small></p>`).join('')}${data.can_edit&&pending.some(a=>!a.reason)?toButton('allowances','Add ready allowances'):''}</div>`;
  }
  return html;
}
function takeoffReview(data,workbook) {
  const rows=filteredTakeoffRows(), edit=data.can_edit;
  takeoffUI.page=Math.min(takeoffUI.page,Math.max(0,Math.ceil(rows.length/takeoffPageSize)-1));
  const start=takeoffUI.page*takeoffPageSize, page=rows.slice(start,start+takeoffPageSize);
  const ready=rows.filter(r=>r.status==='ready').length;
  const selectable=edit && ready>0;
  const needsReview=rows.some(r=>r.status==='review'||r.status==='quantity');
  const note=ready?'Select ready items to add them to your estimate.':needsReview?'Check quantities and choose catalog mappings to make items ready.':'';
  const repeats=(workbook?[workbook]:data.files).reduce((n,f)=>n+f.overlaps,0);
  return `<div class="panel to-review-panel"><div class="takeoff-heading"><div><h3>Review items</h3>${edit&&note?`<p class="helper-text">${note}</p>`:''}</div>${toButton('retry','Refresh')}</div>
    <div class="to-selection"><label>Status <select data-to-filter>${toOptions({all:'All items',...takeoffStatuses},takeoffUI.filter)}</select></label>
      ${selectable?`<div class="to-actions">${toButton('select-all','Select ready items')}${toButton('clear','Clear selection')}${toButton('generate','Generate estimate','',true)}</div>`:''}</div>
    <div class="takeoff-table-wrap"><table class="takeoff-table"><thead><tr>${selectable?'<th class="to-select-cell"><input type="checkbox" data-to-page-select aria-label="Select ready items on this page"></th>':''}<th scope="col" class="to-item-cell">Takeoff item</th><th scope="col" class="to-qty">Quantity</th><th scope="col">Catalog item</th><th scope="col">Status &amp; actions</th></tr></thead><tbody>${page.map(r=>takeoffRowHtml(r,edit,selectable)).join('')||`<tr><td colspan="${selectable?5:4}" class="to-empty">No items match this status.</td></tr>`}</tbody></table></div>
    <div class="takeoff-toolbar to-footer"><small>${rows.length?`${start+1}–${start+page.length} of ${toCount(rows.length,'item')}`:'0 items'}${repeats?' · '+toCount(repeats,'repeated sheet row')+' counted once':''}</small>
      ${rows.length>takeoffPageSize?`<div class="to-actions">${toButton('prev','Previous',start?'':'disabled')}${toButton('next','Next',start+page.length<rows.length?'':'disabled')}</div>`:''}</div></div>`;
}
function syncTakeoffSelection() {
  const host=$('#takeoff-page-host'), gen=host.querySelector('[data-to="generate"]');
  if(!gen)return;
  const selected=takeoffUI.selected;
  gen.disabled=!selected.size;
  gen.textContent=selected.size?`Generate estimate (${selected.size})`:'Generate estimate';
  host.querySelector('[data-to="clear"]').hidden=!selected.size;
  const boxes=[...host.querySelectorAll('[data-to-select]:not(:disabled)')];
  for(const box of boxes)box.checked=selected.has(Number(box.dataset.toSelect));
  const page=host.querySelector('[data-to-page-select]'), checked=boxes.filter(box=>box.checked).length;
  page.disabled=!boxes.length;
  page.checked=boxes.length>0 && checked===boxes.length;
  page.indeterminate=checked>0 && checked<boxes.length;
}
function renderTakeoff() {
  if(state.view!=='takeoff')return;
  const {key,file,data,busy,loading,error,notice}=takeoffUI;
  if(key===null){renderTakeoffCards();return;}
  const host=$('#takeoff-page-host');
  host.inert=busy;
  host.setAttribute('aria-busy',String(busy||loading));
  const wb=data?.files.find(f=>f.id===file);
  const crumb=`<nav class="to-breadcrumb" aria-label="Takeoff navigation"><a href="#/takeoff">All takeoffs</a>${file!==null && data?`<span aria-hidden="true">/</span><a href="${pageAddress('takeoff',key)}">${toEscape(data.name)}</a>`:''}</nav>`;
  if(error){host.innerHTML=crumb+`<div class="panel"><p role="alert">${toEscape(error)} ${toButton('retry','Try again')}</p></div>`;return;}
  if(!data){host.innerHTML=crumb+'<p role="status" class="helper-text">Opening takeoff…</p>';return;}
  const title=file===null?data.name:wb?.label||'All items';
  const context=file===null?(data.project_id?'Linked estimate':'Standalone takeoff'):wb?.filename||toCount(data.files.length,'workbook');
  const link=data.project_id?`<a class="button secondary small" href="${pageAddress('estimate',data.project_id)}">Open estimate</a>`:toButton('attach','Link to estimate');
  host.innerHTML=crumb+`<div class="takeoff-heading to-detail-heading"><div><h2 tabindex="-1">${toEscape(title)}</h2><p>${toEscape(context)}${data.can_edit?'':' · View only'}</p></div>
    <div class="to-actions">${link}${toButton('rules','Keyword mappings')}${file===null&&data.can_edit?toButton('upload','Upload workbooks','',true):''}</div></div>
    ${data.can_edit&&file===null?'<input hidden type="file" accept=".xlsx" multiple data-to-files aria-label="Upload takeoff workbooks">':''}
    ${notice?`<p class="to-notice" role="status">${toEscape(notice)}</p>`:''}`+(file===null?takeoffOverview(data):takeoffReview(data,wb));
  syncTakeoffSelection();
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
  const host=el.closest('#takeoff-page-host');
  if(action==='close'){$('#takeoff-dialog').close();return;}
  if(action==='new-draft'){
    toDialog('draft','New takeoff','<p class="helper-text">Start a standalone takeoff. You can link it to an estimate later.</p><form class="to-form" data-to-form="draft"><label class="to-wide">Takeoff name<input required name="name" maxlength="180" autofocus></label><div class="to-wide to-dialog-actions"><button type="submit" class="button primary small">Create takeoff</button></div></form>');return;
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
  if(action==='next'||action==='prev'){
    takeoffUI.page+=action==='next'?1:-1;
    renderTakeoff();
    $('#takeoff-page-host [data-to-filter]').focus();
    return;
  }
  if(action==='select-all'||action==='clear'){
    takeoffUI.selected.clear();
    if(action==='select-all')for(const r of filteredTakeoffRows())if(r.status==='ready')takeoffUI.selected.set(r.id,r.token);
    syncTakeoffSelection();return;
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
  if(input.id==='takeoff-search')renderTakeoffCards();
  if(input.matches('[data-to-rule-filter]'))$('.to-rule-list').innerHTML=ruleList(input.value);
  if(input.matches('[data-to-catalog-search]')){
    const request=++takeoffUI.catalogSearch;clearTimeout(toCatalogTimer);
    toCatalogTimer=setTimeout(()=>searchTakeoffCatalog(input.value,request),200);
  }
});
document.addEventListener('change',event=>{
  const el=event.target;
  if(el.id==='takeoff-type')renderTakeoffCards();
  else if(el.matches('[data-to-files]')){
    const files=[...el.files];el.value='';
    if(!files.length)return;
    if(files.length>4){toast('Choose up to four workbooks per upload.',true);return;}
    const {key,user}=takeoffUI;const body=new FormData();files.forEach(f=>body.append('files',f));
    runTakeoffWrite(async()=>{
      const r=await api(toPath(key)+'/import',{method:'POST',headers:{'X-Takeoff-File-Version':takeoffUI.data.file_version},body});
      if(takeoffCurrent(key,user))takeoffUI.notice=`${r.imported} workbook${r.imported===1?'':'s'} imported · ${r.unchanged} already uploaded.`;
    }).catch(e=>toast(e.message,true));
  }else if(el.matches('[data-to-select],[data-to-page-select]')){
    const start=takeoffUI.page*takeoffPageSize;
    const rows=el.hasAttribute('data-to-select')?[toRow(el.dataset.toSelect)]:filteredTakeoffRows().slice(start,start+takeoffPageSize);
    for(const r of rows)if(r?.status==='ready'){if(el.checked)takeoffUI.selected.set(r.id,r.token);else takeoffUI.selected.delete(r.id);}
    syncTakeoffSelection();
  }else if(el.matches('[data-to-filter]')){
    takeoffUI.filter=el.value;takeoffUI.page=0;takeoffUI.selected.clear();renderTakeoff();
    $('#takeoff-page-host [data-to-filter]').focus();
  }else if(el.matches('[data-to-form="rule"] [name="mode"]'))ruleModeFields();
  else if(el.matches('[data-to-form="attach"] [name="project"]')){
    const label=el.form.querySelector('[data-to-new-name]');label.hidden=el.value!=='new';el.form.elements.name.required=!label.hidden;
  }
});
