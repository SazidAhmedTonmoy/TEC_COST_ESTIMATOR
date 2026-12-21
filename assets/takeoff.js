/* Takeoff directory, workbook review and estimate generation. */
const takeoffUI = {
  key:null, user:null, request:0, data:null, cards:null, selected:new Map(), file:null,
  filter:'all', loading:false, busy:false, error:'', notice:'', dialog:null, catalogSearch:0
};
const takeoffStatuses = {ready:'Ready',review:'Needs mapping',quantity:'Check quantity',generated:'Added to estimate',changed:'Source changed'};
const takeoffScopes = {any:'Any new work',lighting:'General lighting',emergency:'Emergency lighting',controls:'Lighting controls',power:'Power',
  communications:'Communications',distribution:'Distribution',containment:'Tray, conduit & pits',submains:'Submains',
  demolition:'Demolition / removal',existing:'Existing / retained',other:'Other'};
const takeoffModes = {item:'Use each workbook quantity',group:'Combine quantities into one item',linear:'Linear profile per run',
  suspended:'Suspended profile with anchors',track:'Track per run',route:'Use the cable route length',allowance:'Add a zero-quantity allowance'};
const takeoffMethodHelp = {item:'Each matching row creates its own estimate item.',group:'Matching rows share one estimate item. Quantities of 2 and 3 become 5.',
  linear:'Use the number of runs and the measured profile length.',suspended:'Use the measured profile length and allow two anchors per metre.',
  track:'Use the run count and measured track length.',route:'Use each cable route’s measured metres.',
  allowance:'Add one allowance when the selected lighting work is generated. Enter its final quantity in the estimate.'};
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
  Object.assign(takeoffUI,{key:null,user:null,data:null,cards:null,file:null,selected:new Map(),filter:'all',
    loading:false,busy:false,error:'',notice:'',dialog:null});
  if($('#takeoff-dialog').open)$('#takeoff-dialog').close();
  for(const id of ['#takeoff-page-host','#takeoff-cards','#takeoff-directory-stats','#takeoff-dialog-body'])$(id).replaceChildren();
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
    if(key===null)takeoffUI.cards=null;
  }
  if(changed){
    takeoffUI.selected.clear();
    Object.assign(takeoffUI,{file,filter:'all',notice:''});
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
  return `<article class="to-card-wrap"><a class="takeoff-card${current?' is-current':''}" href="${pageAddress('takeoff',card.key)}">
    <span class="to-card-meta">${linked?'Linked estimate':'Standalone takeoff'}${badges.map(b=>`<span class="to-badge">${b}</span>`).join('')}</span>
    <strong>${toEscape(card.name)}</strong><span class="to-card-footer"><span>${summary}</span><span aria-hidden="true">→</span></span></a>
    ${card.can_edit?`<button type="button" class="to-card-delete" data-to="delete-takeoff" data-key="${card.key}" aria-label="Delete takeoff ${toEscape(card.name)}">Delete</button>`:''}</article>`;
}
function directoryStats(cards) {
  const files=cards.flatMap(card=>card.files);
  const total=files.reduce((n,f)=>n+f.item_count,0), added=files.reduce((n,f)=>n+(f.in_estimate||0),0);
  const progress=total?toFormat(added)+' of '+toFormat(total):'No source items yet';
  return `<div class="to-portfolio"><dl>${[[cards.length,'Takeoffs'],[files.length,'Workbooks'],[total,'Source items']].map(([n,label])=>
    `<div><dt>${label}</dt><dd>${toFormat(n)}</dd></div>`).join('')}</dl>
    <div class="to-progress"><div><span>Items in estimates</span><strong>${progress}</strong></div>
    <progress value="${added}" max="${total||1}" aria-label="Source items in estimates" aria-valuetext="${progress}"></progress></div></div>`;
}
function renderTakeoffCards() {
  const target=$('#takeoff-cards'), {cards,error,loading}=takeoffUI;
  const stats=$('#takeoff-directory-stats');
  stats.hidden=true;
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
  if(visible.length){stats.innerHTML=directoryStats(visible);stats.hidden=false;}
  target.innerHTML=visible.length?visible.map(directoryCard).join(''):
    `<p class="to-empty" role="status">${cards.length?'No takeoffs match your search or filter.':'No takeoffs yet. Choose New takeoff to start.'}</p>`;
}

function statusChart(rows,interactive=false) {
  if(!rows.length)return '';
  const counts={generated:0,ready:0,review:0,quantity:0,changed:0};
  for(const row of rows)counts[row.status]++;
  const statuses=Object.entries(counts).filter(([s,n])=>n || interactive&&s===takeoffUI.filter);
  const legend=statuses.map(([s,n])=>{
    const label=`<i class="to-color-${s}" aria-hidden="true"></i>${takeoffStatuses[s]} <b>${toFormat(n)}</b>`;
    return interactive?`<button type="button" data-to="status-filter" data-status="${s}" aria-pressed="${takeoffUI.filter===s}">${label}</button>`:`<span>${label}</span>`;
  }).join('');
  return `<div class="to-chart" role="group" aria-label="Item status"><div class="to-chart-head"><strong>Item status</strong><small>${toCount(rows.length,'item')}</small></div>
    <div class="to-stack" aria-hidden="true">${statuses.filter(([,n])=>n).map(([s,n])=>`<span class="to-color-${s}" style="flex-grow:${n}"></span>`).join('')}</div>
    <div class="to-chart-legend">${interactive?`<button type="button" data-to="status-filter" data-status="all" aria-pressed="${takeoffUI.filter==='all'}">All items</button>`:''}${legend}</div></div>`;
}
function filteredTakeoffRows() {
  const {data,file,filter}=takeoffUI;
  if(!data || file===null)return [];
  const rows=file===0?toRows():data.files.find(f=>f.id===file)?.rows||[];
  return filter==='all'?rows:rows.filter(r=>r.status===filter);
}
function takeoffRowHtml(r,edit,selectable) {
  const reason=r.reason||r.mapping_note||r.plan.warning||'';
  const ref=toEscape(r.ref||(r.description_override===null && r.description)||('Row '+r.row));
  const detail=r.description_override??(r.ref?r.workbook_detail:[r.route,r.section].filter(Boolean).join(' · '));
  const source=(takeoffUI.file===0?r.filename+' · ':'')+r.sheet+' · row '+r.row;
  const info=[r.note,r.supplier,...Object.entries(r.locations).map(([k,v])=>k+': '+v)].filter(Boolean).join(' · ');
  const quantity=r.quantity==null?(r.raw_quantity && r.raw_quantity!=='0'?r.raw_quantity:'Not measured'):toFormat(r.quantity);
  const unit=/^(?:metre|meter)s?$/i.test(r.unit)?'m':r.unit;
  const item=r.item?.name||r.target||'No catalog match';
  let actions='';
  if(r.line_id)actions=`<a href="${pageAddress('estimate',takeoffUI.data.project_id)}" data-to="find-line" data-id="${r.line_id}" class="text-button">View estimate item</a>`;
  else if(edit){
    actions=`<button class="text-button" type="button" data-to="row-map" data-id="${r.id}">${r.choices.length?'Choose mapping':r.rule_id?'Edit mapping':'Choose mapping'}</button>`;
  }
  const check=r.status==='ready'?`<input type="checkbox" data-to-select="${r.id}" aria-label="Select ${ref}" ${takeoffUI.selected.has(r.id)?'checked':''}>`:'';
  return `<tr>${selectable?`<td class="to-select-cell">${check}</td>`:''}
    <td class="to-item-cell"><div class="to-item-heading"><strong>${ref}</strong>${edit?`<button class="text-button to-cell-edit" type="button" data-to="description" data-id="${r.id}" aria-label="Edit description for ${ref}">Edit description</button>`:''}</div>${detail?`<small class="to-row-detail">${toEscape(detail)}</small>`:''}<small title="${toEscape(info)}">${toEscape(source)}</small></td>
    <td data-label="Quantity" class="to-qty">${toEscape(quantity)}${r.quantity==null?`<small>${toEscape(unit)}</small>`:' '+toEscape(unit)}${r.length?`<small>${toFormat(r.length)} m/run</small>`:''}${Object.keys(r.overrides).length?'<small>Reviewed</small>':''}${edit?`<button class="text-button to-cell-edit" type="button" data-to="measure" data-id="${r.id}" aria-label="Edit quantity and unit for ${ref}">Edit quantity and unit</button>`:''}</td>
    <td data-label="Catalog item">${toEscape(item)}${r.item?.id?`<small>${toCatalogId(r.item.id)}</small>`:''}${r.status==='ready'&&r.plan.quantity!==r.quantity?`<small>Estimate quantity ${toFormat(r.plan.quantity)} ${toEscape(r.item.base_uom||'EA')}</small>`:''}</td>
    <td data-label="Status"><span class="to-status to-${r.status}">${takeoffStatuses[r.status]}</span>${reason?`<small>${toEscape(reason)}</small>`:''}${actions?`<div class="to-row-actions">${actions}</div>`:''}</td></tr>`;
}
function workbookActions(file) {
  if(!takeoffUI.data.can_edit)return '';
  return `<div class="to-workbook-actions"><button class="text-button" type="button" data-to="replace-workbook" data-id="${file.id}" aria-label="Replace ${toEscape(file.label)}">Replace workbook</button>
    <button class="to-delete-text" type="button" data-to="delete-workbook" data-id="${file.id}" aria-label="Delete ${toEscape(file.label)} workbook">Delete workbook</button></div>`;
}
function workbookCard(file) {
  const ready=file.rows.filter(r=>r.status==='ready').length;
  const added=file.rows.filter(r=>r.status==='generated').length;
  const review=file.rows.length-ready-added;
  const counts=[ready?toFormat(ready)+' ready':'',review?toFormat(review)+' to review':'',added?toFormat(added)+' added':''].filter(Boolean);
  return `<article class="to-workbook-wrap"><a class="takeoff-card to-workbook-card" href="${pageAddress('takeoff',takeoffUI.key,file.id)}">
    <strong>${toEscape(file.label)}</strong><span class="to-card-source">${toEscape(file.filename)}</span>
    <span class="to-card-footer"><span>${[toCount(file.rows.length,'item'),...counts].join(' · ')}</span><span aria-hidden="true">→</span></span></a>${workbookActions(file)}</article>`;
}
function takeoffOverview(data) {
  const files=data.files;
  const review=files.length?`<a class="button secondary small" href="${pageAddress('takeoff',takeoffUI.key,0)}">Review all items</a>`:'';
  let html=`<div class="panel"><div class="takeoff-heading"><h3>Workbooks${files.length?` <span class="to-count">${files.length}</span>`:''}</h3>
    <div class="to-actions"><button type="button" class="text-button" data-to="retry">Refresh</button>${review}</div></div>`;
  if(files.length)html+=statusChart(toRows())+`<div class="takeoff-cards">${files.map(workbookCard).join('')}</div>`;
  else html+=`<p class="to-empty"><strong>No workbooks yet</strong>${data.can_edit?'<span>Use Upload workbooks to add up to four Excel files at a time.</span>':''}</p>`;
  html+='</div>';
  const pending=data.allowances.filter(a=>a.triggered&&!a.added);
  if(pending.length){
    html+=`<div class="panel to-allowances"><h3>Pending allowances</h3>${pending.map(a=>`<p><strong>${toEscape(a.target)}</strong><small>${toEscape(a.reason||'Ready to add at zero quantity')}</small></p>`).join('')}${data.can_edit&&pending.some(a=>!a.reason)?toButton('allowances','Add ready allowances'):''}</div>`;
  }
  if(data.can_edit)html+='<div class="to-manage"><button type="button" class="button small to-delete-button" data-to="delete-takeoff">Delete takeoff</button></div>';
  return html;
}
function takeoffReview(data,workbook) {
  const rows=filteredTakeoffRows(), edit=data.can_edit;
  const ready=rows.filter(r=>r.status==='ready').length;
  const selectable=edit && ready>0;
  const needsReview=rows.some(r=>r.status==='review'||r.status==='quantity');
  const note=ready?'Select ready items to add them to your estimate.':needsReview?'Check quantities and choose catalog mappings to make items ready.':'';
  const repeats=(workbook?[workbook]:data.files).reduce((n,f)=>n+f.overlaps,0);
  return `<div class="panel to-review-panel"><div class="takeoff-heading"><div><h3>Review items</h3>${edit&&note?`<p class="helper-text">${note}</p>`:''}</div><div class="to-actions">${workbook?workbookActions(workbook):''}${toButton('retry','Refresh')}</div></div>
    ${statusChart(workbook?workbook.rows:toRows(),true)}
    ${selectable?`<div class="to-selection"><div class="to-actions">${toButton('select-all','Select ready items')}${toButton('clear','Clear selection')}${toButton('generate','Generate estimate','',true)}</div></div>`:''}
    <div class="takeoff-table-wrap"><table class="takeoff-table"><thead><tr>${selectable?`<th class="to-select-cell"><input type="checkbox" data-to-select-visible="${ready}" aria-label="Select all ready items in this list"></th>`:''}<th scope="col" class="to-item-cell">Takeoff item</th><th scope="col" class="to-qty">Quantity</th><th scope="col">Catalog item</th><th scope="col">Status &amp; actions</th></tr></thead><tbody>${rows.map(r=>takeoffRowHtml(r,edit,selectable)).join('')||`<tr><td colspan="${selectable?5:4}" class="to-empty">No items match this status.</td></tr>`}</tbody></table></div>
    <div class="takeoff-toolbar to-footer"><small>${toCount(rows.length,'item')}${repeats?' · '+toCount(repeats,'repeated sheet row')+' counted once':''}</small></div></div>`;
}
function syncTakeoffSelection(updateBoxes=false) {
  const host=$('#takeoff-page-host'), gen=host.querySelector('[data-to="generate"]');
  if(!gen)return;
  const selected=takeoffUI.selected;
  gen.disabled=!selected.size;
  gen.textContent=selected.size?`Generate estimate (${selected.size})`:'Generate estimate';
  host.querySelector('[data-to="clear"]').hidden=!selected.size;
  if(updateBoxes){
    for(const box of host.querySelectorAll('[data-to-select]'))box.checked=selected.has(Number(box.dataset.toSelect));
  }
  const header=host.querySelector('[data-to-select-visible]'), ready=Number(header.dataset.toSelectVisible);
  header.checked=selected.size===ready;
  header.indeterminate=selected.size>0 && selected.size<ready;
}
function renderTakeoff() {
  if(state.view!=='takeoff')return;
  const {key,file,data,busy,loading,error,notice}=takeoffUI;
  if(key===null){renderTakeoffCards();return;}
  const host=$('#takeoff-page-host');
  host.inert=busy;
  host.setAttribute('aria-busy',String(busy||loading));
  const wb=data?.files.find(f=>f.id===file);
  const inWorkbook=file!==null && data;
  const back=`<a class="button secondary small to-back" href="${inWorkbook?pageAddress('takeoff',key):'#/takeoff'}" aria-label="${inWorkbook?'Back to '+toEscape(data.name)+' workbooks':'Back to saved takeoffs'}"><span aria-hidden="true">←</span> ${inWorkbook?'Workbooks':'Takeoffs'}</a>`;
  if(error){host.innerHTML=back+`<div class="panel"><p role="alert">${toEscape(error)} ${toButton('retry','Try again')}</p></div>`;return;}
  if(!data){host.innerHTML=back+'<p role="status" class="helper-text">Opening takeoff…</p>';return;}
  const title=file===null?data.name:wb?.label||'All items';
  const context=file===null?(data.project_id?'Linked estimate':'Standalone takeoff'):[data.name,wb?.filename||toCount(data.files.length,'workbook')].join(' · ');
  const link=data.project_id?`<a class="button secondary small" href="${pageAddress('estimate',data.project_id)}">Open estimate</a>`:toButton('attach','Link to estimate');
  host.innerHTML=`<div class="takeoff-heading to-detail-heading"><div class="to-title-group">${back}<div><h2 tabindex="-1">${toEscape(title)}</h2><p>${toEscape(context)}${data.can_edit?'':' · View only'}</p></div></div>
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
function matchChoices(row) {
  const options=row.choices.map(choice=>{
    const {id,item,quantity,issue}=choice, r=toRule(id);
    const code=item?.id||r.catalog;
    const label=[code?toCatalogId(code):'',item?.name||r.target].filter(Boolean).join(' · ');
    const details=[r.keywords.join(' / '),takeoffScopes[r.scope],takeoffModes[r.mode],r.note].filter(Boolean);
    const outcome=issue||(quantity==null?'':'Estimate quantity '+toFormat(quantity)+' '+(item?.base_uom||'EA'));
    return `<label class="to-match-option"><input type="radio" name="rule" value="${id}" ${id===row.selected_rule?'checked':''} required>
      <span><strong>${toEscape(label)}</strong><small>${toEscape(details.join(' · '))}</small><small>${toEscape(outcome)} · Mapping #${id}</small></span></label>`;
  }).join('');
  toDialog('choice','Choose mapping',`<form data-to-form="choice"><fieldset class="to-match-list"><legend>${toEscape(row.ref||row.description)}</legend>
    ${row.ref?`<p class="helper-text">${toEscape(row.description)}</p>`:''}
    ${options}<label class="to-match-option"><input type="radio" name="rule" value="auto" ${row.selected_rule===null&&row.rule_id?'checked':''} required>
    <span><strong>Automatic matching</strong><small>Use the most specific rule. Equal matches need a choice.</small></span></label></fieldset>
    <div class="to-map-footer">${toButton('specific-rule','Create a mapping',`data-id="${row.id}"`)}
    <div class="to-actions">${toButton('close','Cancel')}<button class="button primary small">Apply to this item</button></div></div></form>`,{row});
}
function groupedMappings(rules,query='') {
  const text=query.trim().toLocaleLowerCase(), groups=new Map();
  for(const rule of rules){
    const item=rule.resolved_item;
    // A missing or ambiguous target has no verified catalog ID.
    const key=item?'catalog-'+item.id:'rule-'+rule.id;
    const code=item?.id||rule.catalog;
    const title=item?.name||rule.target||'Choose a catalog item';
    const matches=value=>String(value||'').toLocaleLowerCase().includes(text);
    const details=[title,item?.description,code&&toCatalogId(code),rule.target,rule.hold,
      rule.resolve_issue,takeoffScopes[rule.scope],takeoffModes[rule.mode]];
    const names=rule.mode==='allowance'?[takeoffTriggers[rule.trigger]+' allowance']:rule.keywords;
    const visible=names.map((name,index)=>({name,index})).filter(entry=>details.some(matches)||matches(entry.name));
    if(!visible.length)continue;
    if(!groups.has(key))groups.set(key,{item,code,title,issue:rule.resolve_issue,rules:[]});
    groups.get(key).rules.push({rule,names:visible});
  }
  return [...groups.values()];
}
function ruleList(query='') {
  const edit=takeoffUI.data.can_edit;
  const groups=groupedMappings(takeoffUI.data.rules,query);
  return groups.map(group=>{
    const code=group.code?toCatalogId(group.code):'Unresolved catalog item';
    const mappings=group.rules.map(({rule,names})=>{
      const details=[takeoffScopes[rule.scope],takeoffModes[rule.mode],!rule.enabled?'Paused':'',rule.hold?'On hold':''].filter(Boolean);
      const rows=names.map(({name,index})=>{
        const attrs=`data-id="${rule.id}" data-index="${index}"`;
        const actions=edit&&rule.mode!=='allowance'?`<span class="to-name-actions">
          <button type="button" class="text-button" data-to="rename-keyword" ${attrs} aria-label="Edit name ${toEscape(name)}">Edit</button>
          <button type="button" class="to-delete-text" data-to="remove-keyword" ${attrs} aria-label="Delete name ${toEscape(name)}">Delete</button></span>`:'';
        return `<li><strong>${toEscape(name)}</strong>${actions}</li>`;
      }).join('');
      return `<div class="to-rule-set"><ul>${rows}</ul><div class="to-rule-details"><small>${toEscape(details.join(' · '))}</small>
        <button type="button" class="text-button" data-to="edit-rule" data-id="${rule.id}">${edit?'Rule settings':'View rule'}</button></div></div>`;
    }).join('');
    return `<section class="to-rule-group"><div class="to-rule-catalog"><small>${toEscape(code)}</small>
      <strong>${toEscape(group.title)}</strong>${group.item?.description&&group.item.description!==group.title?`<span>${toEscape(group.item.description)}</span>`:''}
      ${group.issue?`<small>${toEscape(group.issue)}</small>`:''}
      ${edit&&group.item?toButton('add-keyword','Add name',`data-id="${group.item.id}"`):''}</div>
      <div class="to-rule-names">${mappings}</div></section>`;
  }).join('')||'<p class="to-empty">No matching mappings.</p>';
}
function showRules(query=''){
  toDialog('rules','Keyword mappings',`<div class="takeoff-toolbar"><input type="search" data-to-rule-filter aria-label="Search mappings" placeholder="Search by CAT number, description or workbook name" value="${toEscape(query)}">${takeoffUI.data.can_edit?toButton('new-rule','New mapping','',true):''}</div>
    <div class="to-rule-columns" aria-hidden="true"><span>Catalog item</span><span>Workbook mapping names</span></div><div class="to-rule-list">${ruleList(query)}</div>`);
}
function manageKeyword(action,rule,index,catalogId){
  if(!takeoffUI.data.can_edit)return;
  const add=action==='add-keyword', remove=action==='remove-keyword';
  const query=$('[data-to-rule-filter]')?.value||'';
  const same=add?takeoffUI.data.rules.filter(r=>r.resolved_item?.id===catalogId):[];
  const item=add?same[0]?.resolved_item:rule?.resolved_item;
  const options=same.filter(r=>r.mode!=='allowance'&&r.keywords.length<30);
  if(add&&!item)return;
  if(!add&&(rule?.mode==='allowance'||typeof rule?.keywords[index]!=='string'))return;
  const title=add?'Add workbook name':remove?'Delete workbook name':'Edit workbook name';
  const name=add?'':rule.keywords[index];
  const selector=options.length>1?`<label>Use mapping settings from<select name="source">${options.map(r=>`<option value="${r.id}">${toEscape(r.keywords[0])} · ${toEscape(takeoffScopes[r.scope])} · ${toEscape(takeoffModes[r.mode])} (#${r.id})</option>`).join('')}</select></label>`:'';
  toDialog('keyword',title,`<form data-to-form="keyword"><div class="to-map-block">
    <p>${toEscape(pickedCatalog(item?toCatalogId(item.id):'',item?.name||rule?.target))}</p>
    ${remove?`<p>Delete <strong>${toEscape(name)}</strong> from shared keyword mappings?</p>`:`<label>Workbook mapping name<input name="keyword" required maxlength="250" value="${toEscape(name)}" autofocus></label>${selector}`}
    <div class="to-dialog-actions">${toButton('rules','Cancel')}<button class="button small ${remove?'to-confirm-delete':'primary'}">${remove?'Delete name':'Save name'}</button></div>
    </div></form>`,{rule,index,options,item,add,remove,query,space:takeoffUI.data.space});
}
function keywordChange(dialog,fields){
  const {space,add,remove,index,item}=dialog;
  const rule=add?(dialog.options.find(r=>r.id===Number(fields.get('source')))||dialog.options[0]):dialog.rule;
  const name=String(fields.get('keyword')||'').trim();
  if(!remove&&!/[\p{L}\p{N}]/u.test(name.normalize('NFKC').replaceAll('×','x')))
    throw new Error('Enter a workbook mapping name with a letter or number.');
  if(!rule)return {method:'POST',body:{space,catalog:item.id,target:item.name,scope:'any',mode:'item',keywords:[name]}};
  const keywords=rule.keywords.slice();
  if(!remove&&keywords.some((k,i)=>(add||i!==index)&&k.toLocaleLowerCase()===name.toLocaleLowerCase()))
    throw new Error('This mapping already includes that workbook name.');
  if(add)keywords.push(name);else if(remove)keywords.splice(index,1);else keywords[index]=name;
  const version={space,expected_revision:rule.revision};
  if(!keywords.length)return {suffix:'/'+rule.id,method:'DELETE',body:version};
  const {resolved_item,resolve_issue,...settings}=rule;
  return {method:'POST',body:{...settings,...version,keywords}};
}
function pickedCatalog(catalog,target){
  return [catalog, target].filter(Boolean).join(' · ')||'Choose an item from the search results.';
}
function editRule(r, row) {
  const edit=takeoffUI.data.can_edit;
  const rule=r||{keywords:row?[row.ref||row.description]:[],scope:row?.scope||'any',mode:'item',enabled:true};
  const catalog=rule.catalog?toCatalogId(rule.catalog):'';
  const values=`<div class="to-map-block">
    <label data-to-keywords>Words to match<textarea name="keywords" rows="2" placeholder="e.g. Suspended CAN">${toEscape(rule.keywords.join('\n'))}</textarea>
    <small>Enter one alternative per line. TEC Flow checks the reference, description and supplier.</small></label>
    <label data-to-trigger>Lighting work that triggers the allowance<select name="trigger">${toOptions(takeoffTriggers,rule.trigger||'general')}</select></label>
    <label data-to-scope>Apply this rule to<select name="scope">${toOptions(takeoffScopes,rule.scope)}</select></label></div>
    <div class="to-map-block"><label>Catalog item<input type="search" data-to-catalog-search placeholder="Search by item name or CAT number" autocomplete="off"></label>
    <div class="to-catalog-options" data-to-catalog-results></div><p class="to-picked" data-to-picked>${toEscape(pickedCatalog(catalog,rule.target))}</p></div>
    <div class="to-map-block"><label>Quantity in the estimate<select name="mode">${toOptions(takeoffModes,rule.mode)}</select><small data-to-method-help></small></label></div>
    <details class="to-advanced"><summary>Advanced settings</summary><div class="to-form">
      <label>Catalog ID<input name="catalog" placeholder="CAT-000620" value="${catalog}"></label>
      <label>Exact catalog name<input name="target" maxlength="500" value="${toEscape(rule.target)}"></label>
      <label>Extra check<select name="check">${toOptions(takeoffChecks,rule.check||'')}</select></label>
      <label>Takeoff review note<input name="note" maxlength="800" value="${toEscape(rule.note)}"></label>
      <label class="to-wide">Reason to pause matching for review<input name="hold" maxlength="500" value="${toEscape(rule.hold)}" placeholder="Clear this field when the issue is resolved"></label>
      <label class="to-check"><input name="enabled" type="checkbox" ${rule.enabled?'checked':''}> Rule enabled</label>
      <label class="to-check"><input name="allow_unit" type="checkbox" ${rule.allow_unit?'checked':''}> Use the same quantity for different units</label>
    </div></details>`;
  toDialog('rule',r?'Edit mapping':'New mapping',`<form data-to-form="rule"><fieldset class="to-map-form" ${edit?'':'disabled'}>${values}</fieldset>
    <p class="helper-text">Saving updates pending items across takeoffs. Preview matches in this takeoff first.</p>
    <div data-to-rule-preview role="status" aria-live="polite"></div>
    <div class="to-map-footer">${toButton('rules','All mappings')}${edit&&r?`<button type="button" class="to-delete-text" data-to="delete-rule" data-id="${r.id}">Delete mapping</button>`:''}${edit&&r&&row?toButton('specific-rule','New rule for this item',`data-id="${row.id}"`):''}
      ${edit?`<div class="to-actions">${toButton('preview-rule','Preview matches')}<button type="submit" class="button primary small">Save mapping</button></div>`:''}</div></form>`,{rule:r});
  ruleModeFields();
}
function ruleModeFields() {
  const form=$('[data-to-form="rule"]'); if(!form)return;
  const mode=form.elements.mode.value;
  form.querySelector('[data-to-keywords]').hidden=mode==='allowance';
  form.querySelector('[data-to-scope]').hidden=mode==='allowance';
  form.querySelector('[data-to-trigger]').hidden=mode!=='allowance';
  form.querySelector('[data-to-method-help]').textContent=takeoffMethodHelp[mode];
}
function rulePayload(form) {
  const f=new FormData(form), rule=takeoffUI.dialog.rule;
  const id=String(f.get('catalog')||'').trim();
  if(form.querySelector('[data-to-catalog-search]').value.trim())throw new Error('Select a catalog search result, or clear the search to keep your current choice.');
  if(id && !/^(?:CAT[- ]?)?\d+$/i.test(id))throw new Error('Enter a catalog ID such as CAT-000620.');
  return {space:takeoffUI.data.space,id:rule?.id,expected_revision:rule?.revision,keywords:String(f.get('keywords')||'').split('\n').filter(x=>x.trim()),
    scope:f.get('scope'),mode:f.get('mode'),trigger:f.get('trigger'),catalog:id?Number(id.replace(/^CAT[- ]?/i,'')):null,target:f.get('target'),
    hold:f.get('hold'),note:f.get('note'),check:f.get('check'),enabled:f.has('enabled'),allow_unit:f.has('allow_unit')};
}
function resetRulePreview(form) {
  const preview=form.querySelector('[data-to-rule-preview]');
  preview.replaceChildren();
  preview.dataset.request=String(Number(preview.dataset.request||0)+1);
}
async function previewMapping(form) {
  const box=form.querySelector('[data-to-rule-preview]');
  resetRulePreview(form);
  const request=box.dataset.request;
  try {
    const payload=rulePayload(form);
    box.textContent='Checking pending items…';
    const result=await api(toPath(takeoffUI.key)+'/rule-preview',{method:'POST',body:payload});
    if(!box.isConnected || box.dataset.request!==request)return;
    let summary=`${toCount(result.matches,'pending item')} matched · ${result.ready} ready to add`;
    if(!payload.enabled)summary='This rule is paused. Enable it to match pending items.';
    else if(payload.mode==='allowance')summary=`Add a zero-quantity allowance when ${takeoffTriggers[payload.trigger].toLowerCase()} is generated.`;
    else if(!result.matches)summary='No pending items in this takeoff would use this rule.';
    const examples=result.examples.map(e=>`<li><strong>${toEscape(e.name)}</strong><span>${e.status==='ready'?toFormat(e.quantity)+' '+toEscape(e.unit):toEscape(e.reason||takeoffStatuses[e.status])}</span></li>`).join('');
    box.innerHTML=`<div class="to-preview"><strong>${toEscape(summary)}</strong>${result.target_issue?`<p>${toEscape(result.target_issue)}</p>`:''}
      ${result.other?`<p>${toCount(result.other,'matching item')} with a competing or more specific rule.</p>`:''}${examples?`<ul>${examples}</ul>`:''}</div>`;
  }catch(error){if(box.isConnected && box.dataset.request===request)box.textContent=error.message;}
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
    box.innerHTML=results.map(i=>`<button type="button" class="to-catalog-choice" data-to="pick-catalog" data-id="${i.id}" data-name="${toEscape(i.name)}"><strong>${toCatalogId(i.id)}</strong> ${toEscape(i.name)} ${catalogMappingTick(i)} <small>${toEscape(i.base_uom||'EA')}</small></button>`).join('')||'No catalog items found.';
  }catch(e){if(request===takeoffUI.catalogSearch)box.textContent=e.message;}
}

function showDescription(row) {
  toDialog('description','Edit takeoff description',`<form data-to-form="description" class="to-form">
    <p class="to-wide helper-text">${toEscape(row.ref||row.description)} · ${toEscape(row.sheet)} · row ${row.row}</p>
    <label class="to-wide">Takeoff description<textarea name="description" rows="4" maxlength="8000" aria-describedby="to-description-help"></textarea></label>
    <p id="to-description-help" class="to-wide helper-text">Shown on this row. Keyword matching uses the original workbook text.</p>
    <div class="to-wide to-map-footer"><div class="to-actions">${toButton('clear-description','Clear')}${toButton('workbook-description','Use workbook text')}</div>
    <div class="to-actions">${toButton('close','Cancel')}<button type="submit" class="button primary small">Save description</button></div></div></form>`,{row,space:takeoffUI.data.space});
  const field=$('[data-to-form="description"] textarea');
  field.value=row.description_override??row.workbook_detail;
  field.focus();
}
function showMeasure(row) {
  const locations=Object.entries(row.locations).map(([k,v])=>k+' '+v).join(' · ');
  const labels={quantity:'Total quantity',length:'Length per run (m)',runs:'Number of runs'};
  const source=row.workbook_measurement;
  toDialog('measure','Edit quantity and unit',`<p><strong>${toEscape(row.ref||row.description)}</strong> · ${toEscape(row.filename)} / ${toEscape(row.sheet)} / row ${row.row}</p><p>${toEscape(row.note||row.reason)}</p>
    <p class="helper-text">Workbook total ${toEscape(row.raw_quantity||'blank')} ${toEscape(source.unit)}${locations?' · '+toEscape(locations):''}. Leave a field blank to use its workbook value.</p>
    ${row.line_id?'<p class="helper-text">Saving updates this row’s contribution to the linked estimate when the catalog unit and quantity method allow it.</p>':''}
    <form data-to-form="measure"><div class="to-form"><label>Unit<input name="unit" maxlength="30" value="${toEscape(row.overrides.unit)}" placeholder="${toEscape(source.unit)}"></label>${Object.entries(labels).map(([k,l])=>`<label>${l}<input type="number" name="${k}" min="${k==='runs'?'1':'0'}" step="${k==='runs'?'1':'any'}" value="${row.overrides[k]??''}" placeholder="${source[k]??''}"></label>`).join('')}</div><div class="to-dialog-actions">${toButton('close','Cancel')}<button class="button primary small">Save measurement</button></div></form>`,
    {row,space:takeoffUI.data.space});
}
function showAttach(generate=false) {
  const options={'':'Choose an estimate',new:'Create a new estimate'};
  for(const p of state.projects.filter(p=>p.can_edit))options['p'+p.id]=p.name;
  toDialog('attach',generate?'Generate estimate from takeoff':'Link takeoff to estimate',`<form data-to-form="attach" class="to-form">
    <label class="to-wide">Estimate<select required name="project">${toOptions(options,'')}</select></label>
    <label class="to-wide" data-to-new-name hidden>New estimate name<input name="name" maxlength="180" value="${toEscape(takeoffUI.data.name)}"></label>
    <div class="to-wide to-dialog-actions"><button type="submit" class="button primary">${generate?'Link & generate '+takeoffUI.selected.size+' rows':'Link takeoff'}</button></div></form>`, {generate});
}
function showNewTakeoff() {
  const saved=new Set((takeoffUI.cards||[]).map(c=>c.key));
  const estimates=state.projects.filter(p=>p.can_edit && !saved.has(p.id));
  const current=estimates.find(p=>p.id===state.projectId);
  const options=estimates.map(p=>`<option value="${p.id}" ${p===current?'selected':''}>${toEscape(p.name)}</option>`).join('');
  toDialog('create','New takeoff',`<form class="to-form" data-to-form="create">
    <label class="to-wide">Link to an estimate<select name="project"><option value="">Standalone takeoff</option>${options?'<optgroup label="Estimates without a takeoff">'+options+'</optgroup>':''}</select></label>
    <label class="to-wide" data-to-draft-name ${current?'hidden':''}>Takeoff name<input name="name" maxlength="180" ${current?'':'required'}></label>
    <p class="helper-text to-wide">Choose an estimate to use its name, or start a standalone takeoff and link it later.</p>
    <div class="to-wide to-dialog-actions">${toButton('close','Cancel')}<button type="submit" class="button primary small">Create takeoff</button></div></form>`);
}
function manageWorkbook(file,replace) {
  if(!file || !takeoffUI.data.can_edit)return;
  const title=replace?'Replace workbook':'Delete workbook';
  const detail=replace?'Choose the revised Excel file. Matching items keep their mappings and their new quantities update the linked estimate.':
    'The takeoff will lose these source rows. Items already added to the estimate and your shared mappings are kept.';
  toDialog('workbook',title,`<form data-to-form="${replace?'replace-workbook':'delete-workbook'}"><p><strong>${toEscape(file.filename)}</strong></p>
    <p class="helper-text">${detail}</p>${replace?'<label class="to-file-label">Revised workbook<input type="file" name="revision" required accept=".xlsx"></label>':''}
    <div class="to-dialog-actions">${toButton('close','Cancel',replace?'':'autofocus')}<button class="button small ${replace?'primary':'to-confirm-delete'}">${title}</button></div></form>`,
    {file,space:takeoffUI.data.space,version:takeoffUI.data.file_version});
}
function confirmDeleteRule(rule) {
  if(!rule || !takeoffUI.data.can_edit)return;
  const name=rule.keywords.join(' / ')||takeoffTriggers[rule.trigger]+' allowance';
  toDialog('delete-rule','Delete shared mapping',`<form data-to-form="delete-rule"><p><strong>${toEscape(name)}</strong> → ${toEscape(pickedCatalog(rule.catalog?toCatalogId(rule.catalog):'',rule.target))}</p>
    <p class="helper-text">Pending items across takeoffs will use the remaining rules. Items already in estimates keep their catalog mapping.</p>
    <div class="to-dialog-actions">${toButton('rules','Cancel','autofocus')}<button class="button small to-confirm-delete">Delete mapping</button></div></form>`,{rule,space:takeoffUI.data.space});
}
function uploadMessage(result) {
  const parts=[];
  if(result.updated_lines)parts.push(toCount(result.updated_lines,'estimate item')+' updated');
  if(result.review)parts.push(toCount(result.review,'source item')+' to review');
  return parts.length?' · '+parts.join(' · '):'';
}
function showDeleteTakeoff(card) {
  if(!card?.can_edit)return;
  const count=card.files.length;
  toDialog('delete','Delete takeoff',`<form data-to-form="delete"><p>Delete <strong>${toEscape(card.name)}</strong>${count?' and '+toCount(count,'imported workbook'):''}?</p>
    ${typeof card.key==='number'?'<p class="helper-text">The linked estimate keeps its generated items.</p>':''}
    <div class="to-dialog-actions">${toButton('close','Cancel','autofocus')}<button type="submit" class="button small to-confirm-delete">Delete takeoff</button></div></form>`,{card});
  $('#takeoff-dialog [autofocus]')?.focus();
}
function selectionPayload(){
  return [...takeoffUI.selected].map(([id,token])=>({id,token}));
}
function generationMessage(r) {
  const count=(n,s)=>n+' '+s+(n===1?'':'s');
  return `${count(r.generated,'source row')} applied · ${count(r.lines_added,'estimate item')} added · ${count(r.allowances_added,'allowance')} added.${r.warnings.length?' Pending allowance mappings: '+r.warnings.join(' / '):''}`;
}
async function takeoffGenerate(key,selection,space=takeoffUI.data.space){
  if(Number(key)===state.projectId && hasUncommittedProjectSettings()){
    throw new Error('Finish saving estimate settings before generating items.');
  }
  return api(toPath(key)+'/generate',{method:'POST',body:{selected:selection,space}});
}
async function updateActiveEstimate(pid) {
  if(pid===state.projectId && !hasUncommittedProjectSettings())await loadProject(pid,{force:true});
  await loadDashboard(false);
}
async function toAction(el) {
  const action=el.dataset.to,{key,user,data}=takeoffUI;
  const host=el.closest('#takeoff-page-host');
  if(action==='close'){$('#takeoff-dialog').close();return;}
  if(action==='new-draft'){showNewTakeoff();return;}
  if(action==='delete-takeoff'){
    const card=key===null?takeoffUI.cards?.find(c=>String(c.key)===el.dataset.key):{...data,key};
    showDeleteTakeoff(card);return;
  }
  if(action==='retry'){await refreshTakeoff();return;}
  if(!data || takeoffUI.busy)return;
  if(action==='upload'){host.querySelector('[data-to-files]').click();return;}
  if(action==='replace-workbook'||action==='delete-workbook'){
    manageWorkbook(data.files.find(f=>f.id===Number(el.dataset.id)),action==='replace-workbook');return;
  }
  if(['add-keyword','rename-keyword','remove-keyword'].includes(action)){
    manageKeyword(action,toRule(el.dataset.id),Number(el.dataset.index),Number(el.dataset.id));return;
  }
  if(action==='delete-rule'){confirmDeleteRule(toRule(el.dataset.id));return;}
  if(action==='rules'){showRules();return;}
  if(action==='preview-rule'){await previewMapping(el.form);return;}
  if(action==='edit-rule'||action==='new-rule'){editRule(toRule(el.dataset.id));return;}
  if(action==='pick-catalog'){
    const form=el.closest('form');form.elements.catalog.value=toCatalogId(Number(el.dataset.id));form.elements.target.value=el.dataset.name;
    takeoffUI.catalogSearch++;
    form.querySelector('[data-to-catalog-search]').value='';
    form.querySelector('[data-to-catalog-results]').replaceChildren();
    form.querySelector('[data-to-picked]').textContent=pickedCatalog(form.elements.catalog.value,el.dataset.name);
    resetRulePreview(form);return;
  }
  if(action==='row-map'){
    const row=toRow(el.dataset.id);
    if(row.choices.length)matchChoices(row);else editRule(toRule(row.rule_id),row);
    return;
  }
  if(action==='specific-rule'){editRule(null,toRow(el.dataset.id));return;}
  if(action==='description'){showDescription(toRow(el.dataset.id));return;}
  if(action==='clear-description'||action==='workbook-description'){
    const field=el.form.elements.description;
    field.value=action==='clear-description'?'':takeoffUI.dialog.row.workbook_detail;
    field.focus();
    return;
  }
  if(action==='measure'){showMeasure(toRow(el.dataset.id));return;}
  if(action==='attach'){showAttach();return;}
  if(action==='status-filter'){
    takeoffUI.filter=el.dataset.status;takeoffUI.selected.clear();
    renderTakeoff();
    $('#takeoff-page-host [data-to="status-filter"][aria-pressed="true"]')?.focus();
    return;
  }
  if(action==='select-all'||action==='clear'){
    takeoffUI.selected.clear();
    if(action==='select-all')for(const r of filteredTakeoffRows())if(r.status==='ready')takeoffUI.selected.set(r.id,r.token);
    syncTakeoffSelection(true);return;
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
      case 'create':{
        const project=Number(f.get('project'))||null;
        const d=project?await api(toPath(project),{method:'POST',body:{}}):
          await api('/api/takeoff/drafts',{method:'POST',body:{name:f.get('name')}});
        if(!takeoffCurrent(key,user))return;
        $('#takeoff-dialog').close();location.hash=pageAddress('takeoff',project||'draft-'+d.id);return;
      }
      case 'delete':{
        const card=dialog.card;
        await api(toPath(card.key),{method:'DELETE',body:{space:card.space,file_version:card.file_version}});
        if(!takeoffCurrent(key,user))return;
        $('#takeoff-dialog').close();toast('Takeoff deleted.');
        if(key===null)await refreshTakeoff();else location.replace(pageAddress('takeoff'));
        return;
      }
      case 'choice':{
        const rule=f.get('rule');
        await api(toPath(key)+'/mapping-choice',{method:'POST',body:{space:takeoffUI.data.space,id:dialog.row.id,expected:dialog.row.token,rule_id:rule==='auto'?null:Number(rule)}});
        if(!takeoffCurrent(key,user))return;
        takeoffUI.notice='Mapping updated for this item.';break;
      }
      case 'keyword':{
        const {suffix='',method,body}=keywordChange(dialog,f);
        await api(toPath(key)+'/rules'+suffix,{method,body});
        window.dispatchEvent(new Event('takeoff-mappings-changed'));
        if(!takeoffCurrent(key,user))return;
        await refreshTakeoff();
        if(takeoffCurrent(key,user)){showRules(dialog.query);toast(dialog.remove?'Mapping name deleted.':'Mapping name saved.');}
        return;
      }
      case 'delete-rule':{
        await api(toPath(key)+'/rules/'+dialog.rule.id,{method:'DELETE',body:{space:dialog.space,expected_revision:dialog.rule.revision}});
        window.dispatchEvent(new Event('takeoff-mappings-changed'));
        if(!takeoffCurrent(key,user))return;
        await refreshTakeoff();
        if(takeoffCurrent(key,user)&&takeoffUI.data){showRules();toast('Mapping deleted.');}
        return;
      }
      case 'delete-workbook':{
        await api(toPath(key)+'/workbooks/'+dialog.file.id,{method:'DELETE',body:{space:dialog.space,file_version:dialog.version}});
        if(!takeoffCurrent(key,user))return;
        if(takeoffUI.file===dialog.file.id){
          takeoffUI.file=null;takeoffUI.filter='all';takeoffUI.selected.clear();
          history.replaceState(null,'',pageAddress('takeoff',key));
        }
        takeoffUI.notice='Workbook deleted.';break;
      }
      case 'replace-workbook':{
        const body=new FormData();body.append('files',form.elements.revision.files[0]);
        const result=await api(toPath(key)+'/workbooks/'+dialog.file.id+'/replace',{method:'POST',body,
          headers:{'X-Takeoff-File-Version':dialog.version,'X-Takeoff-Space':String(dialog.space)}});
        if(!takeoffCurrent(key,user))return;
        takeoffUI.notice=(result.unchanged?'This workbook is already up to date.':'Workbook replaced')+uploadMessage(result);
        if(result.updated_lines)await updateActiveEstimate(takeoffUI.data.project_id);
        if(!takeoffCurrent(key,user))return;
        break;
      }
      case 'rule':{
        await api(toPath(key)+'/rules',{method:'POST',body:rulePayload(form)});
        window.dispatchEvent(new Event('takeoff-mappings-changed'));
        if(!takeoffCurrent(key,user))return;
        takeoffUI.notice='Mapping saved. Pending rows have been matched again.';break;
      }
      case 'description':{
        const value=f.get('description');
        await api(toPath(key)+'/description',{method:'POST',body:{space:dialog.space,id:dialog.row.id,
          expected:dialog.row.description_version,description:value===dialog.row.workbook_detail?null:value}});
        if(!takeoffCurrent(key,user))return;
        takeoffUI.notice='Takeoff description saved.';break;
      }
      case 'measure':{
        const result=await api(toPath(key)+'/measurement',{method:'POST',body:{space:dialog.space,id:dialog.row.id,expected:dialog.row.measurement_version,
          quantity:f.get('quantity'),length:f.get('length'),runs:f.get('runs'),unit:f.get('unit')}});
        if(!takeoffCurrent(key,user))return;
        takeoffUI.notice=result.review?'Measurement saved for review. '+result.review:
          result.updated_line?'Measurement saved and linked estimate quantity updated.':'Measurement saved.';
        if(result.updated_line)await updateActiveEstimate(takeoffUI.data.project_id);
        if(!takeoffCurrent(key,user))return;
        break;
      }
      case 'attach':{
        const target=f.get('project'),selection=selectionPayload();
        const result=await api(toPath(key)+'/attach',{method:'POST',body:{space:takeoffUI.data.space,...(target==='new'?{new_name:f.get('name')}:{project_id:Number(target.slice(1))})}});
        if(!takeoffCurrent(key,user))return;
        $('#takeoff-dialog').close();
        const pid=result.project_id;
        try {
          if(dialog.generate)toast(generationMessage(await takeoffGenerate(pid,selection,result.space)));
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
    if(takeoffCurrent(key,user) && (dialog.type==='description'||dialog.type==='measure')){
      $('#takeoff-page-host [data-to="'+dialog.type+'"][data-id="'+dialog.row.id+'"]')?.focus({preventScroll:true});
    }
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
  const form=input.closest('[data-to-form="rule"]');
  if(form){
    resetRulePreview(form);
    if(input.name==='catalog'||input.name==='target')form.querySelector('[data-to-picked]').textContent=pickedCatalog(form.elements.catalog.value,form.elements.target.value);
  }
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
      const r=await api(toPath(key)+'/import',{method:'POST',headers:{'X-Takeoff-File-Version':takeoffUI.data.file_version,'X-Takeoff-Space':String(takeoffUI.data.space)},body});
      if(takeoffCurrent(key,user)){
        takeoffUI.notice=toCount(r.imported,'workbook')+' imported · '+r.unchanged+' already uploaded'+uploadMessage(r);
        if(r.updated_lines)await updateActiveEstimate(takeoffUI.data.project_id);
      }
    }).catch(e=>toast(e.message,true));
  }else if(el.matches('[data-to-select],[data-to-select-visible]')){
    const rows=el.hasAttribute('data-to-select')?[toRow(el.dataset.toSelect)]:filteredTakeoffRows();
    for(const r of rows)if(r?.status==='ready'){if(el.checked)takeoffUI.selected.set(r.id,r.token);else takeoffUI.selected.delete(r.id);}
    syncTakeoffSelection(el.hasAttribute('data-to-select-visible'));
  }else if(el.matches('[data-to-form="rule"] select,[data-to-form="rule"] input[type="checkbox"]')){
    resetRulePreview(el.form);
    if(el.name==='mode')ruleModeFields();
  }
  else if(el.matches('[data-to-form="create"] [name="project"]')){
    const standalone=!el.value;
    el.form.querySelector('[data-to-draft-name]').hidden=!standalone;
    el.form.elements.name.required=standalone;
    if(standalone)el.form.elements.name.focus();
  }
  else if(el.matches('[data-to-form="attach"] [name="project"]')){
    const label=el.form.querySelector('[data-to-new-name]');label.hidden=el.value!=='new';el.form.elements.name.required=!label.hidden;
  }
});
