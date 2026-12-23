/* estimate_areas.js */
/* v3.7.12: Project Breakdown is the only allocation editor; catalogue and prices are never duplicated. */
(() => {
 const COMMON='Common to All Areas', UNALLOCATED='Unallocated';
 const fmt=(n)=>Number(n||0).toLocaleString('en-AU',{maximumFractionDigits:3});
 const money=(n,c='AUD')=>`${c} ${Number(n||0).toLocaleString('en-AU',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
 const qnum=v=>Number.isFinite(Number(v))?Math.max(0,Number(v)):0;
 const safe=v=>escapeHtml(String(v??''));
 document.addEventListener('click',async ev=>{
  if(!ev.target.closest('[data-breakdown]'))return;
  let project=state.projectData;
  if(!project||!project.lines)return;
  if(typeof hasUncommittedProjectSettings==='function'&&hasUncommittedProjectSettings()){
   if(typeof toast==='function')toast('Finish saving the project details before editing the breakdown.',true);
   return;
  }
  const pid=state.projectId;
  // Do not trust the last browser snapshot: another account may have activated it.
  // The server state persists until an authorised person explicitly selects Inactive.
  try{
   const status=await api(`/api/projects/${pid}/breakdown/status`);
   if(state.projectId!==pid)return;
   project.project.breakdown_enabled=Boolean(status.enabled);
  }catch(error){
   if(typeof toast==='function')toast(`Unable to load Breakdown status: ${error.message}`,true);
   return;
  }
  if(document.querySelector('.area-dialog.breakdown-matrix'))return;
  const lines=project.lines,currency=project.project.currency||'AUD';
  let active=Boolean(project.project.breakdown_enabled);
  let names=[...(project.area_names||[])];
  for(const line of lines)for(const a of JSON.parse(line.area_allocations||'[]')){
   if(![COMMON,UNALLOCATED,'Shared / Unallocated'].includes(a.area)&&!names.some(n=>n.toLowerCase()===a.area.toLowerCase()))names.push(a.area);
  }
  if(!names.length)names=['Area 1'];
  const entries=lines.map(line=>{
   const allocations=JSON.parse(line.area_allocations||'[]');
   const common=allocations.find(a=>a.area===COMMON);
   const legacyUnallocated=allocations.some(a=>a.area==='Shared / Unallocated');
   const areaAllocations=allocations.filter(a=>a.area!==COMMON);
   const positive=areaAllocations.filter(a=>Number(a.quantity)>0);
   return {line,quantity:Number(line.quantity),mode:common?'common':legacyUnallocated?'unallocated':!areaAllocations.length?'multiple':allocations.some(a=>a.shared)||positive.length>1?'multiple':'single',
    target:positive[0]?.area||names[0],values:Object.fromEntries(areaAllocations.map(a=>[a.area,Number(a.quantity)])),
    assignedQuantity:common?.quantity??positive[0]?.quantity??0,original:allocations,edited:false};
  });
  const d=document.createElement('dialog');d.className='area-dialog breakdown-matrix breakdown-v3712';d.setAttribute('aria-label','Project breakdown');document.body.append(d);
  let tab='allocate',query='',searchVisible=false,treeState='collapsed',busy=false,unallocatedOnly=false,nonzeroOnly=false,saveTimer=null,saveError='';
  const preferenceKey=`conest.breakdown.expanded.${state.user?.id||'guest'}.${pid}`;
  let openNodes=new Set();
  try{const saved=JSON.parse(localStorage.getItem(preferenceKey)||'[]');if(Array.isArray(saved))openNodes=new Set(saved.filter(x=>typeof x==='string').slice(0,1500));}catch(_){}
  const saveExpanded=()=>{try{localStorage.setItem(preferenceKey,JSON.stringify([...openNodes].slice(0,1500)));}catch(_){}};
  const nodeKey=(kind,...parts)=>[kind,...parts.map(p=>encodeURIComponent(String(p)))].join('|');
  const unallocatedEntry=e=>e.quantity>0&&(e.mode==='unallocated'||remainder(e)>0.000001);
  const unallocatedCount=()=>entries.filter(unallocatedEntry).length;
  const undoStack=[],redoStack=[];
  const snapshot=()=>JSON.stringify({names,entries:entries.map(e=>({quantity:e.quantity,mode:e.mode,target:e.target,assignedQuantity:e.assignedQuantity,values:{...e.values},edited:e.edited}))});
  let savedSnapshot=snapshot(),typedUnsaved=false;
  const dirtyBreakdown=()=>typedUnsaved||snapshot()!==savedSnapshot;
  const setSaveState=(label,error=false)=>{
   const item=d.querySelector('[data-breakdown-save-state]');if(item){item.textContent=label;item.dataset.status=error?'error':label==='Saved'?'saved':'pending';}
   const retry=d.querySelector('[data-breakdown-retry]');if(retry)retry.hidden=!error;
  };
  const requestClose=async()=>{
   if(d.contains(document.activeElement) && document.activeElement.matches('input,textarea,select'))document.activeElement.blur();
   if(saveTimer){clearTimeout(saveTimer);saveTimer=null;}
   if(busy){invalid('Saving in progress. Check the result before closing.');return;}
   if(active&&dirtyBreakdown()){
    const ok=await save();
    if(!ok&&!confirm('Breakdown changes could not be saved. Discard these unsaved changes and close?'))return;
   }
   d.close();
  };
  const beforeLeave=event=>{if(active&&(dirtyBreakdown()||busy)){event.preventDefault();event.returnValue='';}};
  window.addEventListener('beforeunload',beforeLeave);
  d.addEventListener('cancel',event=>{event.preventDefault();requestClose();});
  d.addEventListener('input',event=>{if(event.target.matches('[data-name],[data-total],[data-item]')){typedUnsaved=true;setSaveState('Unsaved changes');}});
  const pushHistory=(previous=snapshot())=>{saveError='';if(undoStack.at(-1)!==previous){undoStack.push(previous);if(undoStack.length>50)undoStack.shift();}redoStack.length=0;};
  const restoreSnapshot=data=>{const saved=JSON.parse(data);names=[...saved.names];saved.entries.forEach((row,i)=>{if(entries[i])Object.assign(entries[i],row)});render();};
  const historyAction=direction=>{saveError='';const from=direction==='undo'?undoStack:redoStack,to=direction==='undo'?redoStack:undoStack;if(!from.length)return;const current=snapshot();to.push(current);restoreSnapshot(from.pop());};
  const invalid=(msg)=>{const el=d.querySelector('.area-error');if(el)el.textContent=msg;};
  const allocFor=e=>{
   if(e.mode==='unallocated')return !e.edited&&e.original.some(a=>a.area==='Shared / Unallocated')?e.original:[];

   if(e.mode==='common')return e.assignedQuantity?[{area:COMMON,quantity:e.assignedQuantity,common:true}]:[];
   if(e.mode==='single')return e.assignedQuantity?[{area:e.target||names[0],quantity:e.assignedQuantity}]:[];
   const base=names.filter(n=>qnum(e.values[n])>0).map(n=>({area:n,quantity:qnum(e.values[n])}));
   if(!e.edited&&e.original.some(a=>a.shared))base.forEach(a=>{if(e.original.some(old=>old.area===a.area&&old.shared))a.shared=true});
   return base;
  };
  const remainder=e=>e.mode==='unallocated'?e.quantity:e.quantity-allocFor(e).reduce((s,a)=>s+a.quantity,0);
  const valueParts=(e,qty)=>{
   const weight=e.quantity>0?qty/e.quantity:(qty===0?1:0);
   const l=e.line;
   const alternatives = Object.fromEntries(Object.entries(l.alternative_totals || {}).map(([slot, prices]) =>
    [slot, Object.fromEntries(Object.entries(prices).map(([key, amount]) => [key, amount * weight]))]));
   return {alternative_totals:alternatives,supply:Number(l.supply_material||0)*weight,material:Number(l.total_material||0)*weight,hours:Number(l.total_hours||0)*weight,
    labor:Number(l.total_labor||0)*weight,quoted:Number(l.quoted_total||0)*weight,
    optional:l.included_in_total===false};
  };
  const rowsByArea=()=>{
   const map=new Map([...names,COMMON,UNALLOCATED].map(name=>[name,{name,categories:new Map(),material:0,hours:0,labor:0,quoted:0,optional:0,quantity:0,units:new Map(),count:0}]));
   entries.forEach(e=>{
    const splits=allocFor(e),placements=splits.slice();
    const remaining=e.quantity-splits.reduce((sum,part)=>sum+Number(part.quantity||0),0);
    if(Math.abs(remaining)>0.000001)placements.push({area:UNALLOCATED,quantity:remaining});
    if(!placements.length)placements.push({area:UNALLOCATED,quantity:e.quantity});
    placements.forEach(p=>{
     if(!p.quantity && e.quantity)return;
     const node=map.get(p.area)||map.get(UNALLOCATED);const cost=valueParts(e,p.quantity);
     const cat=e.line.category_key||e.line.category_snapshot||'Other';
     if(!node.categories.has(cat))node.categories.set(cat,{name:cat,items:[],quoted:0,optional:0,material:0,hours:0,labor:0});
     const group=node.categories.get(cat);const item={e,qty:p.quantity,...cost};group.items.push(item);
     for(const key of ['material','hours','labor']){if(!cost.optional){node[key]+=cost[key];group[key]+=cost[key]}}
     if (!cost.optional) {
      for (const section of [node, group]) {
       section.supply=(section.supply||0)+cost.supply;
       for (const [slot, prices] of Object.entries(cost.alternative_totals)) {
        section.deltas ||= {};
        const totals=section.deltas[slot] ||= {supply:0,material:0,quoted:0};
        for (const key of Object.keys(totals)) totals[key]+=prices[key]-cost[key];
       }
      }
     }
     const costKey=cost.optional?'optional':'quoted';node[costKey]+=cost.quoted;group[costKey]+=cost.quoted;
     node.quantity+=p.quantity;node.units.set(e.line.uom,(node.units.get(e.line.uom)||0)+p.quantity);node.count++;
    });
   });
   for (const node of map.values()) {
    for (const section of [node, ...node.categories.values()]) {
     section.alternative_totals=Object.fromEntries(Object.entries(section.deltas||{}).map(([slot, delta]) =>
      [slot,Object.fromEntries(Object.entries(delta).map(([key,value])=>[key,section[key]+value]))]));
    }
   }
   return [...map.values()].filter(node=>node.count || names.includes(node.name));
  };
  const renderTree=()=>{
   const allGroups=rowsByArea();
   const groups=allGroups.filter(area=>!unallocatedOnly||area.name===UNALLOCATED);
   const filter=query.trim().toLowerCase();
   const total=allGroups.reduce((sum,area)=>sum+area.quoted,0);
   const optional=allGroups.reduce((sum,area)=>sum+area.optional,0);
   let body='';
   const totals=node=>`<span class="breakdown-summary-metrics"><span><small>Total Material</small><b>${money(node.material,currency)}</b>${alternativeAmounts(node,'material',node.material,currency)}</span><span><small>Total Hours</small><b>${fmt(node.hours)} hrs</b></span><span><small>Total Labour</small><b>${money(node.labor,currency)}</b></span><span><small>Quoted Total</small><b>${money(node.quoted,currency)}</b>${alternativeAmounts(node,'quoted',node.quoted,currency)}</span></span>`;
   for(const area of groups){
    const categories=[...area.categories.values()].map(g=>({...g,items:g.items.filter(x=>!filter||[area.name,g.name,x.e.line.name_snapshot,x.e.line.reference_name,x.e.line.notes].some(v=>String(v||'').toLowerCase().includes(filter)))})).filter(g=>g.items.length);
    if(filter&&!categories.length&&!area.name.toLowerCase().includes(filter))continue;
    const areaKey=nodeKey('area',area.name);
    body+=`<details class="breakdown-area" data-tree-node="${safe(areaKey)}" ${filter||openNodes.has(areaKey)?'open':''}><summary><span class="breakdown-tree-title"><span class="breakdown-folder">▤</span>${safe(area.name)} <small>${area.count} items · ${[...area.units.entries()].map(([unit,qty])=>fmt(qty)+' '+safe(unit)).slice(0,3).join(' · ')}</small></span>${totals(area)}</summary>`;
    for(const category of categories){
     const categoryKey=nodeKey('category',area.name,category.name);
     body+=`<details class="breakdown-category" data-tree-node="${safe(categoryKey)}" ${filter||openNodes.has(categoryKey)?'open':''}><summary><span>${safe(category.name)} <small>${category.items.length} item${category.items.length===1?'':'s'}</small></span>${totals(category)}</summary>`;
     for(const item of category.items){
      const l=item.e.line;
      const itemKey=nodeKey('item',area.name,category.name,l.id);
      body+=`<details class="breakdown-tree-item" data-tree-node="${safe(itemKey)}" ${filter||openNodes.has(itemKey)?'open':''}><summary><span>${safe(l.name_snapshot)}${l.reference_name?` <span class="breakdown-item-ref" title="${safe(l.reference_name)}">Ref: ${safe(l.reference_name)}</span>`:''}${l.notes?` <span class="breakdown-item-remarks" title="${safe(l.notes)}">Remarks: ${safe(l.notes)}</span>`:''} <small>${fmt(item.qty)} ${safe(l.uom)}</small></span><strong>${item.optional?'<span class="area-optional">Optional</span> ':''}${money(item.quoted,currency)}</strong></summary><div class="breakdown-item-metrics"><span>Material: ${money(item.material,currency)}</span><span>Hours: ${fmt(item.hours)}</span><span>Labour: ${money(item.labor,currency)}</span><span>Quoted: ${money(item.quoted,currency)}</span></div>${projectComparison(item,currency,'Allocated lighting supply alternatives')}</details>`;
     }
     body+='</details>';
    }
    body+='</details>';
   }
   if(!body)body='<p class="helper-text">No matching areas, categories or items.</p>';
   return `<div class="breakdown-tree-toolbar"><button type="button" class="button secondary small" data-expand-all>Expand all</button><button type="button" class="button secondary small" data-collapse-all>Collapse all</button></div><div class="breakdown-tree">${body}</div><div class="breakdown-tree-totals"><b>Included quoted total: ${money(total,currency)} (all areas)</b><span>Optional costs excluded: ${money(optional,currency)}</span></div><p class="helper-text">Common items appear only once in totals. Filtering never changes costs; unallocated items remain separate.</p>`;
  };
  const areaControls=()=>names.map((name,i)=>`<div class="breakdown-name-row"><label>Area / floor / space ${i+1}<input data-name="${i}" maxlength="120" value="${safe(name)}" aria-label="Area ${i+1} name" required></label><div class="breakdown-area-actions"><button type="button" class="button secondary small" data-up="${i}" ${i===0?'disabled':''} title="Move area up" aria-label="Move ${safe(name)} up">↑</button><button type="button" class="button secondary small" data-down="${i}" ${i===names.length-1?'disabled':''} title="Move area down" aria-label="Move ${safe(name)} down">↓</button><button type="button" class="button secondary small" data-remove="${i}" title="Remove empty area" aria-label="Remove ${safe(name)}">×</button></div></div>`).join('');
  const editor=()=>{
   const filter=query.trim().toLocaleLowerCase();
   const matches=e=>!filter||[e.line.name_snapshot,e.line.reference_name,e.line.notes,e.line.category_key,e.line.category_snapshot,
    ...names.filter(name=>e.mode==='single'?e.target===name:e.mode==='multiple'&&qnum(e.values[name])>0)]
    .some(value=>String(value||'').toLocaleLowerCase().includes(filter));
   const groups=new Map();entries.forEach((e,i)=>{if(nonzeroOnly&&Math.abs(remainder(e))<=1e-6)return;if(unallocatedOnly&&!unallocatedEntry(e)||!matches(e))return;let cat=e.line.category_key||e.line.category_snapshot||'Other';if(!groups.has(cat))groups.set(cat,[]);groups.get(cat).push([e,i])});
   let trs='';
   for(const [cat,rows] of groups){
    trs+=`<tr class="breakdown-category-row"><th colspan="${5+names.length}">${safe(cat)} · ${rows.length} items</th></tr>`;
    for(const [e,i] of rows){
     const remain=remainder(e);
     trs+=`<tr><th scope="row"><strong>${safe(e.line.name_snapshot)}</strong>${e.line.reference_name?`<span class="breakdown-item-ref" title="${safe(e.line.reference_name)}">Ref: ${safe(e.line.reference_name)}</span>`:''}${e.line.notes?`<span class="breakdown-item-remarks" title="${safe(e.line.notes)}">Remarks: ${safe(e.line.notes)}</span>`:''}<small>${safe(e.line.uom)} · ${safe(e.line.category_key)}</small></th><td><input data-total="${i}" type="number" min="0" max="1000000000" step="any" value="${e.quantity}" aria-label="Main quantity for ${safe(e.line.name_snapshot)}"></td><td><select data-mode="${i}" aria-label="Allocation mode for ${safe(e.line.name_snapshot)}">${[['unallocated','Unallocated'],['single','Single area'],['multiple','Multiple areas'],['common','Common to all areas']].map(([value,label])=>`<option value="${value}" ${e.mode===value?'selected':''}>${label}</option>`).join('')}</select>${e.mode==='single'?`<select data-target="${i}" aria-label="Select area for ${safe(e.line.name_snapshot)}">${names.map(n=>`<option value="${safe(n)}" ${n===e.target?'selected':''}>${safe(n)}</option>`).join('')}</select>`:''}${e.mode==='multiple'?`<button type="button" class="text-button" data-equal="${i}">Distribute equally</button>`:''}</td>${names.map((n,j)=>`<td><input type="number" min="0" step="any" data-item="${i}" data-area="${j}" value="${e.mode==='single'?(e.target===n?e.assignedQuantity:0):e.mode==='multiple'?qnum(e.values[n]):0}" ${e.mode==='multiple'||e.mode==='single'&&e.target===n?'':'disabled'} aria-label="${safe(e.line.name_snapshot+' / '+n)}"></td>`).join('')}<td><span data-remaining="${i}" class="${Math.abs(remain)>1e-6?'area-unreconciled':'area-reconciled'}">${fmt(remain)}</span></td></tr>`;
    }
   }
   if(!trs)trs=`<tr><td colspan="${5+names.length}">${filter?'No matching estimate items.':nonzeroOnly?'No items with a non-zero remaining quantity.':unallocatedOnly?'No unallocated items. All quantities are assigned.':'No estimate items.'}</td></tr>`;
   return `<p class="helper-text">Assign each quantity to one area, several areas, or a single common allowance for all areas. Unallocated items are shown separately, without changing the project total.</p><div class="breakdown-names">${areaControls()}<button type="button" class="button secondary" data-add-breakdown>+ Add area / floor / space</button></div><div class="breakdown-scroll" role="region" aria-label="Allocation matrix" tabindex="0"><table><thead><tr><th>Estimate item</th><th>Main quantity</th><th>Allocation type</th>${names.map(n=>`<th>${safe(n)}</th>`).join('')}<th>Remaining</th></tr></thead><tbody>${trs}</tbody></table></div><p class="helper-text">All manually assigned quantities must reconcile to the main quantity before saving. Use Unallocated for items not yet assigned.</p>`;
  };
  const saveMessage=()=>saveError?'Save failed':busy?'Saving…':dirtyBreakdown()?'Unsaved changes':'Saved';
  function render(){
   // Recreating the matrix must not lose the user's scroll position, focused field or caret.
   const scroll=d.querySelector('.dialog-card');const matrix=d.querySelector('.breakdown-scroll');const pane=d.querySelector('.breakdown-pane');
   const position={dialog:d.scrollTop,card:scroll?.scrollTop||0,pane:pane?.scrollTop||0,matrix:matrix?.scrollTop||0,left:matrix?.scrollLeft||0};
   const focus=document.activeElement;
   const focusData=focus&&d.contains(focus)?Object.entries(focus.dataset||{}).filter(([key])=>['item','area','total','mode','target','name','breakdownSearchInput'].includes(key)):[];
   const caret=focus&&typeof focus.selectionStart==='number'?focus.selectionStart:null;
   const toggle=`<div class="breakdown-activation" role="group" aria-label="Breakdown availability"><strong>Breakdown</strong><button type="button" data-breakdown-active="true" class="button ${active?'primary':'secondary'} small" aria-pressed="${active}">Active</button><button type="button" data-breakdown-active="false" class="button ${!active?'primary':'secondary'} small" aria-pressed="${!active}">Inactive</button>${active?`<div class="breakdown-search-controls"><button type="button" class="button secondary small breakdown-search-button" data-breakdown-search-toggle aria-expanded="${searchVisible}" aria-controls="breakdown-search-box"><span aria-hidden="true">⌕</span> Search</button>${searchVisible?`<label class="breakdown-search-label" for="breakdown-search-box"><span class="sr-only">Search estimate items, categories, references, remarks or areas</span><input type="search" id="breakdown-search-box" data-breakdown-search-input placeholder="Item, ref, remarks or area…" value="${safe(query)}" autocomplete="off"></label><button type="button" class="button secondary small" data-breakdown-search-clear title="Clear and close search" aria-label="Clear breakdown search">×</button>`:''}</div>`:''}</div>`;
   d.innerHTML=`<form class="dialog-card" novalidate><div class="breakdown-heading"><div><h2>Breakdown — ${safe(project.project.name)}</h2></div><button type="button" class="button secondary" data-cancel aria-label="Close breakdown">×</button></div>${toggle}${active?`<div class="breakdown-tabs" role="tablist" aria-label="Breakdown view"><button type="button" role="tab" aria-selected="${tab==='allocate'}" class="${tab==='allocate'?'active':''}" data-tab="allocate">Allocation</button><button type="button" role="tab" aria-selected="${tab==='tree'}" class="${tab==='tree'?'active':''}" data-tab="tree">Structured View</button></div><div class="breakdown-utility-row"><div class="breakdown-filters"><label class="breakdown-unallocated-filter"><input type="checkbox" data-only-unallocated ${unallocatedOnly?'checked':''}> Show unallocated only <span class="breakdown-unallocated-count">${unallocatedCount()}</span></label>${tab==='allocate'?`<label class="breakdown-unallocated-filter"><input type="checkbox" data-nonzero ${nonzeroOnly?'checked':''}> Non-zero remaining only <span class="breakdown-unallocated-count">${entries.filter(e=>Math.abs(remainder(e))>1e-6).length}</span></label>`:''}</div><span class="breakdown-utility-actions"><button type="button" class="button secondary small" data-undo ${undoStack.length?'':'disabled'}>Undo</button><button type="button" class="button secondary small" data-redo ${redoStack.length?'':'disabled'}>Redo</button></span></div><section class="breakdown-pane" role="tabpanel">${tab==='allocate'?editor():renderTree()}</section><p role="alert" class="area-error"></p><div class="area-actions"><span class="breakdown-save-note">${entries.length} items · ${names.length} areas</span><span data-breakdown-save-state class="breakdown-save-state" role="status" aria-live="polite">${saveMessage()}</span><button type="button" class="button secondary small" data-breakdown-retry ${saveError?'':'hidden'}>Retry save</button><button type="button" class="button secondary" data-cancel>Close</button></div>`:`<div class="breakdown-disabled"><h3>Breakdown is inactive</h3><p>Activate it to assign estimate quantities to areas, floors or spaces. Inactive breakdown information is excluded from Excel exports and public share links. Existing allocations are retained if you reactivate it later.</p></div><div class="area-actions"><button type="button" class="button secondary" data-cancel>Close</button></div>`}</form>`;
   d.querySelectorAll('[data-cancel]').forEach(b=>b.onclick=requestClose);
   d.querySelectorAll('[data-breakdown-active]').forEach(b=>b.onclick=()=>toggleBreakdown(b.dataset.breakdownActive==='true'));
   if(active){
    d.querySelector('[data-breakdown-search-toggle]').onclick=()=>{searchVisible=!searchVisible;if(!searchVisible)query='';render();if(searchVisible)d.querySelector('[data-breakdown-search-input]')?.focus({preventScroll:true});};
    const searchInput=d.querySelector('[data-breakdown-search-input]');
    if(searchInput)searchInput.oninput=()=>{query=searchInput.value;render();};
    d.querySelector('[data-breakdown-search-clear]')?.addEventListener('click',()=>{query='';searchVisible=false;render();});
    d.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;render()});
    const nonzero=d.querySelector('[data-nonzero]');if(nonzero)nonzero.onchange=()=>{nonzeroOnly=nonzero.checked;render()};
    d.querySelector('[data-only-unallocated]').onchange=e=>{unallocatedOnly=e.target.checked;render()};
    d.querySelector('[data-undo]').onclick=()=>historyAction('undo');
    d.querySelector('[data-redo]').onclick=()=>historyAction('redo');
    d.querySelector('[data-breakdown-retry]').onclick=()=>{saveError='';save()};
    if(tab==='allocate')bindEditor();else bindTree();
    d.querySelector('form').onsubmit=save;
   }
   d.scrollTop=position.dialog;d.querySelector('.dialog-card').scrollTop=position.card;
   const nextPane=d.querySelector('.breakdown-pane');if(nextPane)nextPane.scrollTop=position.pane;
   const nextMatrix=d.querySelector('.breakdown-scroll');if(nextMatrix){nextMatrix.scrollTop=position.matrix;nextMatrix.scrollLeft=position.left;}
   if(focusData.length||focus?.hasAttribute('data-breakdown-search-input')){
    const next=focus?.hasAttribute('data-breakdown-search-input')?d.querySelector('[data-breakdown-search-input]'):[...d.querySelectorAll('input,select,textarea,button')].find(el=>focusData.every(([k,v])=>el.dataset[k]===v));
    if(next){next.focus({preventScroll:true});if(caret!==null&&typeof next.setSelectionRange==='function'&&next.type!=='number'){try{next.setSelectionRange(caret,caret)}catch(_){}}}
   }
   if(active&&!busy&&dirtyBreakdown()&&!saveError)scheduleAutoSave();
  }
  async function toggleBreakdown(enabled){
   if(busy){invalid('Wait for the current save to finish.');return;}
   if(active===enabled)return;
   if(active&&dirtyBreakdown()){
    if(saveTimer){clearTimeout(saveTimer);saveTimer=null;}
    if(!await save())return;
   }
   try{
    const response=await api(`/api/projects/${pid}/breakdown/status`,{method:'POST',body:{enabled,expected_revision:project.project.revision}});
    active=enabled;project=response;if(state.projectId===pid){state.projectData=response;renderProject();}
    savedSnapshot=snapshot();saveError='';render();
   }catch(ex){invalid(ex.message);}
  }
  function scheduleAutoSave(){
   if(saveTimer)clearTimeout(saveTimer);
   setSaveState('Unsaved changes');
   saveTimer=setTimeout(()=>{saveTimer=null;save();},900);
  }
  function bindEditor(){
   d.querySelector('[data-add-breakdown]').onclick=()=>{if(names.length>=200){invalid('Use no more than 200 areas');return}pushHistory();names.push(`Area ${names.length+1}`);render()};
   d.querySelectorAll('[data-name]').forEach(el=>el.onchange=()=>{
    const i=Number(el.dataset.name),old=names[i],name=el.value.trim().replace(/\s+/g,' ');
    if(!name||name.length>120||[COMMON,UNALLOCATED,'Shared / Unallocated'].some(s=>s.toLowerCase()===name.toLowerCase())||names.some((n,j)=>i!==j&&n.toLowerCase()===name.toLowerCase())){invalid('Use a unique area name of 1–120 characters');el.value=old;return}
    if(name===old)return;pushHistory();names[i]=name;entries.forEach(e=>{if(Object.prototype.hasOwnProperty.call(e.values,old)){e.values[name]=e.values[old];delete e.values[old];e.edited=true}if(e.target===old)e.target=name});render();
   });
   d.querySelectorAll('[data-up],[data-down]').forEach(b=>b.onclick=()=>{const i=Number(b.dataset.up??b.dataset.down),j=i+(b.hasAttribute('data-up')?-1:1);pushHistory();[names[i],names[j]]=[names[j],names[i]];render()});
   d.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{const i=Number(b.dataset.remove),name=names[i];if(entries.some(e=>qnum(e.values[name])>0&&e.mode==='multiple'||e.mode==='single'&&e.target===name&&e.assignedQuantity>0)){invalid('Reassign quantities from '+name+' before deleting that area.');return}if(names.length===1){invalid('Keep at least one area.');return}pushHistory();names.splice(i,1);entries.forEach(e=>{delete e.values[name];if(e.target===name)e.target=names[0]});render()});
   d.querySelectorAll('[data-mode]').forEach(el=>el.onchange=()=>{const e=entries[Number(el.dataset.mode)];if(e.mode!==el.value)pushHistory();e.mode=el.value;e.assignedQuantity=e.quantity;e.edited=true;if(e.mode==='single'&&!names.includes(e.target))e.target=names[0];render()});
   d.querySelectorAll('[data-target]').forEach(el=>el.onchange=()=>{if(entries[Number(el.dataset.target)].target!==el.value)pushHistory();entries[Number(el.dataset.target)].target=el.value;entries[Number(el.dataset.target)].edited=true;render()});
   d.querySelectorAll('[data-total]').forEach(el=>el.onchange=()=>{const q=Number(el.value),e=entries[Number(el.dataset.total)];if(!Number.isFinite(q)||q<0||q>1e9){invalid('Quantity must be a finite non-negative number.');el.value=e.quantity;return}if(e.quantity!==q)pushHistory();e.quantity=q;e.edited=true;render()});
   d.querySelectorAll('[data-item]').forEach(el=>{
    el.onfocus=()=>{el.dataset.before=snapshot()};
    el.oninput=()=>{const e=entries[Number(el.dataset.item)];e.values[names[Number(el.dataset.area)]]=Number(el.value);if(e.mode==='single')e.assignedQuantity=qnum(el.value);e.edited=true;saveError='';scheduleAutoSave();const label=d.querySelector(`[data-remaining="${el.dataset.item}"]`);const remaining=remainder(e);label.textContent=fmt(remaining);label.className=Math.abs(remaining)>1e-6?'area-unreconciled':'area-reconciled'};
    el.onchange=()=>{if(el.dataset.before&&el.dataset.before!==snapshot())pushHistory(el.dataset.before);render()};
   });
   d.querySelectorAll('[data-equal]').forEach(b=>b.onclick=()=>{const e=entries[Number(b.dataset.equal)];pushHistory();let remaining=e.quantity;names.forEach((n,i)=>{const q=i===names.length-1?remaining:e.quantity/names.length;e.values[n]=q;remaining-=q});e.edited=true;render()});
  }
  function bindTree(){
   d.querySelectorAll('[data-tree-node]').forEach(node=>node.addEventListener('toggle',()=>{
    if(query||node.dataset.treeNode===undefined)return;
    if(node.open)openNodes.add(node.dataset.treeNode);else openNodes.delete(node.dataset.treeNode);
    saveExpanded();
   }));
   d.querySelector('[data-expand-all]').onclick=()=>{openNodes=new Set([...d.querySelectorAll('[data-tree-node]')].map(node=>node.dataset.treeNode));saveExpanded();render()};
   d.querySelector('[data-collapse-all]').onclick=()=>{openNodes.clear();saveExpanded();render()};
  }
  async function save(event){
   event?.preventDefault();
   if(!active||busy)return false;
   if(saveTimer){clearTimeout(saveTimer);saveTimer=null;}
   if(!dirtyBreakdown()){setSaveState('Saved');return true;}
   const error=d.querySelector('.area-error');if(error)error.textContent='';
   for(const e of entries){const assigned=allocFor(e),diff=remainder(e);
    if(assigned.some(a=>!Number.isFinite(a.quantity)||a.quantity<0)){invalid('Allocation quantities must be non-negative numbers.');return false;}
   }
   const sent=snapshot();busy=true;saveError='';setSaveState('Saving…');
   try{
    const response=await api(`/api/projects/${pid}/breakdown`,{method:'POST',body:{expected_revision:project.project.revision,areas:[...names],
     rows:entries.map(e=>({id:e.line.id,expected_revision:e.line.revision,quantity:e.quantity,allocations:allocFor(e)}))}});
    project=response;
    const latest=new Map(response.lines.map(l=>[l.id,l]));
    entries.forEach(e=>{if(latest.has(e.line.id))e.line=latest.get(e.line.id)});
    savedSnapshot=sent;typedUnsaved=false;
    if(state.projectId===pid){state.projectData=response;renderProject();}
    setSaveState('Saved');
    return true;
   }catch(ex){saveError=ex.message;invalid(ex.message+' Changes remain in this window.');setSaveState('Save failed',true);return false;}
   finally{busy=false;if(active&&dirtyBreakdown()&&!saveError)scheduleAutoSave();}
  }
  d.addEventListener('keydown',event=>{
   if(!(event.ctrlKey||event.metaKey)||event.altKey)return;
   if(event.target.closest('input,textarea,select,[contenteditable]'))return;
   if(event.key.toLowerCase()==='z'){event.preventDefault();historyAction(event.shiftKey?'redo':'undo');}
   if(event.key.toLowerCase()==='y'){event.preventDefault();historyAction('redo');}
  });
  render();d.onclose=()=>{if(saveTimer)clearTimeout(saveTimer);window.removeEventListener('beforeunload',beforeLeave);d.remove();};d.showModal();
 });
})();

;
/* project_sharing.js */
function bindProjectSharing(){
 let project=null,busy=false;
 const dialog=$('#project-share-dialog'),url=$('#project-share-url'),status=$('#project-share-status');
 $('#share-project-button').addEventListener('click',()=>{if(!state.projectData?.project.can_manage)return;project=state.projectId;url.value='';status.textContent='';$('#copy-project-share').disabled=true;dialog.showModal();});
 for(const [selector,action]of [['#create-project-share','create'],['#revoke-project-share','revoke']])$(selector).addEventListener('click',async()=>{
  if(busy)return;
  if(!confirm(action==='create'?'Create a public read-only link with all prices and component details? Any previous link will stop working.':'Revoke this project’s public link?'))return;
  busy=true;dialog.querySelectorAll('button').forEach(b=>b.disabled=true);
  try{const result=await api(`/api/projects/${project}/share`,{method:'POST',body:{action}});url.value=result.path?new URL(result.path,location.origin).href:'';status.textContent=result.path?'Link ready. Anyone with this link can view this project.':'Public access revoked.';}
  catch(error){status.textContent=error.message;}
  finally{busy=false;dialog.querySelectorAll('button').forEach(b=>b.disabled=false);$('#copy-project-share').disabled=!url.value;}
 });
 dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault()});
 $('#copy-project-share').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(url.value);status.textContent='Link copied.';}catch{url.focus();url.select();status.textContent='Select and copy the link above.';}});
}
function bindFrozenEstimateHeader(){
 const table=document.querySelector('.estimate-table'),wrapper=table.parentElement;
 const floating=document.createElement('div');floating.className='frozen-estimate-heading';floating.setAttribute('aria-hidden','true');floating.hidden=true;document.body.append(floating);
 let scheduled=false,signature='',copy=null;
 function update(){
  scheduled=false;
  const rect=table.getBoundingClientRect(),frame=wrapper.getBoundingClientRect(),head=table.tHead;
  const top=0,height=head.getBoundingClientRect().height;
  const visible=innerWidth>820&&state.view==='estimate'&&rect.top<top&&rect.bottom>top+height;
  document.body.style.setProperty('--estimate-heading-bottom',`${top+height+10}px`);
  floating.hidden=!visible;document.body.classList.toggle('estimate-heading-frozen',visible);if(!visible)return;
  floating.style.cssText=`top:${top}px;left:${Math.max(0,frame.left)}px;width:${Math.min(frame.right,innerWidth)-Math.max(0,frame.left)}px`;
  const widths=[...head.rows[0].cells].map(c=>c.getBoundingClientRect().width),next=widths.join(',');
  if(next!==signature||!copy){
   signature=next;copy=document.createElement('table');copy.className='estimate-table';copy.style.width=rect.width+'px';copy.style.minWidth=rect.width+'px';copy.style.tableLayout='fixed';
   const group=document.createElement('colgroup');for(const width of widths){const col=document.createElement('col');col.style.width=width+'px';group.append(col);}copy.append(group,head.cloneNode(true));floating.replaceChildren(copy);
  }
  copy.style.transform=`translateX(${-wrapper.scrollLeft}px)`;
 }
 function schedule(){if(!scheduled){scheduled=true;requestAnimationFrame(update)}}
 document.addEventListener('scroll',schedule,{passive:true,capture:true});window.addEventListener('resize',schedule,{passive:true});new ResizeObserver(schedule).observe(table);window.addEventListener('hashchange',schedule);
}

;
/* workspace_switch.js */
/* Tender assets are loaded only when entering the tender workspace. */
document.addEventListener('DOMContentLoaded',()=>{
 const inTenders=new URLSearchParams(location.search).get('workspace')==='tenders';
 const brand=document.querySelector('.sidebar .brand');
 // Visible workspace tabs replace the ambiguous circular-arrow control.
 // Keep the workspace-swap class on the *inactive* link so the existing
 // cross-workspace loading transition continues to work without interception.
 if(!brand||brand.closest('.workspace-brand'))return;
 const brandText=brand.querySelector('div:last-child');
 brandText?.querySelector('span')?.remove();
 const tabs=document.createElement('nav');
 tabs.className='workspace-tabs';
 tabs.setAttribute('aria-label','Switch workspace');
 for(const [name,url,active] of [
   ['Estimator','/?workspace=estimator',!inTenders],['Tenders','/tenders/',inTenders]
 ]){
   const tab=document.createElement('a');
   tab.className='workspace-tab'+(active?' is-active':' workspace-swap');
   tab.href=active?(inTenders?'/tenders/':'#/home'):url;
   tab.textContent=name;
   if(active)tab.setAttribute('aria-current','page');
   else tab.setAttribute('aria-label','Switch to '+name);
   tabs.append(tab);
 }
 const wrap=document.createElement('div');
 wrap.className='workspace-brand';
 brand.before(wrap);
 wrap.append(brand,tabs);
 if(inTenders){document.documentElement.dataset.workspace='tenders';brand.href='/tenders/';brand.removeAttribute('data-view');
 document.querySelectorAll('.profile-back, .account-name-link').forEach(link=>{link.href='/tenders/profile';});
 const nav=document.querySelector('#main-navigation');nav.querySelectorAll('.nav-button').forEach(a=>a.remove());
 const pages=[['dashboard','Dashboard','⌂'],['opportunities','Opportunities','▣'],['open-awarded','Open-Awarded','☆'],['chase-up','Project Chase-up','☷'],['calendar','Tender Calendar','▤'],['projects','Projects','▦'],['builders','Builders','♙'],['reminders','Reminders','◷']];
 for(const [path,label,icon] of pages.reverse()){const a=document.createElement('a');a.className='nav-button';a.href='/tenders/'+path;a.innerHTML=`<span>${icon}</span> ${label}`;nav.prepend(a);}
 }
});

;
/* mobile.js */
/* Estimator mobile navigation: accessible slide-out drawer, like Tenders. */
function initEstimatorMobileNavigation() {
  const sidebar = document.querySelector('#authenticated-app > .sidebar');
  const button = document.getElementById('mobile-menu-button');
  const backdrop = document.getElementById('estimator-menu-backdrop');
  const authenticated = document.getElementById('authenticated-app');
  if (!sidebar || !button || !backdrop || !authenticated) return;
  const mobile = window.matchMedia('(max-width: 820px)');
  const originalLabel = button.innerHTML;
  let opened = false;
  button.setAttribute('aria-label', 'Open navigation menu');
  function setOpen(next, restoreFocus = false) {
    const open = Boolean(next && mobile.matches && !authenticated.classList.contains('hidden'));
    if (open === opened) return;
    opened = open;
    sidebar.classList.toggle('menu-open', open);
    document.body.classList.toggle('estimator-menu-open', open);
    backdrop.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    button.setAttribute('aria-label', open ? 'Close navigation menu' : 'Open navigation menu');
    button.innerHTML = open ? '<span aria-hidden="true">×</span>' : originalLabel;
    if (restoreFocus && !open && mobile.matches && !authenticated.classList.contains('hidden')) button.focus();
  }
  button.addEventListener('click', () => setOpen(!opened));
  backdrop.addEventListener('click', () => setOpen(false, true));
  sidebar.addEventListener('click', event => {
    if (event.target.closest('a[href]')) setOpen(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && opened) { event.preventDefault(); setOpen(false, true); }
  });
  window.addEventListener('hashchange', () => setOpen(false));
  mobile.addEventListener?.('change', () => setOpen(false));
  new MutationObserver(() => {
    if (authenticated.classList.contains('hidden')) setOpen(false);
  }).observe(authenticated, {attributes:true, attributeFilter:['class']});
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initEstimatorMobileNavigation, {once:true});
else initEstimatorMobileNavigation();

;
/* file_drop.js */
/* Select a dropped file; the existing preview/import button confirms submission. */
function bindFileDrop(zone,input,extensions,maxBytes,status){
  let depth=0;
  function message(text){status.textContent=text;status.classList.remove('hidden');}
  zone.addEventListener('dragenter',event=>{event.preventDefault();depth++;zone.classList.add('drop-active');});
  zone.addEventListener('dragover',event=>{event.preventDefault();event.dataTransfer.dropEffect='copy';});
  zone.addEventListener('dragleave',()=>{if(--depth<=0){depth=0;zone.classList.remove('drop-active');}});
  zone.addEventListener('drop',event=>{
    event.preventDefault();depth=0;zone.classList.remove('drop-active');
    const files=event.dataTransfer.files;
    if(files.length!==1){message('Drop one file at a time.');return;}
    const file=files[0],ext=file.name.toLowerCase().split('.').pop();
    if(!extensions.includes(ext)){message('Choose a '+extensions.join(' or ').toUpperCase()+' file.');return;}
    if(file.size>maxBytes){message('This file exceeds the '+Math.round(maxBytes/1024/1024)+' MB limit.');return;}
    if(input.disabled){message('File selection is currently unavailable.');return;}
    const transfer=new DataTransfer();transfer.items.add(file);input.files=transfer.files;
    input.dispatchEvent(new Event('change',{bubbles:true}));
    message(file.name+' selected. Use the button below to continue.');
  });
}
document.addEventListener('DOMContentLoaded',()=>{
  bindFileDrop(document.querySelector('#drop-zone'),document.querySelector('#import-file'),['xlsx','xlsm'],80*1024*1024,document.querySelector('#import-progress'));
  bindFileDrop(document.querySelector('.light-upload-file'),document.querySelector('#light-price-file'),['xlsx','pdf'],30*1024*1024,document.querySelector('#light-price-import-status'));
});

;
/* builders.js */
/* Optional project builders. One name per row; punctuation is part of a name. */
function projectBuilders(project = {}) {
  const values = Array.isArray(project.builders) ? project.builders : String(project.client || '').split(/\r?\n/);
  const seen = new Set();
  return values.map(name => String(name || '').trim().replace(/\s+/g, ' ')).filter(name => {
    const key = name.toLocaleLowerCase();
    if (!name || seen.has(key)) return false;
    seen.add(key); return true;
  });
}
function builderText(project, empty = '') { return projectBuilders(project).join(', ') || empty; }
function readBuilderEditor(id) {
  return Array.from(document.querySelectorAll(`#${id} [data-builder-name]`), input => input.value).filter(name => name.trim());
}
function updateBuilderRows(editor) {
  const rows = editor.querySelectorAll('.builder-row');
  rows.forEach((row, index) => {
    const input = row.querySelector('input'), button = row.querySelector('button');
    input.id = `${editor.id}-name-${index + 1}`;
    input.setAttribute('aria-label', `Builder ${index + 1}`);
    button.setAttribute('aria-label', `Remove builder ${index + 1}`);
  });
  editor.querySelector('[data-builder-add]').disabled = rows.length >= 100;
}
function appendBuilderRow(editor, name = '', focus = false) {
  const rows = editor.querySelector('[data-builder-rows]');
  if (rows.children.length >= 100) return;
  const row = document.createElement('div'); row.className = 'builder-row';
  const input = document.createElement('input');
  input.type = 'text'; input.dataset.builderName = ''; input.value = name;
  input.maxLength = 500; input.placeholder = 'Builder name'; input.autocomplete = 'off';
  const remove = document.createElement('button');
  remove.type = 'button'; remove.className = 'icon-button builder-remove';
  remove.dataset.builderRemove = ''; remove.textContent = '\u00d7'; remove.title = 'Remove builder';
  row.append(input, remove); rows.append(row); updateBuilderRows(editor);
  if (focus) input.focus();
}
function renderBuilderEditor(id, names = [], editable = true) {
  const editor = document.getElementById(id); if (!editor) return;
  editor.disabled = !editable;
  editor.querySelector('[data-builder-rows]').replaceChildren();
  (names.length ? names : ['']).forEach(name => appendBuilderRow(editor, name));
  const add = editor.querySelector('[data-builder-add]');
  add.hidden = !editable;
  editor.querySelectorAll('[data-builder-remove]').forEach(button => { button.hidden = !editable; });
  if (!editable && !names.length) editor.querySelector('input').placeholder = 'No builder assigned';
}
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('[data-builder-editor]').forEach(editor => renderBuilderEditor(editor.id));
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-builder-add], [data-builder-remove]');
    if (!button) return;
    const editor = button.closest('[data-builder-editor]');
    if (!editor || editor.disabled || button.disabled) return;
    if (button.hasAttribute('data-builder-add')) {
      appendBuilderRow(editor, '', true);
    } else {
      const row = button.closest('.builder-row');
      const next = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      if (!editor.querySelector('.builder-row')) appendBuilderRow(editor, '', true);
      else { updateBuilderRows(editor); next?.querySelector('input').focus(); }
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || !event.target.matches('[data-builder-name]') || event.isComposing) return;
    event.preventDefault();
    const row = event.target.closest('.builder-row'), editor = row.closest('[data-builder-editor]');
    if (editor.disabled) return;
    if (row.nextElementSibling) row.nextElementSibling.querySelector('input').focus();
    else if (event.target.value.trim()) appendBuilderRow(editor, '', true);
  });
});

;
/* lighting_alternatives.js */
const lightingCategories = new Set(['Lighting', 'General Lighting', 'External Lighting', 'Emergency & Exit Lighting']);
const alternativeWrites = new Map();
let activeAlternativeEditor = null;

function savingLabel(original, alternative) {
  if (!original) return alternative ? 'No base cost' : 'Same cost';
  const change = (original - alternative) / original;
  if (Math.abs(change) < 0.0000001) return 'Same cost';
  const percent = Math.abs(change * 100);
  const amount = percent < 0.01 ? '<0.01' : percent.toLocaleString('en-AU', {maximumFractionDigits: 2});
  return amount + (change > 0 ? '% lower' : '% higher');
}

// One line per offer: absolute price and signed change from the original.
function alternativeDelta(original, alternative) {
  const label = savingLabel(original, alternative);
  const difference = Number(alternative) - Number(original);
  const kind = label === 'No base cost' || label === 'Same cost' ? 'neutral' : difference < 0 ? 'lower' : 'higher';
  const percent = label === 'No base cost' ? 'N/A' : label === 'Same cost' ? '0%' :
    (label.startsWith('<') ? (kind === 'lower' ? '↓' : '↑') : (kind === 'lower' ? '−' : '+')) + label.replace(/ (lower|higher)$/, '');
  return {label, kind, percent};
}

function alternativeDeltaMarkup(original, alternative) {
  const {label, kind, percent} = alternativeDelta(original, alternative);
  return '<span class="alternative-delta is-' + kind + '" title="' + escapeHtml(label) + '" aria-label="' + escapeHtml(label) + '">' + escapeHtml(percent) + '</span>';
}

function alternativeAmounts(row, key, original, currency) {
  const entries = Object.entries(row.alternative_totals || {});
  if (!entries.length) return '';
  return '<span class="alternative-amounts">' + entries.map(([slot, prices]) => {
    const label = savingLabel(original, prices[key]);
    const amount = fmtMoney(prices[key], currency);
    return '<span class="alternative-amount" title="' + escapeHtml('Alternative ' + slot + ': ' + amount + ' · ' + label) + '">' +
      '<span class="alternative-slot" aria-label="Alternative ' + escapeHtml(slot) + '">A' + escapeHtml(slot) + '</span>' +
      '<span class="alternative-value">' + escapeHtml(amount) + '</span>' + alternativeDeltaMarkup(original, prices[key]) + '</span>';
  }).join('') + '</span>';
}

function projectComparison(totals, currency, caption = 'Included estimate · compared with original pricing', heading = 'Lighting supply alternatives') {
  const alternatives = Object.entries(totals.alternative_totals || {});
  if (!alternatives.length) return '';
  const metrics = ['supply', 'material', 'quoted'];
  const original = metrics.map(key => '<td>' + fmtMoney(totals[key], currency) + '</td>').join('');
  const rows = alternatives.map(([slot, amounts]) => '<tr><th scope="row">Alternative ' + escapeHtml(slot) + '</th>' +
    metrics.map(key => '<td><span class="alternative-comparison-value">' + fmtMoney(amounts[key], currency) + alternativeDeltaMarkup(totals[key], amounts[key]) + '</span></td>').join('') + '</tr>');
  return '<h3 class="alternative-comparison-title">' + escapeHtml(heading) + '</h3><div class="table-scroll alternative-comparison-table"><table><caption>' + escapeHtml(caption) + '</caption><thead><tr><th>Option</th><th>Supply cost</th><th>Total material</th><th>Quoted total</th></tr></thead><tbody><tr><th scope="row">Original</th>' + original + '</tr>' + rows.join('') + '</tbody></table></div>';
}

function supplyInput(line) {
  return '<label class="compact-supply">Supply cost / unit<input class="line-supply-cost" data-line-id="' + line.id +
    '" type="number" min="0" step="any" value="' + line.supply_unit_cost + '" title="Original fitting supply price before mark-ups"></label>';
}

function alternativeEditorIsOpen(line) {
  return activeAlternativeEditor?.projectId === state.projectId && activeAlternativeEditor?.lineId === Number(line.id);
}

function alternativeButton(line) {
  const count = Object.keys(line.alternative_supply_costs || {}).length;
  const open = alternativeEditorIsOpen(line);
  const label = count ? 'Manage ' + count + ' alternative supply price' + (count === 1 ? '' : 's') : 'Add alternative supply price';
  return '<button type="button" class="alternative-toggle' + (count ? ' has-alternatives' : '') + '" data-line-id="' + line.id +
    '" aria-controls="alternative-editor-' + line.id + '" aria-expanded="' + open + '" title="' + label + '" aria-label="' + label + '">' +
    '<span aria-hidden="true">Alt</span><span class="alternative-count" aria-hidden="true">' + (count || '+') + '</span></button>';
}

function alternativeEditor(line) {
  const slots = Object.entries(line.alternative_supply_costs || {});
  if (!line.has_supply_allowance) return '';
  const fields = slots.map(([key, value]) => {
    const slot = escapeHtml(key);
    return '<div class="alternative-input"><label><span>Alt ' + slot + '</span><input type="number" min="0" step="any" class="alternative-cost" data-line-id="' +
      line.id + '" data-slot="' + slot + '" value="' + escapeHtml(value ?? '') + '" placeholder="Original" aria-label="Alternative cost ' + slot + ' per unit"></label><button type="button" class="alternative-remove" data-line-id="' +
      line.id + '" data-slot="' + slot + '" aria-label="Remove alternative cost ' + slot + '" title="Remove alternative cost ' + slot + '">×</button></div>';
  });
  // Keep the original price in its usual quantity cell when no offers exist.
  return '<div class="alternative-editor" id="alternative-editor-' + line.id + '" role="group" aria-label="Alternative supply prices per unit"' +
    (alternativeEditorIsOpen(line) ? '' : ' hidden') + '><div class="alternative-editor-heading"><span>Supply prices / unit</span><button type="button" class="alternative-toggle alternative-close" data-line-id="' + line.id + '" aria-label="Close alternative prices" title="Close alternative prices">×</button></div><div class="alternative-fields">' +
    (slots.length ? supplyInput(line) : '') + fields.join('') + '<button type="button" class="alternative-add" data-line-id="' + line.id + '" title="Add alternative supply price">+ Alt</button></div></div>';
}

// Fit the open editor into the existing space below the numeric columns.
// Native table columns and the mobile card layout remain unchanged.
let alternativeLayoutObserver = null;
function layoutAlternativeEditor() {
  alternativeLayoutObserver?.disconnect();
  alternativeLayoutObserver = null;
  const editor = document.querySelector('#estimate-lines .alternative-editor:not([hidden])');
  if (!editor) return;
  const cell = editor.closest('.assembly-cell');
  const row = cell?.closest('.assembly-row');
  if (!row) return;
  const table = row.closest('table');
  editor.classList.remove('is-inline');
  row.style.removeProperty('--alternative-editor-min-height');
  const desktop = getComputedStyle(row).display === 'table-row';
  // Watch the settled geometry, not height changes made by this layout function.
  const observeWidth = () => {
    if (typeof ResizeObserver === 'undefined' || !table) return;
    const widths = [table.getBoundingClientRect().width, cell.getBoundingClientRect().width];
    alternativeLayoutObserver = new ResizeObserver(() => {
      if (!editor.isConnected || editor.hidden) { alternativeLayoutObserver?.disconnect(); return; }
      if (Math.abs(table.getBoundingClientRect().width - widths[0]) > 1 ||
          Math.abs(cell.getBoundingClientRect().width - widths[1]) > 1 ||
          (getComputedStyle(row).display === 'table-row') !== desktop) layoutAlternativeEditor();
    });
    alternativeLayoutObserver.observe(table);
    alternativeLayoutObserver.observe(cell);
  };
  if (!desktop || !row.getBoundingClientRect().width) { observeWidth(); return; }
  // Remove the editor from normal flow before measuring the true column geometry.
  editor.classList.add('is-inline');
  const rowRect = row.getBoundingClientRect();
  const cellRect = cell.getBoundingClientRect();
  const width = Math.floor(rowRect.right - cellRect.right - 16);
  if (width < 230) { editor.classList.remove('is-inline'); observeWidth(); return; }
  editor.style.setProperty('--alternative-editor-width', width + 'px');
  // Measure every numeric cell, including any number of alternative totals.
  // A DOM Range includes the plain-text cost values as well as their child elements.
  const range = document.createRange();
  let contentBottom = rowRect.top;
  for (const metric of Array.from(row.cells).slice(1)) {
    range.selectNodeContents(metric);
    contentBottom = Math.max(contentBottom, range.getBoundingClientRect().bottom);
  }
  const top = Math.ceil(contentBottom - cellRect.top + 5);
  editor.style.setProperty('--alternative-editor-top', top + 'px');
  const needed = Math.ceil(cellRect.top - rowRect.top + top + editor.getBoundingClientRect().height + 7);
  // Existing row height is preserved when there is space; grow only if required.
  row.style.setProperty('--alternative-editor-min-height', needed + 'px');
  observeWidth();
}

function toggleAlternativeEditor(control) {
  const lineId = Number(control.dataset.lineId);
  const line = state.projectData?.lines.find(row => row.id === lineId);
  if (!state.projectData?.project.can_edit || !line?.has_supply_allowance) return;
  // A single open editor keeps the estimate compact; opening one does not save anything.
  const previous = activeAlternativeEditor;
  const wasOpen = alternativeEditorIsOpen(line);
  if (previous) {
    const old = document.getElementById('alternative-editor-' + previous.lineId);
    if (old) {
      old.hidden = true;
      old.classList.remove('is-inline');
      old.closest('.assembly-row')?.style.removeProperty('--alternative-editor-min-height');
    }
    document.querySelector('.alternative-toggle[aria-controls="alternative-editor-' + previous.lineId + '"]')?.setAttribute('aria-expanded', 'false');
  }
  activeAlternativeEditor = wasOpen ? null : {projectId:state.projectId, lineId};
  const toggle = document.querySelector('.alternative-toggle[aria-controls="alternative-editor-' + lineId + '"]');
  if (wasOpen) {
    layoutAlternativeEditor();
    if (control.classList.contains('alternative-close')) toggle?.focus({preventScroll:true});
    return;
  }
  const editor = document.getElementById('alternative-editor-' + lineId);
  if (editor) editor.hidden = false;
  layoutAlternativeEditor();
  toggle?.setAttribute('aria-expanded', 'true');
  editor?.querySelector('.alternative-cost, .alternative-add')?.focus({preventScroll:true});
}

function changeAlternative(control, action) {
  const projectId = state.projectId, lineId = Number(control.dataset.lineId), slot = control.dataset.slot;
  if (!state.projectData?.project.can_edit || !lineId) return;
  if (action === 'price' && !control.reportValidity()) return;
  const price = control.value === '' ? null : Number(control.value);
  const key = projectId + '/' + lineId;
  const save = async () => {
    if (state.projectId !== projectId) return;
    const line = state.projectData.lines.find(row => row.id === lineId);
    if (!line) return;
    const options = {...line.alternative_supply_costs};
    let addedSlot;
    if (action === 'add') {
      let next = 1;
      while (Object.hasOwn(options, next)) next++;
      options[next] = null;
      addedSlot = next;
    } else if (action === 'remove') {
      delete options[slot];
    } else if (Object.hasOwn(options, slot)) {
      options[slot] = price;
    } else return;
    const data = await api('/api/projects/' + projectId + '/lines/' + lineId, {
      method:'PATCH', body:{alternative_supply_costs:options, expected_revision:line.revision}
    });
    if (state.projectId === projectId && data.project.revision >= state.projectData.project.revision) {
      state.projectData = data;
      if (addedSlot) activeAlternativeEditor = {projectId, lineId};
      // The last removed alternative returns the original input to its existing location.
      const closeEmpty = action === 'remove' && !Object.keys(options).length && activeAlternativeEditor?.projectId === projectId && activeAlternativeEditor?.lineId === lineId;
      if (closeEmpty) activeAlternativeEditor = null;
      renderProject();
      if (closeEmpty) document.querySelector('.alternative-toggle[aria-controls="alternative-editor-' + lineId + '"]')?.focus({preventScroll:true});
      if (addedSlot) {
        const field = document.querySelector('.alternative-cost[data-line-id="'+lineId+'"][data-slot="'+addedSlot+'"]');
        field?.focus({preventScroll:true});
      }
    }
  };
  const task = (alternativeWrites.get(key) || Promise.resolve()).then(save).catch(error => toast(error.message, true));
  alternativeWrites.set(key, task);
  task.finally(() => { if (alternativeWrites.get(key) === task) alternativeWrites.delete(key); });
}

;
/* app.js */
const state = {
  user: null,
  csrfToken: '',
  view: 'home',
  dashboard: null,
  projects: [],
  projectId: null,
  projectData: null,
  currentCatalogItem: null,
  manualAddToEstimate: false,
  manualEditId: null,
  manualLineId: null,
  manualSource: {},
  manualSaving: false,
  appSettings: null,
  suggestions: [],
  suggestionIndex: -1,
  catalogCache: new Map(),
  catalogCategories: [],
  activeSearchQuery: "",
  quickSearchRequest: 0,
  quickSearchTimer: null,
  quickSearchAdding: false,
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

// Remove number-field focus before the browser can interpret a wheel gesture
// as a step. Keep native scrolling (including inside dialogs) and zoom intact.
// Delegation also covers estimate/component rows added after page load.
document.addEventListener("wheel", (event) => {
  const field = event.target;
  if (event.ctrlKey || !event.deltaY) return;
  if (field instanceof HTMLInputElement && field.type === "number"
      && field === document.activeElement) {
    field.blur();
  }
}, { capture: true, passive: true });

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function fmtMoney(value, currency) {
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: currency || state.projectData?.project?.currency || "AUD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value || 0));
}

function fmtNumber(value, digits = 2) {
  return new Intl.NumberFormat("en-AU", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Number(value || 0));
}

function dataStatusLabel(status) {
  return {
    ready: "Material + labour",
    material_only: "Material only",
    labour_only: "Labour only",
    reference_only: "Needs pricing",
  }[status] || "Catalog data";
}

function cleanEstimateTitle(value) {
  return String(value||'').replace(/\(([^()]*)\)/g,(whole,inner)=>/^(?:(?:l|length|qty|quantity)\s*[:=.-]?\s*)?\d+(?:\.\d+)?\s*(?:m|metres?|meters?|ea|pcs|units?|nos?\.?)?$/i.test(inner.trim())?'':whole).replace(/\s+/g,' ').trim();
}

function catalogMappingTick(item) {
  return `<span class="catalog-mapping-tick" data-catalog-mapping-id="${Number(item.id)}" role="img" aria-label="Has a takeoff keyword mapping" title="Has a takeoff keyword mapping"${item.has_takeoff_mapping ? "" : " hidden"}>✓</span>`;
}

function catalogName(item) {
  return escapeHtml(item.display_name || cleanEstimateTitle(item.name)) + (item.specification ? ` <span class="item-spec">${escapeHtml(item.specification)}</span>` : "") + catalogMappingTick(item);
}

let catalogMappingRequest = 0;
async function refreshCatalogMappingTicks() {
  if (!state.user) return;
  // Clear detail and hover entries even when the Catalog tab is closed.
  state.catalogCache.clear();
  if (!document.querySelector('[data-catalog-mapping-id]')) return;
  const request = ++catalogMappingRequest;
  const userId = state.user.id;
  try {
    const result = await api('/api/catalog/mapped-ids');
    if (request !== catalogMappingRequest || state.user?.id !== userId) return;
    const mapped = new Set(result.ids);
    for (const tick of $$('[data-catalog-mapping-id]')) {
      tick.hidden = !mapped.has(Number(tick.dataset.catalogMappingId));
    }
  } catch (_) {
    // Preserve the last known status if a background refresh is interrupted.
  }
}

function componentLabel(component) {
  const description = String(component.description || "");
  const size = String(component.size || "").trim();
  if(!size)return escapeHtml(description);
  const at=description.toLowerCase().indexOf(size.toLowerCase());
  return at<0?`${escapeHtml(description)} <strong class="component-spec">${escapeHtml(size)}</strong>`:
    `${escapeHtml(description.slice(0,at))}<strong class="component-spec">${escapeHtml(description.slice(at,at+size.length))}</strong>${escapeHtml(description.slice(at+size.length))}`;
}

function variantText(item) {
  const count = Number(item.variant_count || 1);
  return count > 1 ? `${count} source records` : "1 source record";
}

function typedQuantity(text) {
  const qty = String(text || "").match(/\b(?:qty|quantity)\s*[:=]?\s*(\d+(?:\.\d+)?)/i)
    || String(text || "").match(/^\s*(\d+(?:\.\d+)?)\s*[x×]\s*/i)
    || String(text || "").match(/[x×]\s*(\d+(?:\.\d+)?)\s*$/i);
  return qty ? Math.max(0, Number(qty[1])) : Number($("#smart-quantity")?.value || 1);
}

async function fetchCatalogItem(itemId) {
  const key = Number(itemId);
  if (state.catalogCache.has(key)) return state.catalogCache.get(key);
  const pending = api(`/api/catalog/${key}`).then((result) => result.item);
  state.catalogCache.set(key, pending);
  try {
    const item = await pending;
    if (state.catalogCache.get(key) === pending) state.catalogCache.set(key, item);
    return item;
  } catch (error) {
    if (state.catalogCache.get(key) === pending) state.catalogCache.delete(key);
    throw error;
  }
}

const pendingApiReads=new Map();
let apiGeneration=0;
async function api(path,options={}){
  const readOnly=['GET','HEAD'].includes((options.method||'GET').toUpperCase());
  const key=readOnly&&!options.signal?`${state.csrfToken}:${apiGeneration}:${path}`:null;
  if(key&&pendingApiReads.has(key))return structuredClone(await pendingApiReads.get(key));
  if(!readOnly)apiGeneration++;
  const estimateMutation=!readOnly && /^\/api\/projects\/\d+(?:\/|$)/.test(path)
    && Number(path.match(/^\/api\/projects\/(\d+)/)?.[1])===state.projectId
    && !/\/(?:presence|revisions|notes|share)(?:\/|$)/.test(path);
  if(estimateMutation&&typeof setEstimateSaveState==='function')setEstimateSaveState('saving');
  state.apiPendingCount=(state.apiPendingCount||0)+1;
  const request=apiRequest(path,options);
  if(key)pendingApiReads.set(key,request);
  try{
    const result=structuredClone(await request);
    if(!readOnly && /^\/api\/(?:projects|teams|users)(?:\/|$)/.test(path) && typeof workspaceState!=='undefined')workspaceState.teamSummaryFetched=0;
    if(!readOnly && state.actionErrorPath===path && typeof $==='function'){const banner=$('#action-error-banner');if(banner?.classList)banner.classList.add('hidden');state.actionErrorPath=null;}
    if(estimateMutation&&typeof setEstimateSaveState==='function'
       && Number(path.match(/^\/api\/projects\/(\d+)/)?.[1])===state.projectId)
      setEstimateSaveState(typeof hasUncommittedProjectSettings==='function'&&hasUncommittedProjectSettings()?'dirty':'saved');
    return result;
  }catch(error){
    if(estimateMutation&&typeof setEstimateSaveState==='function')setEstimateSaveState('error');
    if(!readOnly && !/\/(?:presence|reminders\/read)(?:$|\?)/.test(path)){
      // Persistent message: an automatically caught error must never disappear silently.
      state.actionErrorPath=path;
      const banner=typeof $==='function'?$('#action-error-banner'):null;
      if(banner?.classList){banner.classList.remove('hidden');const message=$('#action-error-text');if(message)message.textContent=`Action not confirmed: ${error.message}`;}
    }
    throw error;
  }finally{
    state.apiPendingCount=Math.max(0,(state.apiPendingCount||1)-1);
    if(key)pendingApiReads.delete(key);
    if(!readOnly)apiGeneration++;
  }
}
async function apiRequest(path, options = {}) {
  const estimateBase = state.projectData;
  const config = { ...options, headers: { ...(options.headers || {}) } };
  config.credentials = 'same-origin';
  config.headers['X-ConEst-Request'] = '1';
  if (state.csrfToken) config.headers['X-CSRF-Token'] = state.csrfToken;
  if (config.body && !(config.body instanceof FormData)) {
    const match=path.match(/^\/api\/projects\/(\d+)(?:\/lines\/(\d+))?$/);
    if(match && ['PATCH','DELETE'].includes(config.method) && config.body.expected_revision===undefined) {
      const record=match[2]?state.projectData?.lines.find(l=>l.id===Number(match[2])):state.projectData?.project;
      if(record && state.projectId===Number(match[1])) config.body={...config.body,expected_revision:record.revision};
    }
    const estimatePath=path.match(/^\/api\/projects\/(\d+)(?:\/|$)/);
    if(estimatePath && Number(estimatePath[1])===state.projectId && estimateBase?.lines && !/\/highlights?$/.test(path) && !/\/lines\/\d+\/highlight$/.test(path) && /^\/api\/projects\/\d+(?:$|\/(?:reorder|manual-items|lines)(?:\/|$))/.test(path)) {
      config.body={...config.body,_known_lines:Object.fromEntries(estimateBase.lines.map(l=>[l.id,l.revision||0])),_known_pricing:['material_markup','labor_rate','labor_hours_markup','overhead_markup','crew_size','hours_per_day','excluded_categories','dc_factor'].map(k=>estimateBase.project[k]??0)};
      state.projectLoadRequest=(state.projectLoadRequest||0)+1;
    }
    // Section changes return complete estimates; invalidate pending loads without
    // supplying line-delta hints, because line revisions do not change here.
    if(estimatePath && Number(estimatePath[1])===state.projectId && /^\/api\/projects\/\d+\/sections\/(?:inclusion|remove)$/.test(path)) {
      state.projectLoadRequest=(state.projectLoadRequest||0)+1;
    }
    config.headers["Content-Type"] = "application/json";
    config.body = JSON.stringify(config.body);
  }
  const readOnly=['GET','HEAD'].includes((config.method||'GET').toUpperCase());
  let response,result;
  // Retry only idempotent reads on short-lived gateway/network failures.
  // A write may already have committed, so POST/PATCH/DELETE are never retried.
  const maxAttempts=readOnly?2:1;
  for(let attempt=0;attempt<maxAttempts;attempt++){
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),readOnly?60000:120000);
    try {
      response=await fetch(path,{...config,signal:config.signal||controller.signal});
      if(readOnly && attempt===0 && [502,503,504].includes(response.status)){
        await new Promise(resolve=>setTimeout(resolve,550));continue;
      }
      const contentType=response.headers.get('content-type')||'';
      if(response.ok&&!contentType.includes('application/json'))throw new Error('The server returned an unexpected response. Refresh or try again shortly.');
      result=contentType.includes('application/json')?await response.json():null;
      break;
    }catch(error){
      if(config.signal?.aborted)throw error;
      const connectionError=error instanceof TypeError||error.name==='AbortError';
      if(connectionError && readOnly && attempt===0){await new Promise(resolve=>setTimeout(resolve,550));continue;}
      if(connectionError)throw new Error(readOnly?'Connection interrupted or the server took too long. Check your connection and try again.':'Connection interrupted while saving. The change may have reached the server. Reload and check before submitting again.');
      if(error instanceof SyntaxError)throw new Error('The server returned an incomplete response. Reload to check the latest saved information.');
      throw error;
    }finally{clearTimeout(timer);}
  }
  if (!response.ok || (result && result.success === false)) {
    if (response.status === 401 && path !== '/api/auth/login') showLogin();
    const fallback=response.status===413?'The server rejected the upload size. Its hosting limit may be lower than the app limit; try a smaller file.':[502,503,504].includes(response.status)?'The server is starting, busy or timed out. Wait briefly and try again.':response.status>=500?'The server returned an error before application details were available. Ask your administrator to check the hosting error log.':`Request failed (${response.status})`;
    const error = new Error(result?.error || result?.message || fallback);
    error.status = response.status;
    throw error;
  }
  return mergeEstimateResponse(result,estimateBase);
}

function mergeEstimateResponse(result,base){
  if(!result?.estimate_delta&&!result?.estimate_order)return result;
  if(!base||base.project.id!==result.project.id)throw new Error('Estimate changed. Reload to see the saved result.');
  const rows=new Map(base.lines.map(line=>[line.id,line]));
  for(const line of result.lines||[])rows.set(line.id,line);
  for(const version of result.line_versions||[])rows.set(version.id,{...rows.get(version.id),...version});
  const lines=result.line_order.map((id,index)=>{const line=rows.get(id);if(!line)throw new Error('Estimate changed. Reload to see the saved result.');return {...line,sort_order:index*10};});
  const merged={...base,...result,lines};
  delete merged.estimate_delta;delete merged.estimate_order;delete merged.line_order;delete merged.line_versions;
  return merged;
}

let toastTimer;
function toast(message, error = false) {
  const element = $("#toast");
  element.textContent = message;
  element.classList.toggle("error", error);
  element.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove("show"), 3500);
}

function setView(name, load = true, remember = true) {
  if (state.user?.must_change_password) name = 'profile';
  if(state.view==='estimate'&&name!=='estimate'&&typeof canLeaveEstimate==='function'&&!canLeaveEstimate())return false;
  if (['users','settings'].includes(name) && state.user?.role !== 'admin') name = 'home';
  if (state.view === 'takeoff' && name !== 'takeoff') resetTakeoff();
  if(state.view !== name) { state.projectLoadRequest=(state.projectLoadRequest||0)+1; state.catalogDetailRequest=(state.catalogDetailRequest||0)+1; }
  state.view = name;
  const profileLink = $(".account-name-link");
  if (name === "profile") profileLink.setAttribute("aria-current", "page");
  else profileLink.removeAttribute("aria-current");
  if(remember && typeof rememberPage==='function') rememberPage(name, name==='takeoff'?null:undefined);
  $$(".nav-button").forEach((button) => button.classList.toggle("active", button.dataset.view === (name === "dedicated-components" ? "catalog" : name)));
  $$(".view").forEach((view) => view.classList.toggle("active", view.id === `${name}-view`));
  const titles = { 'dedicated-components':'Dedicated Components', 'light-prices':'Light Price', home: 'Home', calendar: 'Estimate Calendar', users: 'Manage Users', profile: 'My Profile', estimate: "Build Estimate", takeoff: 'Takeoff', catalog: "Catalog Explorer", imports: "Import Files", settings: "Application Settings" };
  $("#view-title").textContent = titles[name] || "TEC Flow";
  $("#export-button").classList.toggle("hidden", name !== "estimate");
  $("#share-project-button").classList.toggle("hidden", name !== "estimate");
  $("#floating-search-button").classList.toggle("hidden", name !== "estimate");
  syncCategoryToggle();
  $('#project-select').classList.toggle('hidden', name !== 'estimate');
  $('#project-picker-wrap').classList.toggle('hidden', name !== 'estimate');
  $('#light-price-floating-search').classList.toggle('hidden', name !== 'light-prices');
  if(typeof closeProjectPicker==='function')closeProjectPicker();
  $('#delete-project-button').classList.toggle('hidden', name !== 'estimate');
  $('#new-project-button').classList.toggle('hidden', name !== 'estimate' || Boolean(state.user?.must_change_password));
  if (name === 'home') { renderHome(); if (load) loadDashboard(false).catch(error => toast(error.message,true)); }
  if (name === 'calendar') { renderCalendar(); if (load) loadDashboard(false).then(renderCalendar).catch(error => toast(error.message,true)); }
  if (name === 'estimate' && state.projectId) renderEstimateOpportunities(state.projectId, true);
  if (name === 'takeoff' && load) openTakeoffPage();
  if (name === 'profile') renderProfile();
  if (load && name === 'users') loadUsers().catch(error => toast(error.message,true));
  if (load && name === "catalog") loadCatalog().catch(error=>toast(error.message,true));
  if (load && name === "dedicated-components") loadDedicatedComponents().catch(error=>toast(error.message,true));
  if (load && name === "light-prices") loadLightPrices().catch(error=>toast(error.message,true));
  if (load && name === "imports") loadImports().catch(error=>toast(error.message,true));
  if (load && name === "settings") {loadSettings().catch(error=>toast(error.message,true)); if(typeof loadBackups==='function')loadBackups().catch(error=>toast(error.message,true));}
  return true;
}

async function loadDashboard(reloadEstimate = true, initialData = null) {
  const uid=state.user?.id;
  const result = initialData || await api("/api/dashboard");
  if(uid!==state.user?.id)return;
  state.dashboard = result;
  state.projects = result.projects;
  state.catalogCategories = result.catalog?.categories || [];
  renderCatalogCategoryFilter();
  renderProjectSelect();
  $("#category-options").innerHTML = (result.manual_options?.categories || []).map((category) => `<option value="${escapeHtml(category)}">`).join("");
  if (!state.projects.some((project) => project.id === state.projectId && project.can_view)) {
    // Do not discard an unsaved draft because an asynchronous dashboard changed.
    if(!hasUncommittedProjectSettings()){state.projectId = null;state.projectData=null;renderProject();}
  } else if(state.projectId && !state.projectData && reloadEstimate) await loadProject(state.projectId);
  else if(!state.projectId){state.projectData = null;renderProject();}
  if(state.view==='home')renderHome();
}

function renderCatalogCategoryFilter() {
  const select = $("#catalog-category");
  if (!select) return;
  const current = select.value;
  select.innerHTML = `<option value="">All categories</option>` + state.catalogCategories
    .map((category) => `<option value="${escapeHtml(category.name)}">${escapeHtml(category.name)} (${Number(category.count).toLocaleString()})</option>`)
    .join("");
  if ([...select.options].some((option) => option.value === current)) select.value = current;
}

function renderProjectSelect() {
  const select = $("#project-select");
  const editable = state.projects.filter(project => project.can_view);
  select.innerHTML = '<option value="">Choose a project</option>' + editable.map((project) => `<option value="${project.id}">${escapeHtml(project.name)}</option>`).join('');
  select.disabled = !editable.length;
  if (state.projectId) select.value = String(state.projectId);
  if(typeof renderProjectPicker==='function')renderProjectPicker();
}

async function loadProject(projectId, {force=false}={}) {
  const requested=Number(projectId)||null;
  if(state.projectData?.project?.id===requested && !force && typeof hasUncommittedProjectSettings==='function' && hasUncommittedProjectSettings())return state.projectData;
  if(requested!==state.projectId || force){
    if(typeof canLeaveEstimate==='function'&&!canLeaveEstimate()){
      renderProjectSelect();
      if(typeof rememberPage==='function')rememberPage('estimate',state.projectId,true);
      return false;
    }
  }
  const request=state.projectLoadRequest=(state.projectLoadRequest||0)+1;
  if (!projectId) { state.projectId = null; state.projectData = null; renderProject(); if(typeof setEstimateSaveState==='function')setEstimateSaveState('idle'); if(typeof rememberPage==='function')rememberPage('estimate'); return; }
  const result = await api(`/api/projects/${projectId}`);
  if(typeof hasUncommittedProjectSettings==='function'&&hasUncommittedProjectSettings() && state.projectId===requested)return false;
  // A read can start while a write is pending and return its older snapshot
  // after the write commits. Never replace a newer same-project response.
  const stale=()=>request!==state.projectLoadRequest || (
    state.projectId===Number(projectId) && state.projectData?.project?.id===Number(projectId) &&
    Number(result.project.revision)<Number(state.projectData.project.revision));
  if(stale())return false;
  await reviewOpenedProject(result.project);
  if(stale())return false;
  state.projectId = Number(projectId);
  state.projectData = result;
  renderProjectSelect();
  renderProject();
  if(typeof setEstimateSaveState==='function')setEstimateSaveState('saved');
  if(state.view==='estimate' && typeof rememberPage==='function') rememberPage('estimate');
  return result;
}

function percentageInput(fraction) {
  return Number((Number(fraction ?? 0) * 100).toPrecision(15));
}

function renderProject() {
  $("#share-project-button").disabled=!state.projectData?.project.can_manage;
  $$("#estimate-view input, #estimate-view textarea, #estimate-view select, #estimate-view button").forEach(field=>field.disabled=false);
  const available = Boolean(state.projectData);
  for (const selector of ["#delete-project-button", "#export-button", "#floating-search-button", "#manual-item-button", "#toggle-project-settings"]) $(selector).disabled = !available;
  $$("#project-settings-form input, #project-settings-form button, #smart-search-form input, #smart-search-form button").forEach((field) => { field.disabled = !available; });
  $("#empty-estimate-title").textContent = available ? "Your estimate is empty" : "Create a project to begin";
  $("#empty-estimate-description").textContent = available ? "Search above, or use the search button at the lower right to keep adding items." : "Use New Project at the top. Your saved catalog is ready to reuse.";
  const data = state.projectData || {
    project: {}, lines: [], scope_summary: [], totals: { material:0, hours:0, labor:0, quoted:0 },
  };
  const { project, totals, lines } = data;
  const comparisonPanel = $('#estimate-alternative-comparison');
  comparisonPanel.innerHTML = projectComparison(totals, project.currency) +
    projectComparison(data.optional_totals || {}, project.currency, 'Optional costs · excluded from the included quote', 'Optional lighting alternatives');
  comparisonPanel.hidden = !comparisonPanel.innerHTML;
  $("#metric-material").textContent = fmtMoney(totals.material, project.currency);
  $("#metric-hours").textContent = `${fmtNumber(totals.hours)} hrs`;
  if(typeof updateEstimateExtras==='function')updateEstimateExtras(data);
  $("#metric-labour").textContent = fmtMoney(totals.labor, project.currency);
  $("#metric-quoted").textContent = fmtMoney(totals.quoted, project.currency);
  $("#quoted-factor-note").textContent = project.dc_factor
    ? `Includes ${fmtMoney(totals.dc_amount, project.currency)} D&C after final mark-up`
    : "After final mark-up · D&C Factor 0%";
  const optionalCost=lines.filter(line=>line.included_in_total===false)
    .reduce((sum,line)=>sum+Number(line.quoted_total||0),0);
  $("#estimate-included-total").textContent=fmtMoney(totals.quoted,project.currency);
  $("#estimate-optional-total").textContent=fmtMoney(optionalCost,project.currency);
  $("#estimate-line-count").textContent = `${lines.length} assembl${lines.length === 1 ? "y" : "ies"}`;
  $("#project-name").value = project.name || "";
  $("#project-currency").value = project.currency || "AUD";
  $("#project-hours-markup").value=Number(project.labor_hours_markup||0)*100;
  $("#project-material-markup").value = Number(project.material_markup || 0) * 100;
  $("#project-labour-rate").value = Number(project.labor_rate || 0);
  $("#project-dc-factor").value = percentageInput(project.dc_factor);
  $("#project-overhead-markup").value = Number(project.overhead_markup || 0) * 100;
  $("#empty-estimate").classList.toggle("hidden", lines.length > 0);
  $('#delete-project-button').disabled = !available || !project.can_delete;
  renderGroupedEstimate(lines);
  renderEstimateBrief(project);
  renderScopeBreakdown(data);
  if(typeof renderCollaboration==='function')renderCollaboration();
  if(project.id) refreshNoteBadge(project.id).catch(()=>{});
  if(available && !project.can_edit) {
    $$('#estimate-view input, #estimate-view textarea, #estimate-view select, #estimate-view button').forEach(field=>field.disabled=true);
    $$('#estimate-view [data-revisions], #estimate-view [data-project-brief], #estimate-view [data-project-notes], #estimate-view [data-refresh-estimate], #estimate-view .toggle-details, #estimate-view .toggle-scope, #toggle-all-categories, #find-estimate-button, #estimate-find-input, #estimate-view [data-copy-project], #toggle-project-settings').forEach(field=>field.disabled=false);
    $('#floating-search-button').disabled=true;
  }
  renderEstimateOpportunities(project.id);
}

function showCategorySuggestions(field,showAll=false){
  const query=field.value.trim().toLowerCase();
  const categories=[...new Set([...(state.dashboard?.manual_options?.categories||[]),...(state.catalogCategories||[]).map(c=>c.name),...(state.projectData?.lines||[]).map(estimateSectionName)].filter(Boolean))];
  const matches=categories.sort((a,b)=>{const am=!showAll&&query&&a.toLowerCase().includes(query),bm=!showAll&&query&&b.toLowerCase().includes(query);return Number(bm)-Number(am)||a.localeCompare(b);});
  const box=field.parentElement.querySelector('.category-suggestions');
  box.innerHTML=matches.map(c=>`<button class="category-choice" type="button" data-category="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join('');
  box.classList.toggle('hidden',!matches.length);
}

function renderScopeBreakdown(data) {
  const summary = (state.summaryMode==='work'?data.work_summary:data.scope_summary) || [];
  function summaryRow(row,child=false){return `<tr class="${child?'scope-subcategory':''} ${row.included===false?'scope-summary-excluded':''}"><td>${escapeHtml(row.category)}${row.included===false&&!child?'<small class="scope-excluded-label">Optional cost</small>':''}</td><td>${child?'':row.assemblies}</td><td>${fmtMoney(row.material)}${alternativeAmounts(row,'material',row.material,data.project.currency)}</td><td>${fmtNumber(row.hours)} hrs</td><td>${fmtMoney(row.labor)}</td><td><strong>${fmtMoney(row.quoted)}${alternativeAmounts(row,'quoted',row.quoted,data.project.currency)}</strong></td></tr>`;}
  $('#scope-breakdown-rows').innerHTML=summary.length?summary.map(row=>summaryRow(row)+(row.subcategories||[]).map(child=>summaryRow(child,true)).join('')).join(''):'<tr><td colspan="6" class="scope-empty">Add estimate items to see the breakdown.</td></tr>';
  const totals = data.totals;
  const optionalLines=data.lines.filter(l=>l.included_in_total===false);
  const optionalSum=(key)=>optionalLines.reduce((sum,line)=>sum+Number(line[key]||0),0);
  $("#scope-breakdown-total").innerHTML = `<tr><td>INCLUDED QUOTED TOTAL</td><td>${data.totals.included_line_count??data.lines.length}</td><td>${fmtMoney(totals.material)}${alternativeAmounts(totals,'material',totals.material,data.project.currency)}</td><td>${fmtNumber(totals.hours)} hrs</td><td>${fmtMoney(totals.labor)}</td><td>${fmtMoney(totals.quoted)}${alternativeAmounts(totals,'quoted',totals.quoted,data.project.currency)}</td></tr><tr class="scope-optional-row"><td>OPTIONAL COSTS (excluded)</td><td>${optionalLines.length}</td><td>${fmtMoney(optionalSum('total_material'))}${alternativeAmounts(data.optional_totals||{},'material',optionalSum('total_material'),data.project.currency)}</td><td>${fmtNumber(optionalSum('total_hours'))} hrs</td><td>${fmtMoney(optionalSum('total_labor'))}</td><td>${fmtMoney(optionalSum('quoted_total'))}${alternativeAmounts(data.optional_totals||{},'quoted',optionalSum('quoted_total'),data.project.currency)}</td></tr>`;
}

async function deleteCurrentProject() {
  const current = state.projectData;
  if (!current) return;
  const id = current.project.id;
  if (!confirm(`Delete “${current.project.name}” and its ${current.lines.length} estimate lines? Catalog items will stay available.`)) return;
  $("#delete-project-button").disabled = true;
  $("#project-select").disabled = true;
  try {
    await api(`/api/projects/${id}`, { method: "DELETE", body: {} });
    state.projectId = null;
    state.projectData = null;
    hideSmartSuggestions();
    $("#search-results").classList.add("hidden");
    renderProject();
    await loadDashboard(false);
    toast("Project deleted");
  } finally {
    $("#delete-project-button").disabled = !state.projectData;
    $("#project-select").disabled = !state.projects.length;
  }
}

async function updateLineCategory(lineId, value) {
  const result = await api(`/api/projects/${state.projectId}/lines/${lineId}`, { method:"PATCH", body:{ category_snapshot:value.trim() || "Other" } });
  if(result.project.id!==state.projectId || Number(result.project.revision)<Number(state.projectData?.project?.revision))return;
  state.projectData = result;
  renderProject();
  toast("Category and scope breakdown updated");
}

function openQuickSearch() {
  if (!state.projectId) return;
  $("#quick-search-project").textContent = state.projectData.project.name;
  $("#quick-search-status").textContent = "";
  $("#quick-search-dialog").showModal();
  $("#quick-search-input").focus();
  runQuickSearch().catch((error) => { $("#quick-search-status").textContent = error.message; });
}

async function runQuickSearch(more=false) {
  clearTimeout(state.quickSearchTimer);
  const request = ++state.quickSearchRequest;
  const query = $("#quick-search-input").value.trim();
  const box = $("#quick-search-results");
  if (!query) { box.innerHTML = `<p class="helper-text">Type an item title to find it.</p>`; return; }
  const offset=more?box.querySelectorAll(".quick-search-result").length:0;
  if(!more)box.innerHTML = `<p class="helper-text">Searching…</p>`;
  const result = await api(`/api/catalog/search?q=${encodeURIComponent(query)}&limit=30&recent_first=1&offset=${offset}`);
  if (request !== state.quickSearchRequest) return;
  const html = result.results.length ? result.results.map((item) => `<article class="quick-search-result"><div><strong>${catalogName(item)}</strong><small>${escapeHtml(item.category)} · ${escapeHtml(workTypeLabel(item.pricing_work_type || item.work_type))} / ${escapeHtml(item.base_uom || "EA")}</small><small>Material ${fmtMoney(item.unit_material)} · Labour ${catalogLaborLabel(item)}</small></div><div>${ratingStamp(item)}<button class="button primary small quick-add" type="button" data-id="${item.id}" data-name="${escapeHtml(item.name)}" data-unit="${escapeHtml(item.base_uom || "EA")}">Add</button><button class="text-button quick-edit-add" type="button" data-id="${item.id}">Edit & add</button></div></article>`).join("") : `<p class="helper-text">No matching item. Try another search or add a manual item.</p>`;
  box.querySelector(".quick-search-more")?.remove();if(more)box.insertAdjacentHTML("beforeend",html);else box.innerHTML=html;
  if(result.has_more)box.insertAdjacentHTML("beforeend",`<button type="button" class="button secondary quick-search-more">Show more matches (${offset+result.results.length} of ${result.total})</button>`);
}

async function addQuickResult(button) {
  if (state.quickSearchAdding) return;
  if (!$("#quick-search-form").reportValidity()) return;
  const quantity = Number($("#quick-search-quantity").value);
  state.quickSearchAdding = true;
  button.disabled = true;
  try {
    await addCatalogItem(button.dataset.id, $("#quick-search-input").value, quantity);
    $("#quick-search-status").textContent = `Added ${fmtNumber(quantity)} ${button.dataset.unit} · ${button.dataset.name}`;
  } finally { state.quickSearchAdding = false; button.disabled = false; }
}

function renderEstimateLine(line) {
  const category = line.category_snapshot || "Other";
  const expanded = estimateViewState.expanded.has(line.id);
  const details = (expanded ? (line.components || []) : []).map((component) => `
    <tr class="detail-row hidden-row" data-parent="${line.id}" data-component-id="${component.id}">
      <td class="assembly-cell"><span class="drag-handle" draggable="true" data-drag-kind="component" data-line-id="${line.id}" data-component-id="${component.id}" title="Drag component">⠿</span><button class="component-copy-live" data-line-id="${line.id}" data-component-id="${component.id}" title="Copy component below" aria-label="Copy component">+</button>${componentLabel(component)}${component.fixed_quantity?'<small class="fixed-quantity-note">Fixed total quantity</small>':''}</td>
      <td>${fmtNumber(component.scaled_quantity)} ${escapeHtml(component.uom || "")}</td>
      <td>${component.is_supply_allowance?fmtMoney(component.unit_material):"—"}</td><td>${component.is_supply_allowance?"—":fmtMoney(component.unit_material)}</td>
      <td>${fmtMoney(component.total_material)}</td>
      <td>${componentLaborLabel(component)}</td>
      <td>${fmtNumber(component.total_hours)}</td>
      <td>${fmtMoney(component.total_labor)}</td>
      <td>${fmtMoney(component.grand_total)}</td>
      <td>—</td><td><button type="button" class="component-remove-live delete-line-component" data-line-id="${line.id}" data-component-id="${component.id}" aria-label="Remove component from this estimate" title="Remove from this estimate only">×</button></td>
    </tr>`).join("");
  return `
    <tr class="assembly-row ${estimateLineHighlightLevel(line.id)===1?'catalog-highlight-yellow':estimateLineHighlightLevel(line.id)===2?'catalog-highlight-red':''}" data-line-id="${line.id}">
      <td class="assembly-cell"><div class="assembly-title">
        <div class="catalog-row-controls"><button class="toggle-details" data-line-id="${line.id}" type="button" aria-label="${expanded ? 'Collapse' : 'Expand'} component details" title="${expanded ? 'Collapse' : 'Expand'} component details" aria-expanded="${expanded}">${expanded ? '▼' : '▲'}</button><button type="button" class="catalog-highlight-toggle" data-line-id="${line.id}" aria-label="${estimateHighlightTitle(estimateLineHighlightLevel(line.id))}" aria-pressed="${estimateLineHighlighted(line.id)}" data-highlight-level="${estimateLineHighlightLevel(line.id)}" title="${estimateHighlightTitle(estimateLineHighlightLevel(line.id))}"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m14 3 7 7-9 9-7-7zM5 12l-2 6 3 3 6-2M2 22h12"/></svg></button>${line.has_supply_allowance?alternativeButton(line):''}</div>
        <div class="assembly-copy">
          <div class="line-heading-grid">
            <div class="line-name-field"><div class="assembly-name-row"><span class="drag-handle" draggable="true" data-drag-kind="line" data-line-id="${line.id}" title="Drag item within this category">⠿</span><textarea class="line-estimate-name" data-line-id="${line.id}" rows="1" maxlength="500" aria-label="Estimate item name">${escapeHtml(line.display_name || cleanEstimateTitle(line.name_snapshot))}</textarea></div>
            ${lightingCategories.has(estimateSectionName(line))?`<label class="compact-light-reference"><span>Ref.</span><input class="line-light-reference" data-line-id="${line.id}" type="text" maxlength="120" value="${escapeHtml(line.reference_name||'')}" placeholder="Light ref." aria-label="Project-only light reference" title="Project-only lighting reference (for example D1 or EX1). Not saved to the shared catalogue."></label>`:''}<label class="line-remarks-field"><span>Remarks</span><textarea class="line-remarks" data-line-id="${line.id}" rows="1" maxlength="2000" placeholder="Add a note…" aria-label="Remarks for ${escapeHtml(line.name_snapshot)}">${escapeHtml(line.notes||'')}</textarea></label></div>
            <div class="line-category-field"><label class="line-category-label">Category<div class="category-editor" data-value="${escapeHtml(category)}"><textarea class="line-category" data-line-id="${line.id}" rows="1" maxlength="120" aria-label="Scope or category for ${escapeHtml(line.name_snapshot)}" title="Choose or type a category; saves when you leave this field">${escapeHtml(category)}</textarea><div class="category-suggestions hidden" aria-label="Suggested categories"></div></div></label>
            <div class="assembly-actions"><button class="text-button edit-estimate-line" data-line-id="${line.id}" title="Edit item and components">Edit item</button><button class="text-button copy-estimate-line" data-line-id="${line.id}">Copy item</button><span class="line-detail-count">${line.components.length} components</span></div></div>
          </div>
          ${alternativeEditor(line)}
        </div></div></td>
      <td class="line-quantity-cell"><input class="line-quantity"  data-line-id="${line.id}" type="number" min="0" step="any" value="${Number(line.quantity)}" aria-label="Estimate quantity"><small class="line-unit">${escapeHtml(line.uom || "EA")}</small>${line.has_supply_allowance&&!Object.keys(line.alternative_supply_costs||{}).length?supplyInput(line):''}</td>
      <td>${fmtMoney(line.unit_supply_material)}</td><td>${fmtMoney(line.unit_installation_material)}</td><td>${fmtMoney(line.total_material)}${alternativeAmounts(line,'material',line.total_material,state.projectData?.project?.currency)}</td>
      <td>${catalogLaborLabel(line)}</td><td>${fmtNumber(line.total_hours)}</td>
      <td>${fmtMoney(line.total_labor)}</td><td>${fmtMoney(line.direct_total)}</td>
      <td class="money-positive">${fmtMoney(line.quoted_total)}${alternativeAmounts(line,'quoted',line.quoted_total,state.projectData?.project?.currency)}</td>
      <td><button class="delete-line" data-line-id="${line.id}" aria-label="Remove line">×</button></td>
    </tr>${details}`;
}

let suggestionTimer;
let suggestionRequestId = 0;

function hideSmartSuggestions() {
  const box = $("#smart-search-suggestions");
  if (!box) return;
  box.classList.add("hidden");
  box.innerHTML = "";
  state.suggestions = [];
  state.suggestionIndex = -1;
  $("#smart-search-input")?.setAttribute("aria-expanded", "false");
}

function renderSmartSuggestions(items) {
  const box = $("#smart-search-suggestions");
  const input = $("#smart-search-input");
  state.suggestions = items;
  state.suggestionIndex = -1;
  if (!items.length) {
    box.innerHTML = `<div class="suggestion-empty">No close catalog suggestion yet. Keep typing or press Find.</div>`;
    box.classList.remove("hidden");
    input.setAttribute("aria-expanded", "true");
    return;
  }
  box.innerHTML = items.map((item, index) => `
    <div class="suggestion-entry"><button class="suggestion-item catalog-peek" type="button" role="option" aria-selected="false" data-index="${index}" data-catalog-preview="${item.id}">
      <span class="suggestion-copy"><strong>${catalogName(item)}</strong><small>${escapeHtml(item.category || "Other")} · ${escapeHtml(workTypeLabel(item.pricing_work_type || item.work_type))} / ${escapeHtml(item.base_uom || "EA")}</small></span>
      ${ratingStamp(item)}<span class="suggestion-meta"><em class="data-status ${escapeHtml(item.data_status)}">${(item.pricing_label || dataStatusLabel(item.data_status))}</em>${fmtMoney(item.unit_material)} · ${catalogLaborLabel(item)}</span>
    </button><button type="button" class="button primary small suggestion-quick-add" data-quick-add="${Number(item.id)}" aria-label="Add ${escapeHtml(item.display_name || item.name)} directly to estimate" ${state.projectData?.project?.can_edit?'':'disabled'}>+ Add</button></div>`).join("");
  box.classList.remove("hidden");
  input.setAttribute("aria-expanded", "true");
}

function setSuggestionIndex(index) {
  const buttons = $$("#smart-search-suggestions .suggestion-item");
  if (!buttons.length) return;
  state.suggestionIndex = (index + buttons.length) % buttons.length;
  buttons.forEach((button, buttonIndex) => {
    const active = buttonIndex === state.suggestionIndex;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", active ? "true" : "false");
    if (active) button.scrollIntoView({ block: "nearest" });
  });
}

let suggestionLoading=false,suggestionQuery="";
async function loadSmartSuggestions(more=false) {
  if(more&&suggestionLoading)return;
  const input = $("#smart-search-input");
  const text = input.value.trim();
  if (text.length < 2) {
    hideSmartSuggestions();
    return;
  }
  if(more&&suggestionQuery!==text)more=false;
  suggestionLoading=true;
  const requestId = ++suggestionRequestId;
  const query = text
    .replace(/\b(?:qty|quantity)\s*[:=]?\s*\d+(?:\.\d+)?\b/ig, " ")
    .replace(/^\s*\d+(?:\.\d+)?\s*[x×]\s*/i, "")
    .trim() || text;
  try {
    const result = await api(`/api/catalog/search?q=${encodeURIComponent(query)}&limit=30&recent_first=1&offset=${more?state.suggestions.length:0}`);
    if (requestId !== suggestionRequestId || input.value.trim() !== text) return;
    suggestionQuery=text;
    const box=$('#smart-search-suggestions'),scroll=box.scrollTop;
    renderSmartSuggestions(more?[...state.suggestions,...(result.results||[])]:result.results||[]);
    box.insertAdjacentHTML('afterbegin',`<div class="suggestion-count" role="status">${result.total} matching items · ${state.suggestions.length} shown${result.has_more?' · Scroll for more':''}</div>`);
    if(result.has_more)box.insertAdjacentHTML('beforeend',`<button type="button" class="suggestion-more button secondary">Show more matches (${state.suggestions.length} of ${result.total})</button>`);
    if(more)box.scrollTop=scroll;
  } catch (_) {
    if (requestId === suggestionRequestId) hideSmartSuggestions();
  } finally {if(requestId===suggestionRequestId)suggestionLoading=false;}
}

let smartResultVersion=0;
function clearSmartSearch() {
  smartResultVersion++;
  suggestionRequestId++;
  clearTimeout(suggestionTimer);
  state.activeSearchQuery='';
  const box=$('#search-results');
  box.innerHTML='';box.classList.add('hidden');
  hideSmartSuggestions();
}
function queueSmartSuggestions() {
  if (!$('#smart-search-input').value.trim()) {clearSmartSearch();return;}

  clearTimeout(suggestionTimer);
  suggestionTimer = setTimeout(() => loadSmartSuggestions(), 180);
}

async function chooseSmartSuggestion(index) {
  const item = state.suggestions[index];
  if (!item) return;
  const selectionVersion=++smartResultVersion;
  const original = $("#smart-search-input").value.trim();
  const quantity = typedQuantity(original);
  $("#smart-quantity").value = quantity;
  $("#smart-search-input").value = item.display_name || cleanEstimateTitle(item.name);
  hideSmartSuggestions();
  state.activeSearchQuery = original || item.name;
  const box = $("#search-results");
  box.classList.remove("hidden");
  box.innerHTML = "<p class='helper-text'>Opening the selected catalog…</p>";
  try {
    const detail = await fetchCatalogItem(item.id);
    if(selectionVersion!==smartResultVersion)return;
    renderSelectedCatalog(detail, state.activeSearchQuery);
  } catch (error) {
    if(selectionVersion!==smartResultVersion)return;
    box.innerHTML = `<p class="helper-text">${escapeHtml(error.message)}</p>`;
  }
}

function compactComponentTable(item, maxRows = 8) {
  const components = item.components || [];
  const rows = components.slice(0, maxRows).map((component) => `
    <tr><td>${componentLabel(component)}${component.fixed_quantity?'<small class="fixed-quantity-note">Fixed total quantity</small>':''}</td><td>${fmtNumber(component.quantity_per_unit, 4)} ${escapeHtml(component.uom || "")}</td><td>${fmtMoney(component.unit_material)}</td><td>${componentLaborLabel(component)}</td></tr>`).join("");
  const more = components.length > maxRows ? `<p class="preview-more">+ ${components.length - maxRows} more component rows</p>` : "";
  return `<div class="component-preview-wrap"><table class="component-preview-table"><thead><tr><th>Contained detail</th><th>Qty / 1</th><th>Unit material</th><th>Labour / unit</th></tr></thead><tbody>${rows}</tbody></table>${more}</div>`;
}

function renderSelectedCatalog(item, query) {
  const box = $("#search-results");
  const versions = Number(item.variant_count || 1);
  box.innerHTML = `
    <div class="selection-banner"><strong>Ready to add</strong><span>Check the quantity and allowances below.</span></div>
    <article class="search-result selected-result catalog-peek" data-catalog-preview="${item.id}">
      <div class="search-result-main"><div><h3>${catalogName(item)}</h3><p>${escapeHtml(item.category || "Other")} · ${escapeHtml(workTypeLabel(item.pricing_work_type || item.work_type))} / ${escapeHtml(item.base_uom || "EA")}</p><div class="result-tags"><span class="data-status ${escapeHtml(item.data_status)}">${(item.pricing_label || dataStatusLabel(item.data_status))}</span><span>${versions > 1 ? `${versions} source records` : "Saved item"}</span><span>${(item.components || []).length} components</span></div></div></div>
      <div class="result-cost">${ratingStamp(item)}<span>Material / unit<strong>${fmtMoney(item.unit_material)}</strong></span><span>Labour / unit<strong>${catalogLaborLabel(item)}</strong></span><button class="button secondary search-delete-item" type="button" data-id="${item.id}">Delete</button><button class="button secondary edit-add-result" data-id="${item.id}">Edit & add</button><button class="button primary add-result" data-id="${item.id}" data-query="${escapeHtml(query)}">Add to estimate</button></div>
    </article>
    ${compactComponentTable(item, 10)}
    ${versions > 1 ? `<div class="variant-callout"><span>${versions} source records are available for this item. Identical allowances appear once.</span><button class="text-button compare-variants" data-id="${item.id}" data-query="${escapeHtml(item.name)}">View details</button></div>` : ""}`;
}

async function runSmartSearch() {
  const text = $("#smart-search-input").value.trim();
  if (!text) {clearSmartSearch();return;}
  const requestVersion=++smartResultVersion;
  state.activeSearchQuery = text;
  hideSmartSuggestions();
  const box = $("#search-results");
  box.classList.remove("hidden");
  box.innerHTML = "<p class='helper-text'>Searching item titles…</p>";
  try {
    const result = await api("/api/catalog/match", { method: "POST", body: { text } });
    if(requestVersion!==smartResultVersion)return;
    $("#smart-quantity").value = result.quantity;
    renderSearchResults(result);
  } catch (error) {
    if(requestVersion!==smartResultVersion)return;
    box.innerHTML = `<p class="helper-text">${escapeHtml(error.message)}</p>`;
  }
}

function renderSearchResults(result) {
  const box = $("#search-results");
  if (!result.candidates.length) {
    box.innerHTML = `<div class="empty-state"><h3>No reliable catalog match</h3><p>Try a product name, size or shorter description, or create a manual item.</p></div>`;
    return;
  }
  box.innerHTML = `<p class="helper-text">Interpreted as <strong>${escapeHtml(result.query)}</strong>, quantity <strong>${fmtNumber(result.quantity)}</strong>. Match confidence: ${escapeHtml(result.confidence)}. Select an item to review its components.</p>` + result.candidates.map((item, index) => `
    <article class="search-result catalog-peek" data-catalog-preview="${item.id}">
      <div class="search-result-main"><div><h3>${catalogName(item)}${index === 0 ? ` <em class="recommended-tag">Recommended</em>` : ""}</h3><p>${escapeHtml(item.category || "Other")} · ${escapeHtml(workTypeLabel(item.pricing_work_type || item.work_type))} / ${escapeHtml(item.base_uom || "EA")}</p><div class="result-tags"><span class="data-status ${escapeHtml(item.data_status)}">${(item.pricing_label || dataStatusLabel(item.data_status))}</span><span>${variantText(item)}</span><span>${Number(item.component_count || 0)} components</span></div></div></div>
      <div class="result-cost">${ratingStamp(item)}<span>Material / unit<strong>${fmtMoney(item.unit_material)}</strong></span><span>Labour / unit<strong>${catalogLaborLabel(item)}</strong></span>${Number(item.variant_count || 1) > 1 ? `<button class="button tertiary small compare-variants" data-id="${item.id}" data-query="${escapeHtml(item.name)}">Versions</button>` : ""}<button class="button secondary search-delete-item" type="button" data-id="${item.id}">Delete</button><button class="button secondary edit-add-result" data-id="${item.id}">Edit & add</button><button class="button primary add-result" data-id="${item.id}" data-query="${escapeHtml(result.original)}">Add</button></div>
    </article>`).join("");
}

async function addCatalogItem(itemId, query = "", quantity = null) {
  if (!state.projectId) throw new Error("Create a project first");
  const qty = quantity ?? Number($("#smart-quantity").value || 1);
  const result = await api(`/api/projects/${state.projectId}/lines`, {
    method: "POST",
    body: { catalog_item_id: Number(itemId), quantity: qty, query },
  });
  if(result.project.id!==state.projectId || Number(result.project.revision)<Number(state.projectData?.project?.revision))return;
  state.projectData = result;
  renderProject();
  $("#search-results").classList.add("hidden");
  $("#smart-quantity").value="1";
  $("#quick-search-quantity").value="1";
  toast("Assembly added with all component rows");
}

async function updateLineQuantity(lineId, value) {
  const quantity = Number(value);
  if (!Number.isFinite(quantity) || quantity < 0) { toast("Quantity must be zero or greater", true); renderProject(); return; }
  const result = await api(`/api/projects/${state.projectId}/lines/${lineId}`, { method: "PATCH", body: { quantity } });
  if(result.project.id!==state.projectId || Number(result.project.revision)<Number(state.projectData?.project?.revision))return;
  state.projectData = result;
  renderProject();
}

async function removeLine(lineId) {
  const result = await api(`/api/projects/${state.projectId}/lines/${lineId}`, { method: "DELETE", body: {} });
  if(result.project.id!==state.projectId || Number(result.project.revision)<Number(state.projectData?.project?.revision))return;
  state.projectData = result;
  renderProject();
  toast("Assembly removed");
}

let projectSettingsTimer=null,projectSettingsBusy=false,projectSettingsQueued=false,projectSettingsOwner=null,projectSettingsSaveFailed=false,projectSettingsEpoch=0;
function hasUncommittedProjectSettings(){
 return !!(projectSettingsQueued||projectSettingsBusy||projectSettingsSaveFailed);
}
function resetProjectSettingsDraft(){
 clearTimeout(projectSettingsTimer);projectSettingsQueued=false;projectSettingsSaveFailed=false;projectSettingsOwner=null;
 document.getElementById('estimate-save-alert')?.classList.add('hidden');
 if(state.projectData){renderProject();setEstimateSaveState('saved');}
}
function canLeaveEstimate(){
 if(projectSettingsBusy){toast('An estimate save is still running. Check its result before leaving.',true);return false;}
 if(!hasUncommittedProjectSettings())return true;
 if(!confirm('This estimate has changes that are not confirmed saved. Discard these changes?'))return false;
 resetProjectSettingsDraft();return true;
}
function showSettingsSaveError(message){
 const alert=document.getElementById('estimate-save-alert');if(!alert)return;
 alert.classList.remove('hidden');$('#estimate-save-alert-message').textContent=message;
}
function queueProjectSettings(){
 if(!state.projectData?.project.can_edit)return;
 projectSettingsOwner=state.projectId;projectSettingsQueued=true;projectSettingsEpoch++;
 $('#project-autosave-status').textContent=projectSettingsSaveFailed?'Save failed — review and retry':'Unsaved changes…';
 if(typeof setEstimateSaveState==='function')setEstimateSaveState(projectSettingsSaveFailed?'error':'dirty');
 clearTimeout(projectSettingsTimer);
 if(!projectSettingsSaveFailed)projectSettingsTimer=setTimeout(()=>saveProjectSettings().catch(error=>toast(error.message,true)),650);
}
async function saveProjectSettings(event) {
 event?.preventDefault();clearTimeout(projectSettingsTimer);
 if(projectSettingsBusy){return;}
 if(!state.projectId||!state.projectData?.project.can_edit)return;
 if(projectSettingsOwner&&projectSettingsOwner!==state.projectId){projectSettingsQueued=false;projectSettingsOwner=null;return;}
 if(!$('#project-settings-form').checkValidity()){$('#project-autosave-status').textContent='Enter valid values to save';if(typeof setEstimateSaveState==='function')setEstimateSaveState('dirty');return;}
 const pid=state.projectId;
  const payload = {
    name: $("#project-name").value,
    currency: $("#project-currency").value,
    labor_hours_markup: Number($("#project-hours-markup").value || 0) / 100,
    material_markup: Number($("#project-material-markup").value || 0) / 100,
    labor_rate: Number($("#project-labour-rate").value || 0),
    dc_factor: Number($("#project-dc-factor").value || 0) / 100,
    overhead_markup: Number($("#project-overhead-markup").value || 0) / 100,
    hours_per_day: Number($("#project-hours-per-day").value || 8),
    crew_size: Number($("#project-crew-size").value || 2),
  };

 payload.expected_revision=state.projectData.project.revision;
 const savedEpoch=projectSettingsEpoch;
 projectSettingsBusy=true;projectSettingsQueued=false;
 $('#project-autosave-status').textContent='Saving…';
 if(typeof setEstimateSaveState==='function')setEstimateSaveState('saving');
 try{
  const result=await api(`/api/projects/${pid}`,{method:'PATCH',body:payload});
  if(state.projectId!==pid)return;
  // Preserve every keystroke made after the request started, even if an input
  // event or another response arrives while the server is processing this save.
  const pending=projectSettingsQueued||projectSettingsEpoch!==savedEpoch;
  const draft=pending?Object.fromEntries([...$('#project-settings-form').querySelectorAll('input,textarea')].map(f=>[f.id,f.value])):null;
  projectSettingsSaveFailed=false;
  state.projectData=result;renderProject();
  if(draft){for(const [id,value] of Object.entries(draft))$('#'+id).value=value;projectSettingsQueued=true;}
  document.getElementById('estimate-save-alert')?.classList.add('hidden');
  const i=state.projects.findIndex(p=>p.id===pid);if(i>=0)state.projects[i]={...state.projects[i],...result.project,totals:result.totals};
  $('#project-autosave-status').textContent=projectSettingsQueued?'Saving latest changes…':'Saved · totals updated';
  if(typeof setEstimateSaveState==='function')setEstimateSaveState(projectSettingsQueued?'dirty':'saved');
 }catch(error){
  projectSettingsSaveFailed=true;projectSettingsQueued=true;
  $('#project-autosave-status').textContent='Not saved — '+error.message;
  if(typeof setEstimateSaveState==='function')setEstimateSaveState('error');
  showSettingsSaveError('Estimate settings not confirmed saved: '+error.message+' Keep this page open, check the latest revision if the connection failed, or retry the save.');
  toast(error.message,true);
 }finally{
  projectSettingsBusy=false;
  if(!projectSettingsSaveFailed&&projectSettingsQueued&&state.projectId===pid)saveProjectSettings().catch(error=>toast(error.message,true));
 }
}

let projectCopySource=null;
function openProjectForm(source=null){
  projectCopySource=source;
  $('#new-project-form').reset();
  $('#copy-zero-label').classList.toggle('hidden',!source);
  $('#new-project-name').value=source?`${source.name} — Copy`:'';
  $('#new-project-scope').value=source?.scope_of_work||'';
  renderBuilderEditor('new-project-builders',source?projectBuilders(source):[]);
  $('#new-project-deadline').min=localDateKey();
  $('#new-project-deadline').value='';
  $('#project-form-title').textContent=source?'Copy Estimate':'Create Estimate';
  $('#project-form-submit').textContent=source?'Create copy':'Create project';
  $('#project-dialog').showModal();
}
async function createNewProject(event) {
  event.preventDefault();
  const settings = state.appSettings || await loadSettings(false);
  const payload = {
    name: $("#new-project-name").value,
    builders: readBuilderEditor("new-project-builders"),
    scope_of_work: $('#new-project-scope').value,
    submission_deadline: $('#new-project-deadline').value,
    labor_hours_markup: Number(settings.default_labor_hours_markup || 0),
    currency: settings.currency || "AUD",
    material_markup: Number(settings.default_material_markup || .15),
    labor_rate: Number(settings.default_labor_rate || 120),
    crew_size: Number(settings.default_crew_size || 2),
    hours_per_day: Number(settings.default_hours_per_day || 8),
    dc_factor: Number(settings.default_dc_factor ?? 0),
    overhead_markup: Number(settings.default_overhead_markup || .10),
  };
  const source=projectCopySource;
  const result = await api(source?`/api/projects/${source.id}/copy`:"/api/projects", { method: "POST", body: source?{
    name:payload.name,builders:payload.builders,scope_of_work:payload.scope_of_work,
    submission_deadline:payload.submission_deadline,expected_revision:source.revision,zero_quantities:$("#copy-zero-quantities").checked
  }:payload });
  projectCopySource=null;
  state.projectId = result.project.id;
  $("#project-dialog").close();
  $("#new-project-form").reset();
  renderBuilderEditor("new-project-builders", []);
  await loadDashboard(false);
  state.projectData=result;renderProject();
  setView('estimate', false);
  if(source){toast('Project copied');return;}
  toast(state.user.role==='user' && state.user.team_id ? "Project created and shared with your team" : "New estimate created");
}

function workTypeLabel(value) {
  return state.dashboard?.manual_options?.work_types?.[value] || "Existing / custom assembly";
}

function componentLaborLabel(component) {
  return component.labor_pricing === "fixed"
    ? `${fmtMoney(component.unit_labor_price)} fixed`
    : `${fmtNumber(component.unit_hours, 3)} hrs`;
}

function catalogLaborLabel(item) {
  const parts = [];
  if (Number(item.unit_hours)) parts.push(`${fmtNumber(item.unit_hours)} hrs`);
  if (Number(item.unit_labor_price)) parts.push(`${fmtMoney(item.unit_labor_price)} fixed`);
  return parts.join(" + ") || "0.00 hrs";
}

function componentRow(component = {}) {
  const mode = component.labor_pricing || "hours";
  return `<tr class="manual-component" data-component="${escapeHtml(JSON.stringify(component))}" data-labor-mode="${escapeHtml(mode)}">
    <td data-label="Detail"><div class="component-row-tools"><label class="fixed-quantity-control" title="Restore original database quantity and keep it independent of the assembly quantity"><input type="checkbox" class="component-fixed-quantity"${component.fixed_quantity?' checked':''}> Fixed total</label><span class="drag-handle" draggable="true" data-drag-kind="manual" title="Drag component">⠿</span><button class="clipboard-component" type="button" title="Copy component to paste into another item" aria-label="Copy component to clipboard"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/></svg><span>Copy</span></button><button class="copy-manual-component" type="button" title="Copy component below" aria-label="Copy component">+</button></div><input class="component-description" aria-label="Detail description" required value="${escapeHtml(component.description || "")}" placeholder="Search components or type a description">
      <details class="component-extra"><summary>Specifications, factors & notes</summary><div>

        <label>Material factor<input class="component-material-factor" type="number" min="0" step="any" required value="${Number(component.material_factor ?? 1)}"></label>
        <label>Labour factor<input class="component-labor-factor" type="number" min="0" step="any" required value="${Number(component.labor_factor ?? 1)}"></label>
        <label>Notes<input class="component-notes" value="${escapeHtml(component.notes || "")}"></label>
      </div></details></td>
    ${dedicatedCell(component)}
    <td data-label="Size / specification"><input class="component-size" aria-label="Component size or specification" value="${escapeHtml(component.size || '')}" placeholder="e.g. 1200mm"></td>
    <td data-label="Qty / 1"><input class="component-ratio" aria-label="Quantity per item" type="number" min="0" step="any" required value="${Number(component.quantity_per_unit ?? 1)}"></td>
    <td data-label="Unit"><input class="component-uom" aria-label="Detail unit" list="unit-options" required value="${escapeHtml(component.uom || "EA")}"></td>
    <td data-label="Product / material"><input class="component-material" aria-label="Unit product or material price" type="number" min="0" step="any" required value="${Number(component.unit_material || 0)}"></td>
    <td data-label="Labour basis"><select class="component-labor-mode" aria-label="Labour pricing basis"><option value="hours"${mode === "hours" ? " selected" : ""}>Hours</option><option value="fixed"${mode === "fixed" ? " selected" : ""}>Fixed price</option></select></td>
    <td data-label="Labour hrs / price"><input class="component-labor-value" aria-label="${mode === "fixed" ? "Unit labour price" : "Unit labour hours"}" type="number" min="0" step="any" required value="${Number(mode === "fixed" ? component.unit_labor_price || 0 : component.unit_hours || 0)}"><small class="component-labor-label">${mode === "fixed" ? "Price / unit" : "Hours / unit"}</small></td>
    <td data-label="Remove"><button class="remove-component" type="button" aria-label="Remove detail">×</button></td>
  </tr>`;
}

function readManualComponents(selectedRow = null) {
  const workType = $("#manual-work-type").value;
  return (selectedRow ? [selectedRow] : $$("#manual-components .manual-component")).map((row, index) => {
    const original = JSON.parse(row.dataset.component || "{}");
    const mode = $(".component-labor-mode", row).value;
    const value = workType === "supply_only" ? 0 : Number($(".component-labor-value", row).value || 0);
    return {
      ...dedicatedFields(row, original),
      description: $(".component-description", row).value.trim(),
      item_no: original.item_no || "",
      size: $(".component-size", row).value.trim(),
      notes: $(".component-notes", row).value,
      quantity_per_unit: Number($(".component-ratio", row).value),
      fixed_quantity: $(".component-fixed-quantity", row).checked ? 1 : 0,
      source_quantity: original.source_quantity ?? original.quantity_per_unit ?? Number($(".component-ratio", row).value),
      uom: $(".component-uom", row).value.trim(),
      unit_material: workType === "installation_only" ? 0 : Number($(".component-material", row).value),
      material_factor: Number($(".component-material-factor", row).value),
      labor_factor: Number($(".component-labor-factor", row).value),
      labor_pricing: mode,
      unit_hours: mode === "hours" ? value : 0,
      unit_labor_price: mode === "fixed" ? value : 0,
      is_parent: original.is_parent ?? index === 0,
    };
  });
}

function manualMarkupOptions(){return {exclude_material_markup:state.manualAddToEstimate&&$('#manual-exclude-material').checked,exclude_hours_markup:state.manualAddToEstimate&&$('#manual-exclude-hours').checked,exclude_final_markup:state.manualAddToEstimate&&$('#manual-exclude-final').checked};}
function refreshManualPricing() {
  const workType = $("#manual-work-type").value;
  const help = {
    assembly: "Keep the existing component allowances, or enter a custom build-up.",
    supply_install: "Enter product supply prices and installation labour separately. Both are included in the item total.",
    supply_only: "Product or lighting supply prices only. Labour is excluded when saved.",
    installation_only: "Installation labour only. Product and material supply prices are excluded when saved.",
    relocation: "Enter relocation labour and any additional materials or consumables required.",
    demolition: "Enter demolition labour and any additional disposal or material costs required.",
  };
  $("#manual-work-help").textContent = help[workType] || "";
  const rows = $$("#manual-components .manual-component");
  rows.forEach((row) => {
    syncDedicatedRow(row, workType);
    $(".component-material", row).disabled = workType === "installation_only";
    $(".component-material-factor", row).disabled = workType === "installation_only";
    for (const field of [".component-labor-mode", ".component-labor-value", ".component-labor-factor"]) {
      $(field, row).disabled = workType === "supply_only";
    }
    $(".remove-component", row).disabled = rows.length === 1;
  });
  const components = readManualComponents();
  const material = components.reduce((sum, c) => sum + c.quantity_per_unit * c.unit_material * c.material_factor, 0);
  const hours = components.reduce((sum, c) => sum + c.quantity_per_unit * c.unit_hours * c.labor_factor, 0);
  const fixed = components.reduce((sum, c) => sum + c.quantity_per_unit * c.unit_labor_price * c.labor_factor, 0);
  const project = state.projectData?.project;
  const rate = Number(project?.labor_rate ?? state.appSettings?.default_labor_rate ?? 120);
  const exclusions=manualMarkupOptions();
  const hoursFactor=1+(exclusions.exclude_hours_markup?0:Number(project?.labor_hours_markup??state.appSettings?.default_labor_hours_markup??0));
  const markup = exclusions.exclude_material_markup?0:Number(project?.material_markup ?? state.appSettings?.default_material_markup ?? .15);
  const dc = Number(project?.dc_factor ?? state.appSettings?.default_dc_factor ?? 0);
  const overhead = exclusions.exclude_final_markup?0:Number(project?.overhead_markup ?? state.appSettings?.default_overhead_markup ?? .10);
  const qty = Number($("#manual-quantity").value);
  const estimateTotal=components.reduce((sum,c)=>{
    const quantity=c.quantity_per_unit*(c.fixed_quantity?1:qty);
    return sum+quantity*(c.unit_material*c.material_factor*(1+markup)+(c.unit_hours*hoursFactor*rate+c.unit_labor_price)*c.labor_factor)*(1+overhead)*(1+dc);
  },0);
  const quotedUnit = (material * (1 + markup) + hours * hoursFactor * rate + fixed) * (1 + overhead) * (1 + dc);
  const unit = escapeHtml($("#manual-uom").value || "unit");
  $("#manual-cost-preview").innerHTML = `<span>Base material / ${unit}<strong>${fmtMoney(material)}</strong></span><span>Labour / ${unit}<strong>${fmtNumber(hours)} hrs + ${fmtMoney(fixed)} fixed</strong></span><span>Quoted price / ${unit}<strong>${fmtMoney(quotedUnit)}</strong></span>${state.manualAddToEstimate ? `<span>Estimate total · ${fmtNumber(qty)} ${unit}<strong>${fmtMoney(estimateTotal)}</strong></span>` : ""}<small>Preview uses ${fmtMoney(rate)}/hr, ${fmtNumber(markup * 100)}% material, ${fmtNumber((hoursFactor-1)*100)}% labour hours and ${fmtNumber(overhead * 100)}% final mark-up, then ${fmtNumber(dc * 100)}% D&amp;C Factor. ${state.manualAddToEstimate ? "Lighting fitting supply prices are saved only with this estimate." : "Existing estimates retain their saved prices."}</small>`;
}

function ratingStamp(item){const value=Math.max(0,Math.min(5,Number(item?.importance_rating)||0));return `<span class="rating-stamp" data-rating-item="${Number(item?.id)||0}" role="img" aria-label="${value?value+' out of 5 importance stars':'Not starred'}" title="${value?value+' out of 5 importance stars':'Not starred'}">${value?'★'.repeat(value):''}</span>`;}
function renderManualRating(){
 const value=state.manualRating||0;
 $('#manual-rating').innerHTML=`<small>Importance · optional</small><div class="rating-buttons" role="group" aria-label="Importance stars">${[1,2,3,4,5].map(n=>`<button type="button" data-rating="${n}" aria-label="${n} star${n===1?'':'s'}" aria-pressed="${value===n}" class="rating-star ${n<=value?'is-filled':''}" ${state.ratingBusy?'disabled':''}>${n<=value?'★':'☆'}</button>`).join('')}<button class="rating-clear" type="button" data-rating="0" aria-label="Clear stars" title="Clear stars" ${!value||state.ratingBusy?'disabled':''}>×</button></div><small class="rating-note" aria-live="polite">${state.ratingBusy?'Saving…':state.ratingItemId?'Shared catalogue rating · saved separately':'Saved with the new item'}</small>`;
}
async function changeManualRating(value){
 if(state.ratingBusy)return;
 const original=state.manualRating,itemId=state.ratingItemId,token=state.ratingDialogToken;
 state.manualRating=value;
 if(!itemId){renderManualRating();return;}
 state.ratingBusy=true;renderManualRating();
 try{
  await api(`/api/catalog/${itemId}/rating`,{method:'POST',body:{importance_rating:value}});
  state.catalogCache.clear();
  if(state.currentCatalogItem?.id===itemId)state.currentCatalogItem.importance_rating=value;
  for(const item of state.suggestions||[])if(item.id===itemId)item.importance_rating=value;
  $$(`[data-rating-item="${itemId}"]`).forEach(el=>{el.outerHTML=ratingStamp({id:itemId,importance_rating:value});});
 }catch(error){if(state.ratingDialogToken===token)state.manualRating=original;toast(error.message,true);}
 finally{if(state.ratingDialogToken===token){state.ratingBusy=false;renderManualRating();}}
}
function openManualDialog(addToEstimate = false, sourceItem = null, editExisting = false, lineId = null, quantityOverride = null) {
  if (!state.dashboard?.manual_options) { toast("Catalog is still loading. Please try again.", true); return; }
  state.manualAddToEstimate = addToEstimate;
  state.manualEditId = editExisting && sourceItem?.id ? sourceItem.id : null;
  state.manualLineId = lineId;
  state.manualLineRevision = state.projectData?.lines.find(l=>l.id===lineId)?.revision;
  state.manualProjectId = state.projectId;
  state.manualSource = sourceItem || {};
  state.ratingItemId=(editExisting||addToEstimate)?sourceItem?.id:null;
  const ratingToken=state.ratingDialogToken=(state.ratingDialogToken||0)+1;
  state.manualRating=Number(sourceItem?.importance_rating)||0;state.ratingBusy=false;renderManualRating();
  if(sourceItem?.id){state.ratingBusy=true;renderManualRating();fetchCatalogItem(sourceItem.id).then(item=>{if(state.ratingDialogToken===ratingToken){state.manualRating=item.importance_rating||0;state.ratingBusy=false;renderManualRating();}}).catch(error=>{if(state.ratingDialogToken===ratingToken){state.ratingBusy=false;renderManualRating();}toast(error.message,true);});}
  state.manualSaving = false;
  $("#manual-save-error").classList.add("hidden");
  $("#manual-item-form").reset();
  $('#manual-markup-options').classList.toggle('hidden',!addToEstimate);
  for(const [control,key] of [['material','exclude_material_markup'],['hours','exclude_hours_markup'],['final','exclude_final_markup']])$('#manual-exclude-'+control).checked=!!sourceItem?.[key];
  const options = state.dashboard.manual_options;
  $("#manual-category").value = sourceItem?.category_override || sourceItem?.category || "Lighting";
  $("#manual-work-type").innerHTML = Object.entries(options.work_types).map(([value, label]) => `<option value="${value}">${escapeHtml(label)}</option>`).join("");
  $("#manual-work-type").value = sourceItem?.work_type || "supply_install";
  $("#manual-name").value = sourceItem?.display_name || cleanEstimateTitle(sourceItem?.name || "");
  $('#manual-assembly-size').value=sourceItem?.assembly_size || '';
  $('#manual-save-mode-label').classList.toggle('hidden',!addToEstimate||!sourceItem);
  $('#manual-save-mode').innerHTML=(sourceItem?'<option value="estimate">Save this estimate only</option>':'')+(sourceItem?.id?'<option value="update">Update existing catalog item</option>':'')+'<option value="new">Save as a new catalog item</option>';
  $('#manual-save-mode').value=defaultSaveMode(addToEstimate, sourceItem);
  $("#manual-description").value = sourceItem?.description || "";
  $("#manual-uom").value = sourceItem?.base_uom || "EA";
  state.manualBaseUom = $("#manual-uom").value;
  $("#manual-quantity-label").classList.toggle("hidden", !addToEstimate);
  $("#manual-quantity").disabled = !addToEstimate;
  $("#manual-quantity").value = quantityOverride ?? sourceItem?.estimate_quantity ?? Number($("#smart-quantity").value || 1);
  const components = sourceItem?.components?.length ? sourceItem.components : [{ description: sourceItem?.name || "", quantity_per_unit: 1, uom: $("#manual-uom").value, unit_material: 0, unit_hours: 0, is_parent:1 }];
  $("#manual-components").innerHTML = components.map(componentRow).join("");
  if (!sourceItem) $("#manual-components .manual-component").dataset.autoDescription = "1";
  $("#manual-title").textContent = lineId ? "Edit estimate item" : state.manualEditId ? "Edit saved catalog item" : sourceItem ? "Edit item" : "Add manual catalog item";
  $("#manual-save-button").textContent = lineId ? "Save changes" : addToEstimate ? (sourceItem ? "Save & add to estimate" : "Save to catalog & add to estimate") : state.manualEditId ? "Save catalog changes" : "Save to catalog";
  $("#manual-save-button").disabled = false;
  $("#manual-save-note").textContent = lineId
    ? "Choose to save only this estimate, update the original catalog item or create a new item. Lighting fitting prices stay in this estimate."
    : state.manualEditId ? "Updates this catalog item for future use. Existing estimates keep their saved allowances."
    : addToEstimate ? "New items are reusable. Lighting fitting supply prices stay only in this project." : "Saves this item, its name, units and base prices for future estimates.";
  refreshManualPricing();
  $("#manual-dialog").showModal();
  refreshDedicatedChoices(ratingToken);
}

function openEstimateLineEditor(lineId) {
  const line = state.projectData?.lines.find((item) => Number(item.id) === Number(lineId));
  if (!line) return;
  openManualDialog(true, {
    id: line.catalog_item_id, code: line.code_snapshot, name: line.name_snapshot, description: line.description_snapshot,
    phase: line.scope_snapshot, scope: line.scope_snapshot, category: line.category_snapshot,
    work_type: line.work_type_snapshot, base_uom: line.uom, components: line.components, assembly_size:line.size_snapshot,
    estimate_quantity: line.quantity, exclude_material_markup:line.exclude_material_markup, exclude_hours_markup:line.exclude_hours_markup, exclude_final_markup:line.exclude_final_markup,
  }, false, line.id);
}

function showManualSaveError(error){
  const box=$('#manual-save-error');box.textContent=error.message||'Unable to save. Please try again.';box.classList.remove('hidden');box.scrollIntoView({block:'nearest'});box.focus();
}
async function saveManualItem(event) {
  event.preventDefault();
  if (state.manualSaving) return;
  $("#manual-save-error").classList.add("hidden");
  const form = $("#manual-item-form");
  if (!form.reportValidity()) return;
  const payload = {
    importance_rating:state.manualRating||0, assembly_size:$("#manual-assembly-size").value.trim(), code: state.manualSource.code || "", name: $("#manual-name").value.trim(),
    description: $("#manual-description").value.trim() || $("#manual-name").value.trim(),
    phase: state.manualSource.phase || "Manual items", subphase: state.manualSource.subphase || "",
    scope: state.manualSource.scope || $("#manual-category").value,
    base_uom: $("#manual-uom").value.trim(), category_override: $("#manual-category").value,
    work_type: $("#manual-work-type").value, components: readManualComponents(),
    supplier: $("#manual-supplier").value, quote_date: $("#manual-quote-date").value, source: $("#manual-price-source").value, source_item_id: state.manualSource.id || null,
  };
  if (!payload.name || !payload.base_uom || payload.components.some((c) => !c.description || !c.uom)) {
    throw new Error("Enter an item name, descriptions and units.");
  }
  state.manualSaving = true;
  const button = $("#manual-save-button");
  const originalLabel = button.textContent;
  button.disabled = true;
  button.textContent = "Saving…";
  let result;
  try {
    if (state.manualAddToEstimate) {
      const path = state.manualLineId
        ? `/api/projects/${state.manualProjectId}/lines/${state.manualLineId}/manual-item`
        : `/api/projects/${state.manualProjectId}/manual-items`;
      result = await api(path, { method: "POST", body: { ...manualMarkupOptions(), save_mode:$("#manual-save-mode").value || "new", item: payload, quantity: Number($("#manual-quantity").value), ...(state.manualLineId ? {expected_revision:state.manualLineRevision}: {}) } });
      if(result.project.id===state.projectId && Number(result.project.revision)>=Number(state.projectData?.project?.revision||0))state.projectData = result;
    } else {
      const path = state.manualEditId ? `/api/catalog/${state.manualEditId}` : "/api/catalog";
      result = await api(path, { method: state.manualEditId ? "PUT" : "POST", body: payload });
    }
  } finally {
    state.manualSaving = false;
    button.disabled = false;
    button.textContent = originalLabel;
  }
  $("#manual-dialog").close();
  if(state.manualAddToEstimate&&!state.manualLineId){$("#smart-quantity").value="1";$("#quick-search-quantity").value="1";}
  toast(state.manualLineId ? "Estimate saved" : state.manualAddToEstimate ? "Estimate changes saved" : "Catalog changes saved for future use");
  // A rendering/refresh failure must not turn a successful write into a retry.
  try {
    state.catalogCache.clear();hideSmartSuggestions();hideCatalogHover(0);
    if(state.manualAddToEstimate){renderProject();$("#search-results").classList.add("hidden");}
    if (!state.manualAddToEstimate) await loadDashboard(false);
    if (!state.manualAddToEstimate) {
      await refreshCatalogReview(result.item.id);
    }
  } catch (_) { toast("Saved successfully. Refresh the page to reload the catalog."); }
}

function catalogTimestamp(value){
  if(!value)return 'Not recorded';
  const date=new Date(value);
  return Number.isNaN(date.getTime())?String(value):date.toLocaleDateString('en-AU',{day:'2-digit',month:'short',year:'numeric'});
}
async function refreshCatalogReview(itemId) {
  // Refresh the same result window after editing, including Show more pages.
  const box = $("#catalog-results");
  const scroll = box.scrollTop;
  const count = box.querySelectorAll(".catalog-result").length;
  const detail = state.catalogDetailRequest;
  const reload = loadCatalog(null, false, count);
  const request = catalogSearchRequest;
  await reload;
  if (request !== catalogSearchRequest || state.view !== 'catalog' || detail !== state.catalogDetailRequest) return;
  box.scrollTop = scroll;
  await showCatalogDetail(itemId);
}

let catalogSearchTimer, catalogSearchRequest=0;
async function loadCatalog(query = null,more=false,restoreCount=0) {
  const offset=more?$("#catalog-results").querySelectorAll(".catalog-result").length:0;
  const request=++catalogSearchRequest;
  const term = query ?? $("#catalog-search-input").value.trim();
  const category = $("#catalog-category")?.value || "";
  const includeIncomplete = /^(?:cat(?:alog)?(?:\s*(?:no\.?|number))?[\s#-]*)?\d+$/i.test(term) ? "1" : "0";
  const order=$("#catalog-sort")?.value||"recent";
  const url = `/api/catalog/search?sort=${encodeURIComponent(order)}&q=${encodeURIComponent(term)}&category=${encodeURIComponent(category)}&include_incomplete=${includeIncomplete}&limit=60&offset=`;
  const result = await api(url + offset);
  while (request === catalogSearchRequest && result.has_more && result.results.length < restoreCount) {
    const page = await api(url + result.results.length);
    result.results.push(...page.results);
    result.has_more = page.has_more && page.results.length > 0;
  }
  if(request!==catalogSearchRequest)return;
  const box = $("#catalog-results");
  if (!result.results.length) {
    if(more){box.querySelector(".catalog-search-more")?.remove();return;}
    box.innerHTML = `<div class="empty-state"><p>No catalog results found.</p></div>`;
    return;
  }
  const html = result.results.map((item) => `<a href="#/catalog/${item.id}" class="catalog-result catalog-peek" data-id="${item.id}" data-catalog-preview="${item.id}"><span><strong>${catalogName(item)}</strong><small>CAT-${String(item.id).padStart(6,"0")} · ${escapeHtml(item.category || "Other")} · ${escapeHtml(workTypeLabel(item.pricing_work_type || item.work_type))} / ${escapeHtml(item.base_uom || "EA")}<br>${variantText(item)} · ${Number(item.component_count || 0)} detail rows</small><small class="catalog-source-summary">${item.last_used_at?'Last used: '+escapeHtml(catalogTimestamp(item.last_used_at))+' · ':''}${item.last_uploaded_at?'Uploaded: '+escapeHtml(catalogTimestamp(item.last_uploaded_at)):'Manual catalog'}</small></span><span class="catalog-result-meta">${ratingStamp(item)}<em class="data-status ${escapeHtml(item.data_status)}">${(item.pricing_label || dataStatusLabel(item.data_status))}</em></span></a>`).join("");
  box.querySelector(".catalog-search-more")?.remove();if(more)box.insertAdjacentHTML("beforeend",html);else box.innerHTML=html;
  if(result.has_more)box.insertAdjacentHTML("beforeend",`<button type="button" class="button secondary catalog-search-more">Show more matches (${offset+result.results.length} of ${result.total})</button>`);
}

async function deleteCurrentCatalog(){
  const item=state.currentCatalogItem;
  if(!item || !confirm(`Delete "${item.name}" from the catalog? Only this saved version is deleted. Existing estimates and revisions keep their saved items and prices.`))return;
  await api(`/api/catalog/${item.id}`,{method:'DELETE',body:{}});
  state.catalogCache.clear();state.currentCatalogItem=null;
  if(typeof rememberPage==='function')rememberPage('catalog',null,true);
  $('#catalog-detail').innerHTML='<p class="helper-text">Item deleted. Select another catalogue item to review.</p>';
  $('#catalog-detail').classList.add('empty-detail');
  clearSmartSearch();await loadCatalog();toast('Catalog item deleted. Saved estimates are preserved.');
}

async function showCatalogDetail(itemId) {
  const request=state.catalogDetailRequest=(state.catalogDetailRequest||0)+1;
  const item = await fetchCatalogItem(itemId);
  if(request!==state.catalogDetailRequest)return false;
  state.currentCatalogItem = item;
  $$(".catalog-result").forEach((row) => row.classList.toggle("active", Number(row.dataset.id) === Number(itemId)));
  const componentRows = item.components.map((component) => `<tr><td>${componentLabel(component)}${component.fixed_quantity?'<small class="fixed-quantity-note">Fixed total quantity</small>':''}</td><td>${dedicatedLabel(component)}</td><td>${fmtNumber(component.quantity_per_unit, 4)}</td><td>${escapeHtml(component.uom || "")}</td><td>${component.dedicated_pending ? 'Needs price' : component.dedicated_component_id ? dedicatedPriceLabel(component.unit_material) : fmtMoney(component.unit_material)}</td><td>${componentLaborLabel(component)}</td></tr>`).join("");
  const sources = item.occurrences.length ? `<div class="catalog-source-scroll"><table class="mini-table catalog-source-table"><thead><tr><th>Imported</th><th>Source workbook</th><th>Project / Sheet</th><th>Row</th></tr></thead><tbody>${item.occurrences.map(source=>`<tr><td>${escapeHtml(catalogTimestamp(source.imported_at))}</td><td>${escapeHtml(source.file_name||'—')}</td><td>${escapeHtml(source.project_name||'—')} · ${escapeHtml(source.sheet_name||'—')}</td><td>${escapeHtml(String(source.source_row??'—'))}</td></tr>`).join('')}</tbody></table></div>` : `<p class="catalog-source-empty">Manual catalog item · updated ${escapeHtml(catalogTimestamp(item.updated_at))}</p>`;
  const variants = (item.variants || []).map((variant) => `<a href="#/catalog/${variant.id}" class="variant-option${Number(variant.id) === Number(item.id) ? " active" : ""}" data-variant-id="${variant.id}"><span><strong>${escapeHtml(variant.specification || variant.name || "Saved option")}${catalogMappingTick(variant)}</strong><small>${escapeHtml(variant.source_file || "Manual catalog")} · ${variant.component_count} rows</small></span><span><b>${fmtMoney(variant.unit_material)}</b><small>${catalogLaborLabel(variant)}</small></span><em class="data-status ${escapeHtml(variant.data_status)}">${dataStatusLabel(variant.data_status)}</em></a>`).join("");
  $("#catalog-detail").classList.remove("empty-detail");
  $("#catalog-detail").innerHTML = `
    <div class="detail-header"><div><h3>${catalogName(item)}</h3>
      <p class="catalog-item-meta">
        <span>${escapeHtml(item.category || "Other")} · ${escapeHtml(workTypeLabel(item.pricing_work_type || item.work_type))} / ${escapeHtml(item.base_uom || "EA")}</span>
        <span class="catalog-item-id">Catalog ID <strong>${escapeHtml(item.display_id)}</strong></span>
      </p>
      <div class="result-tags"><span class="data-status ${escapeHtml(item.data_status)}">${(item.pricing_label || dataStatusLabel(item.data_status))}</span><span>${(item.components || []).length} components</span><span>${variantText(item)}</span></div></div><div><button class="button secondary small detail-edit">Edit catalog item</button> <button class="button secondary small detail-clone">${item.is_manual ? "Save as new version" : "Create editable version"}</button><div class="detail-rating">${ratingStamp(item)}</div></div></div>
    <div class="detail-meta"><div><span>Base quantity</span><strong>${fmtNumber(item.base_quantity)} ${escapeHtml(item.base_uom || "")}</strong></div><div><span>Material / unit</span><strong>${fmtMoney(item.unit_material)}</strong></div><div><span>Labour / unit</span><strong>${catalogLaborLabel(item)}</strong></div></div>
    <div class="table-scroll"><table class="mini-table catalog-breakdown" aria-label="Catalog pricing breakdown"><thead><tr><th>Detail</th><th>Dedicated Component</th><th>Qty / 1</th><th>Unit</th><th>Material</th><th>Labour / unit</th></tr></thead><tbody>${componentRows}</tbody></table></div>
    ${(item.variants || []).length > 1 ? `<div class="variant-section"><div><h4>Other saved allowances</h4><p>These options have different components, specifications or prices.</p></div><div class="variant-list">${variants}</div></div>` : ""}
    <button class="button secondary" data-price-history="${item.id}">Price history & source</button><button class="button secondary detail-delete" type="button">Delete catalog item</button><h4>Source history for this version</h4><p class="catalog-source-context">${item.last_used_at?'Last used in an estimate: '+escapeHtml(catalogTimestamp(item.last_used_at))+' · ':''}${item.last_uploaded_at?'Latest upload: '+escapeHtml(catalogTimestamp(item.last_uploaded_at)):'Manual item'}</p>${sources}`;
  if(state.view==='catalog' && typeof rememberPage==='function')rememberPage('catalog',item.id);
  return item;
}

async function compareCatalogVersions(itemId, query = "") {
  setView("catalog", false, false);
  $("#catalog-search-input").value = query;
  await loadCatalog(query);
  await showCatalogDetail(itemId);
  $("#catalog-detail").scrollIntoView({ behavior: "smooth", block: "start" });
}

let catalogHoverTimer;
let catalogHoverHideTimer;
let catalogHoverRequest = 0;

function positionCatalogHover(target) {
  const preview = $("#catalog-hover-preview");
  const rect = target.getBoundingClientRect();
  const width = Math.min(500, window.innerWidth - 28);
  preview.style.width = `${width}px`;
  const previewHeight = Math.min(preview.offsetHeight || 440, window.innerHeight - 28);
  let left = rect.right + 12;
  if (left + width > window.innerWidth - 14) left = rect.left - width - 12;
  if (left < 14) left = Math.max(14, (window.innerWidth - width) / 2);
  let top = rect.top;
  if (top + previewHeight > window.innerHeight - 14) top = window.innerHeight - previewHeight - 14;
  preview.style.left = `${Math.max(14, left)}px`;
  preview.style.top = `${Math.max(14, top)}px`;
}

function hideCatalogHover(delay = 90) {
  clearTimeout(catalogHoverTimer);
  clearTimeout(catalogHoverHideTimer);
  catalogHoverHideTimer = setTimeout(() => $("#catalog-hover-preview")?.classList.add("hidden"), delay);
}

function renderCatalogHover(item, target) {
  const preview = $("#catalog-hover-preview");
  const rows = (item.components || []).slice(0, 7).map((component) => `
    <tr><td>${componentLabel(component)}${component.fixed_quantity?'<small class="fixed-quantity-note">Fixed total quantity</small>':''}</td><td>${fmtNumber(component.quantity_per_unit, 3)} ${escapeHtml(component.uom || "")}</td><td>${fmtMoney(component.unit_material)}</td><td>${componentLaborLabel(component)}</td></tr>`).join("");
  preview.innerHTML = `
    <div class="hover-preview-heading"><div><strong>${catalogName(item)}</strong><small>${escapeHtml(item.category || "Other")} · ${variantText(item)}</small></div><em class="data-status ${escapeHtml(item.data_status)}">${(item.pricing_label || dataStatusLabel(item.data_status))}</em></div>
    <div class="hover-totals"><span>Material / unit <strong>${fmtMoney(item.unit_material)}</strong></span><span>Labour / unit <strong>${catalogLaborLabel(item)}</strong></span></div>
    <table class="hover-component-table"><thead><tr><th>Catalog contains</th><th>Qty / 1</th><th>Material</th><th>Labour / unit</th></tr></thead><tbody>${rows}</tbody></table>
    ${(item.components || []).length > 7 ? `<p>+ ${(item.components || []).length - 7} more connected rows. Click the catalog for the full list.</p>` : ""}`;
  preview.classList.remove("hidden");
  positionCatalogHover(target);
}

function queueCatalogHover(target) {
  if (window.matchMedia("(hover: none)").matches || window.innerWidth < 760) return;
  clearTimeout(catalogHoverTimer);
  clearTimeout(catalogHoverHideTimer);
  const request = ++catalogHoverRequest;
  catalogHoverTimer = setTimeout(async () => {
    const itemId = Number(target.dataset.catalogPreview);
    if (!itemId) return;
    const preview = $("#catalog-hover-preview");
    preview.innerHTML = `<p class="hover-loading">Loading catalog contents…</p>`;
    preview.classList.remove("hidden");
    positionCatalogHover(target);
    try {
      const item = await fetchCatalogItem(itemId);
      if (request === catalogHoverRequest && document.body.contains(target)) renderCatalogHover(item, target);
    } catch (_) {
      hideCatalogHover(0);
    }
  }, 170);
}

async function loadImports() {
  if (typeof refreshUploadHistory === 'function' && $('#import-history-dialog')?.open) await refreshUploadHistory();
}

async function importWorkbook(event) {
  event.preventDefault();
  const file = $("#import-file").files[0];
  if (!file) return;
  const progress = $("#import-progress");
  progress.classList.remove("hidden");
  progress.textContent = `Reading every supported sheet in ${file.name}…`;
  const form = new FormData();
  form.append("file", file);
  try {
    const result = await api("/api/import-previews", { method: "POST", body: form });
    renderImportPreview(result.report);
    progress.textContent = 'Preview ready. Review the rows below; no catalogue prices have been changed.';
  } catch (error) {
    progress.textContent = error.message;
    toast(error.message, true);
  }
}

function defaultSaveMode(addToEstimate, sourceItem) {
  if (!addToEstimate || !sourceItem) return 'new';
  const preferred=state.appSettings?.default_save_mode || 'estimate';
  return ['estimate','new'].includes(preferred) || (preferred==='update' && sourceItem.id) ? preferred : 'estimate';
}

async function loadSettings(render = true, initialData = null) {
  const result = initialData ? {settings:initialData} : await api("/api/settings");
  state.appSettings = result.settings;
  if (render) {
    $("#default-save-mode").value=result.settings.default_save_mode || "estimate";
    $("#default-hours-markup").value=Number(result.settings.default_labor_hours_markup||0)*100;
    $("#default-material-markup").value = Number(result.settings.default_material_markup || .15) * 100;
    $("#default-labour-rate").value = result.settings.default_labor_rate || 120;
    $("#default-dc-factor").value = percentageInput(result.settings.default_dc_factor);
    $("#default-overhead-markup").value = Number(result.settings.default_overhead_markup || .10) * 100;
    $("#default-currency").value = result.settings.currency || "AUD";
    $("#default-crew-size").value = result.settings.default_crew_size || 2;
    $("#default-hours-per-day").value = result.settings.default_hours_per_day || 8;
  }
  return result.settings;
}

async function saveSettings(event) {
  event.preventDefault();
  const payload = {
    default_save_mode: $("#default-save-mode").value,
    default_labor_hours_markup: Number($("#default-hours-markup").value || 0) / 100,
    default_material_markup: Number($("#default-material-markup").value || 0) / 100,
    default_labor_rate: Number($("#default-labour-rate").value || 0),
    default_dc_factor: Number($("#default-dc-factor").value || 0) / 100,
    default_overhead_markup: Number($("#default-overhead-markup").value || 0) / 100,
    currency: $("#default-currency").value,
    default_crew_size: Number($("#default-crew-size").value || 2),
    default_hours_per_day: Number($("#default-hours-per-day").value || 8),
  };
  await api("/api/settings", { method: "PATCH", body: payload });
  await loadSettings();
  toast("Application defaults saved");
}

function bindEvents() {
  window.addEventListener('takeoff-mappings-changed', refreshCatalogMappingTicks);
  window.addEventListener('focus', refreshCatalogMappingTicks);
  $$(".nav-button").forEach((button) => { if(button.tagName!=='A')button.addEventListener("click", () => setView(button.dataset.view)); });
  $("#project-select").addEventListener("change", (event) => loadProject(event.target.value).catch((error) => toast(error.message, true)));
  $("#smart-search-form").addEventListener("submit", (event) => { event.preventDefault(); runSmartSearch(); });
  $('#clear-smart-search').addEventListener('click',()=>{$('#smart-search-input').value='';clearSmartSearch();$('#smart-search-input').focus();});
  $$('.summary-mode').forEach(button=>button.addEventListener('click',()=>{state.summaryMode=button.dataset.mode;$$('.summary-mode').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));renderScopeBreakdown(state.projectData);}));
  $("#smart-search-input").addEventListener("input", queueSmartSuggestions);
  $("#smart-search-input").addEventListener("focus", queueSmartSuggestions);
  $("#smart-search-input").addEventListener("blur", () => setTimeout(hideSmartSuggestions, 140));
  $("#smart-search-input").addEventListener("keydown", (event) => {
    const menuVisible = !$("#smart-search-suggestions").classList.contains("hidden") && state.suggestions.length;
    if (event.key === "ArrowDown" && menuVisible) { event.preventDefault(); setSuggestionIndex(state.suggestionIndex + 1); }
    else if (event.key === "ArrowUp" && menuVisible) { event.preventDefault(); setSuggestionIndex(state.suggestionIndex <= 0 ? state.suggestions.length - 1 : state.suggestionIndex - 1); }
    else if (event.key === "Enter" && menuVisible && state.suggestionIndex >= 0) { event.preventDefault(); chooseSmartSuggestion(state.suggestionIndex).catch((error) => toast(error.message, true)); }
    else if (event.key === "Escape") hideSmartSuggestions();
  });
  $("#smart-search-suggestions").addEventListener('scroll',event=>{const box=event.currentTarget;if(box.scrollTop+box.clientHeight>=box.scrollHeight-100&&box.querySelector('.suggestion-more')&&!suggestionLoading)loadSmartSuggestions(true);},{passive:true});
  $("#smart-search-suggestions").addEventListener("mousedown", (event) => event.preventDefault());
  $("#smart-search-suggestions").addEventListener("click", (event) => {
    const more=event.target.closest('.suggestion-more');
    if(more){more.disabled=true;loadSmartSuggestions(true).catch(error=>toast(error.message,true));return;}
    const direct = event.target.closest(".suggestion-quick-add");
    if (direct){
      const item=state.suggestions.find(x=>Number(x.id)===Number(direct.dataset.quickAdd));
      const quantity=typedQuantity($('#smart-search-input').value.trim());
      if(!state.projectData?.project?.can_edit||!item||!Number.isFinite(quantity)||quantity<0){toast('Select an editable project and a valid quantity first',true);return;}
      direct.disabled=true;
      addCatalogItem(item.id,item.display_name||item.name,quantity)
        .then(()=>{hideSmartSuggestions();$('#smart-search-input').value='';toast('Item added to estimate');})
        .catch(error=>{direct.disabled=false;toast(error.message,true);});
      return;
    }
    const button = event.target.closest(".suggestion-item");
    if (button) chooseSmartSuggestion(Number(button.dataset.index)).catch((error) => toast(error.message, true));
  });
  $("#search-results").addEventListener("click", (event) => {
    const compare = event.target.closest(".compare-variants");
    if (compare) {
      compareCatalogVersions(compare.dataset.id, compare.dataset.query).catch((error) => toast(error.message, true));
      return;
    }
    const editAdd = event.target.closest(".edit-add-result");
    if (editAdd) { fetchCatalogItem(editAdd.dataset.id).then((item) => openManualDialog(true, item)).catch((error) => toast(error.message, true)); return; }
    const button = event.target.closest(".add-result");
    if (button) addCatalogItem(button.dataset.id, button.dataset.query).catch((error) => toast(error.message, true));
  });
  $("#estimate-lines").addEventListener("click", (event) => {
    const toggle = event.target.closest(".toggle-details");
    if (toggle) {
      const id=Number(toggle.dataset.lineId);
      if(estimateViewState.expanded.has(id))estimateViewState.expanded.delete(id);else estimateViewState.expanded.add(id);
      renderGroupedEstimate(state.projectData.lines);
    }
    const edit = event.target.closest(".edit-estimate-line");
    if (edit) openEstimateLineEditor(edit.dataset.lineId);
    const remove = event.target.closest(".delete-line");
    if (remove && confirm("Remove this assembly and its detail rows from the estimate?")) removeLine(remove.dataset.lineId).catch((error) => toast(error.message, true));
  });
  $('#estimate-lines').addEventListener('focusin',event=>{if(event.target.matches('.line-category'))showCategorySuggestions(event.target,true);});
  $('#estimate-lines').addEventListener('focusout',event=>{if(event.target.matches('.line-category'))setTimeout(()=>{if(!event.target.parentElement.contains(document.activeElement))event.target.parentElement.querySelector('.category-suggestions').classList.add('hidden');},0);});
  function chooseCategory(event){
    const choice=event.target.closest('.category-choice');if(!choice)return;
    event.preventDefault();
    const editor=choice.closest('.category-editor'),field=editor.querySelector('.line-category');
    field.value=choice.dataset.category;editor.dataset.value=field.value;
    editor.querySelector('.category-suggestions').classList.add('hidden');
    updateLineCategory(field.dataset.lineId,field.value).catch(error=>{toast(error.message,true);renderProject();});
  }
  $('#estimate-lines').addEventListener('pointerdown',chooseCategory);
  $('#estimate-lines').addEventListener('click',event=>{if(event.detail===0)chooseCategory(event);});
  $("#estimate-lines").addEventListener("click", event => {
    const toggle = event.target.closest('.alternative-toggle');
    if (toggle) return toggleAlternativeEditor(toggle);
    const control = event.target.closest('.alternative-add, .alternative-remove');
    if (control) changeAlternative(control, control.matches('.alternative-add') ? 'add' : 'remove');
  });
  $("#estimate-lines").addEventListener("input", (event) => {
    if(event.target.matches('.line-category'))showCategorySuggestions(event.target);

    if (event.target.matches(".line-category")) event.target.parentElement.dataset.value = event.target.value;
  });
  $("#estimate-lines").addEventListener("change", (event) => {
    const field=event.target;
    if (field.matches('.alternative-cost')) return changeAlternative(field, 'price');
    const key=field.matches('.line-remarks')?'notes':field.matches('.line-light-reference')?'reference_name':field.matches('.line-estimate-size')?'size_snapshot':field.matches('.line-work-type')?'work_type_snapshot':field.matches('.line-estimate-name')?'name_snapshot':field.matches('.line-supply-quantity')?'supply_quantity_override':field.matches('.line-supply-cost')?'supply_unit_cost_override':null;
    if(key){
      const value=['notes','reference_name','name_snapshot','work_type_snapshot','size_snapshot'].includes(key)?field.value:field.value===''?null:Number(field.value);
      field.disabled=true;
      api(`/api/projects/${state.projectId}/lines/${field.dataset.lineId}`,{method:'PATCH',body:{[key]:value,expected_revision:state.projectData.lines.find(l=>l.id===Number(field.dataset.lineId))?.revision}}).then(result=>{if(result.project.id===state.projectId && Number(result.project.revision)>=Number(state.projectData?.project?.revision||0)){state.projectData=result;renderProject();}}).catch(error=>{field.disabled=false;toast(error.message,true);});
    }
    if (event.target.matches(".line-category")) updateLineCategory(event.target.dataset.lineId, event.target.value).catch((error) => { toast(error.message, true); renderProject(); });
    if (event.target.matches(".line-quantity")) updateLineQuantity(event.target.dataset.lineId, event.target.value).catch((error) => toast(error.message, true));
  });
  $("#toggle-project-settings").addEventListener("click", event => {
    const collapsed = $("#project-settings-form").classList.toggle("hidden");
    const button = event.currentTarget;
    button.textContent = collapsed ? "+" : "−";
    button.setAttribute("aria-expanded", String(!collapsed));
    button.title = `${collapsed ? "Expand" : "Collapse"} rates and mark-ups`;
    button.setAttribute("aria-label", button.title);
  });
  $("#project-settings-form").addEventListener("input",queueProjectSettings);
  $("#project-settings-form").addEventListener("change",()=>saveProjectSettings().catch(()=>{}));
  $("#project-settings-form").addEventListener("submit", (event) => saveProjectSettings(event).catch((error) => toast(error.message, true)));
  $('#estimate-retry-save').addEventListener('click',()=>saveProjectSettings().catch(error=>toast(error.message,true)));
  $('#action-error-dismiss').addEventListener('click',()=>{state.actionErrorPath=null;$('#action-error-banner').classList.add('hidden');});
  $("#delete-project-button").addEventListener("click", () => deleteCurrentProject().catch((error) => toast(error.message, true)));
  $("#floating-search-button").addEventListener("click", () => { $("#smart-search-form").scrollIntoView({behavior:"smooth",block:"center"});$("#smart-search-input").focus({preventScroll:true}); });
  $("#quick-search-form").addEventListener("submit", (event) => { event.preventDefault(); runQuickSearch().catch((error) => toast(error.message, true)); });
  $("#quick-search-input").addEventListener("input", () => {
    ++state.quickSearchRequest;
    clearTimeout(state.quickSearchTimer);
    state.quickSearchTimer = setTimeout(() => runQuickSearch().catch((error) => { $("#quick-search-status").textContent = error.message; }), 180);
  });
  $("#quick-search-results").addEventListener("click", (event) => {
    const more=event.target.closest(".quick-search-more");if(more){more.disabled=true;runQuickSearch(true).catch(error=>{more.disabled=false;toast(error.message,true)});return;}
    const add = event.target.closest(".quick-add");
    if (add) addQuickResult(add).catch((error) => { $("#quick-search-status").textContent = error.message; });
    const edit = event.target.closest(".quick-edit-add");
    if (edit) fetchCatalogItem(edit.dataset.id).then((item) => {
      $("#quick-search-dialog").close();
      openManualDialog(true, item, false, null, Number($("#quick-search-quantity").value || 1));
    }).catch((error) => toast(error.message, true));
  });
  $("#quick-manual-button").addEventListener("click", () => {
    $("#quick-search-dialog").close();
    openManualDialog(true, null, false, null, Number($("#quick-search-quantity").value || 1));
  });
  $("#new-project-button").addEventListener("click", () => openProjectForm());
  $("#home-new-project-button").addEventListener("click", () => openProjectForm());
  $("#new-project-form").addEventListener("submit", (event) => submitWithButton(event, () => createNewProject(event)));
  $$(".close-dialog").forEach((button) => button.addEventListener("click", () => {
    if (button.closest("dialog").id === "manual-dialog" && state.manualSaving) return;
    button.closest("dialog").close();
  }));
  $("#manual-dialog").addEventListener("cancel", (event) => { if (state.manualSaving) event.preventDefault(); });
  $("#manual-item-button").addEventListener("click", () => openManualDialog(true));
  $("#catalog-manual-button").addEventListener("click", () => openManualDialog(false));
  $("#add-component-button").addEventListener("click", () => {
    $("#manual-components").insertAdjacentHTML("beforeend", componentRow({ uom: $("#manual-uom").value || "EA" }));
    refreshManualPricing();
  });
  $("#manual-components").addEventListener("click", (event) => {
    const remove = event.target.closest(".remove-component");
    if (remove && $$("#manual-components .manual-component").length > 1) { remove.closest("tr").remove(); refreshManualPricing(); }
  });
  $("#manual-work-type").addEventListener("change", refreshManualPricing);
  $("#manual-name").addEventListener("input", () => {
    const first = $("#manual-components .manual-component");
    if (first?.dataset.autoDescription === "1") $(".component-description", first).value = $("#manual-name").value;
  });
  $("#manual-uom").addEventListener("input", () => {
    const rows = $$("#manual-components .manual-component");
    if (rows.length === 1 && !$(".component-uom", rows[0]).readOnly && Number($(".component-ratio", rows[0]).value) === 1 && $(".component-uom", rows[0]).value === state.manualBaseUom) {
      $(".component-uom", rows[0]).value = $("#manual-uom").value;
    }
    state.manualBaseUom = $("#manual-uom").value;
    refreshManualPricing();
  });
  $("#manual-components").addEventListener("change", (event) => {
    if (event.target.matches('.component-dedicated')) {
      syncDedicatedRow(event.target.closest('tr'), $("#manual-work-type").value, true);
      refreshManualPricing();
    }
    if (event.target.matches('.component-fixed-quantity')) {
      const row=event.target.closest('tr'),input=$('.component-ratio',row),original=JSON.parse(row.dataset.component||'{}');
      if(event.target.checked){row.dataset.scaledRatio=input.value;input.value=original.source_quantity??original.quantity_per_unit??input.value;}
      else input.value=row.dataset.scaledRatio??original.quantity_per_unit??input.value;
      refreshManualPricing();
    }
    if (event.target.matches(".component-labor-mode")) {
      const row = event.target.closest("tr");
      delete row.dataset.useDedicatedLabor;
      const input = $(".component-labor-value", row);
      const values = JSON.parse(row.dataset.component || "{}");
      values[row.dataset.laborMode === "fixed" ? "unit_labor_price" : "unit_hours"] = Number(input.value || 0);
      row.dataset.component = JSON.stringify(values);
      row.dataset.laborMode = event.target.value;
      input.value = values[event.target.value === "fixed" ? "unit_labor_price" : "unit_hours"] || 0;
      input.setAttribute("aria-label", event.target.value === "fixed" ? "Unit labour price" : "Unit labour hours");
      $(".component-labor-label", row).textContent = event.target.value === "fixed" ? "Price / unit" : "Hours / unit";
      refreshManualPricing();
    }
  });
  $('#manual-rating').addEventListener('click',event=>{const button=event.target.closest('[data-rating]');if(button)changeManualRating(Number(button.dataset.rating));});
  $("#manual-item-form").addEventListener("input", (event) => {
    if (event.target.matches(".component-description")) event.target.closest("tr").dataset.autoDescription = "0";
    if (event.target.matches(".component-labor-value")) delete event.target.closest("tr").dataset.useDedicatedLabor;
    // Select changes switch the value first in the change handler above.
    if (!event.target.matches(".component-labor-mode")) refreshManualPricing();
  });
  $("#manual-item-form").addEventListener("submit", (event) => saveManualItem(event).catch(showManualSaveError));
  $("#catalog-search-button").addEventListener("click", () => loadCatalog().catch((error) => toast(error.message, true)));
  $('#catalog-search-input').addEventListener('input',()=>{clearTimeout(catalogSearchTimer);catalogSearchRequest++;catalogSearchTimer=setTimeout(()=>loadCatalog().catch(error=>toast(error.message,true)),200);});
  $("#catalog-search-input").addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); loadCatalog().catch((error) => toast(error.message, true)); } });
  $("#catalog-category").addEventListener("change", () => loadCatalog().catch((error) => toast(error.message, true)));
  $("#catalog-sort").addEventListener("change", () => loadCatalog().catch((error) => toast(error.message, true)));
  $("#catalog-results").addEventListener("click", (event) => {
    const more=event.target.closest(".catalog-search-more");if(more){more.disabled=true;loadCatalog(null,true).catch(error=>{more.disabled=false;toast(error.message,true)});return;}
    const result = event.target.closest(".catalog-result");
    if (result && result.tagName!=='A') showCatalogDetail(result.dataset.id).catch((error) => toast(error.message, true));
  });
  $("#catalog-detail").addEventListener("click", (event) => {
    if(event.target.closest('.detail-delete')) deleteCurrentCatalog().catch(error=>toast(error.message,true));

    const variant = event.target.closest(".variant-option");
    if (variant && variant.tagName!=='A') {
      showCatalogDetail(variant.dataset.variantId).catch((error) => toast(error.message, true));
      return;
    }
    if (event.target.closest(".detail-clone")) openManualDialog(false, state.currentCatalogItem);
    if (event.target.closest(".detail-edit")) openManualDialog(false, state.currentCatalogItem, true);
  });
  $("#import-form").addEventListener("submit", importWorkbook);
  $("#import-file").addEventListener("change", (event) => { if (event.target.files[0]) { $("#import-progress").textContent = "File selected. Click Preview workbook to continue."; $("#import-progress").classList.remove("hidden"); } });
  $("#app-settings-form").addEventListener("submit", (event) => saveSettings(event).catch((error) => toast(error.message, true)));
  $("#export-button").addEventListener("click", () => { if (state.projectId) window.location.href = `/api/projects/${state.projectId}/export`; });
  document.addEventListener("mouseover", (event) => {
    const target = event.target.closest?.("[data-catalog-preview]");
    if (target && !target.contains(event.relatedTarget)) queueCatalogHover(target);
  });
  document.addEventListener("mouseout", (event) => {
    const target = event.target.closest?.("[data-catalog-preview]");
    if (target && !target.contains(event.relatedTarget) && !$("#catalog-hover-preview")?.contains(event.relatedTarget)) hideCatalogHover();
  });
  $("#catalog-hover-preview").addEventListener("mouseenter", () => {
    clearTimeout(catalogHoverHideTimer);
  });
  $("#catalog-hover-preview").addEventListener("mouseleave", () => hideCatalogHover(40));
}

document.addEventListener("DOMContentLoaded", async () => {
  $('#startup-retry').addEventListener('click',()=>bootWorkspace());
  bindEvents();
  bindProjectSharing();
  bindFrozenEstimateHeader();
  bindWorkspaceEvents();
  if(typeof bindProductivityEvents==='function')bindProductivityEvents();
  await bootWorkspace();
});

/* Browser leave protection covers unconfirmed project rates and any in-flight save.
   It does not promise offline persistence: failed saves must be resolved here. */
window.addEventListener('beforeunload',event=>{
 if(hasUncommittedProjectSettings()){
   event.preventDefault();event.returnValue='';
 }
});

;
/* component_suggestions.js */
// A single open list per active description. Keep the menu inside its modal
// dialog, above scrolling tables, without attaching listeners to detached rows.
const componentSuggestInputs = new WeakSet();
let componentSuggestId = 0;

// A description search in the component library compares observed rates.
// Each option keeps the actual quantity unit and the original price precision.
function libraryOptionText(item) {
  const unit = (item.uom || '').trim();
  const per = unit.toUpperCase() === 'M' ? 'per m' : unit.toUpperCase() === 'EA' ? 'each' : unit ? 'per ' + unit : '';
  const price = item.unit_material == null ? 'Price not set' : [dedicatedPriceLabel(item.unit_material), per].join(' ').trim();
  const labour = item.labor_source === 'unset' ? 'Labour not set' :
    [(item.labor_pricing === 'fixed' ? dedicatedPriceLabel(item.unit_labor_price) + ' fixed' :
      dedicatedHours.format(item.unit_hours) + ' hrs'), per].join(' ').trim();
  const count = dedicatedCount(Number(item.usage_count || 0), 'row');
  const spec = [item.size, unit].filter(Boolean).join(' / ');
  const values = [spec, price, labour].filter(Boolean).map(part => '<span>' + escapeHtml(part) + '</span>');
  const existing = item.dedicated_component_id
    ? '<div class="component-existing">Open existing · ' + escapeHtml(item.short_name) + '</div>' : '';
  return '<div class="component-match-heading"><strong>' + escapeHtml(item.description) +
    '</strong><small>' + escapeHtml(count) + '</small></div>' +
    '<div class="component-match-detail">' + values.join('') + '</div>' + existing;
}

function componentOptionText(item, scope) {
  if (scope === 'library') return libraryOptionText(item);
  const shared = Boolean(item.dedicated_component_id);
  const unpriced = item.unit_material == null;
  const label = shared ? item.short_name : 'Catalog';
  const action = shared ? (unpriced ? 'Needs price' : 'Link') :
    item.usage_count === 1 ? '1 row' : Number(item.usage_count).toLocaleString('en-AU') + ' rows';
  const price = unpriced ? 'Price not set' : dedicatedPriceLabel(item.unit_material);
  const labour = item.labor_source === 'unset' ? 'Labour not set' : item.labor_pricing === 'fixed'
    ? dedicatedPriceLabel(item.unit_labor_price) + ' fixed' : dedicatedHours.format(item.unit_hours) + ' hrs';
  return '<div class="component-match-heading"><strong>' + escapeHtml(label) + '</strong><small>' +
    escapeHtml(action) + '</small></div><div class="component-match-name">' + escapeHtml(item.description) +
    '</div><div class="component-match-detail">' +
    [item.size, item.uom, price, labour].filter(Boolean).map(escapeHtml).join(' · ') + '</div>';
}

function bindComponentSuggestions(input, {scope, enabled, onSelect}) {
  if (componentSuggestInputs.has(input)) return;
  componentSuggestInputs.add(input);
  const id = 'component-results-' + (++componentSuggestId);
  input.setAttribute('role', 'combobox');
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  let list, timer, active = -1, items = [], controller;

  function dismiss() {
    clearTimeout(timer);
    controller?.abort();
    controller = null;
    list?.remove();
    list = null;
    items = [];
    active = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-controls');
    input.removeAttribute('aria-activedescendant');
  }
  function position() {
    if (!list) return;
    const bounds = input.getBoundingClientRect();
    const view = window.visualViewport;
    const left = view?.offsetLeft || 0, top = view?.offsetTop || 0;
    const right = left + (view?.width || window.innerWidth);
    const bottom = top + (view?.height || window.innerHeight);
    if (!input.isConnected || bounds.bottom < top || bounds.top > bottom ||
        bounds.left > right || bounds.right < left) return dismiss();
    const below = bottom - bounds.bottom - 14, above = bounds.top - top - 14;
    const up = below < 220 && above > below;
    const width = Math.min(right - left - 20, scope === 'library' ? bounds.width : Math.max(420, bounds.width));
    list.style.width = width + 'px';
    const maxHeight = scope === 'library' ? 326 : 340;
    list.style.maxHeight = Math.max(70, Math.min(maxHeight, up ? above : below)) + 'px';
    list.style.left = Math.max(left + 10, Math.min(bounds.left, right - width - 10)) + 'px';
    list.style.top = (up ? bounds.top - list.offsetHeight - 5 : bounds.bottom + 5) + 'px';
  }
  function highlight(index) {
    if (index < 0 || index >= items.length) return;
    if (active >= 0) list.children[active].setAttribute('aria-selected','false');
    active = index;
    const option = list.children[index];
    option.setAttribute('aria-selected','true');
    input.setAttribute('aria-activedescendant', option.id);
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
    }
  }
  function choose(index) {
    const item = items[index];
    if (!item || !enabled() || !input.isConnected || input.disabled || input.readOnly) return;
    if (scope === 'detail' && item.unit_material == null) return;
    dismiss();
    Promise.resolve(onSelect(item)).catch(error => toast(error.message, true));
  }
  function display(dialog, results, note, signal) {
    items = results;
    list = document.createElement('div');
    list.id = id;
    list.className = 'component-suggestions';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', 'Component suggestions');
    if (typeof list.showPopover === 'function') list.setAttribute('popover','manual');
    for (const [index, item] of items.entries()) {
      const option = document.createElement('div');
      option.id = id + '-' + index;
      option.setAttribute('role','option');
      option.setAttribute('aria-selected','false');
      if (scope === 'detail' && item.unit_material == null) option.setAttribute('aria-disabled','true');
      option.innerHTML = componentOptionText(item, scope);
      option.addEventListener('click', () => choose(index));
      list.append(option);
    }
    if (!items.length) {
      const status = document.createElement('div');
      status.setAttribute('role', 'status');
      status.textContent = note;
      list.append(status);
    }
    // Keep typing focus on the combobox during a mouse or touch selection.
    list.addEventListener('mousedown', event => event.preventDefault());
    dialog.append(list);
    list.showPopover?.();
    input.setAttribute('aria-controls', id);
    input.setAttribute('aria-expanded', 'true');
    position();
    window.addEventListener('resize', position, {signal});
    window.visualViewport?.addEventListener('resize', position, {signal});
    window.visualViewport?.addEventListener('scroll', position, {signal});
    dialog.addEventListener('scroll', event => {
      if (!list?.contains(event.target)) dismiss();
    }, {capture: true, signal});
  }
  function lookup(immediate = false) {
    dismiss();
    const query = input.value.trim();
    const dialog = input.closest('dialog');
    if (!dialog?.open || input.disabled || input.readOnly || !enabled() || (!query && !immediate)) return;
    controller = new AbortController();
    const {signal} = controller, userId = state.user?.id;
    dialog.addEventListener('close', dismiss, {once:true, signal});
    timer = setTimeout(async () => {
      let results = [], note = 'No matching components. You can enter a new description.';
      try {
        const data = await api('/api/dedicated-components/suggestions?q=' + encodeURIComponent(query), {signal});
        results = data.suggestions;
      } catch (error) {
        if (signal.aborted) return;
        note = 'Suggestions unavailable. Keep typing or try again.';
      }
      if (signal.aborted || !dialog.open || document.activeElement !== input || !input.isConnected ||
          userId !== state.user?.id || !enabled() || input.disabled || input.readOnly || query !== input.value.trim()) return;
      display(dialog, results, note, signal);
      if (immediate && results.length) highlight(0);
    }, immediate ? 0 : 160);
  }
  input.addEventListener('input', event => { if (!event.isComposing) lookup(); else dismiss(); });
  input.addEventListener('blur', dismiss);
  input.addEventListener('keydown', event => {
    if (event.isComposing || !enabled() || input.readOnly) return;
    if (event.key === 'Escape' && controller) {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!list) return lookup(true);
      if (!items.length) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      highlight(active === -1 ? (step === 1 ? 0 : items.length - 1) : (active + step + items.length) % items.length);
    } else if (event.key === 'Enter' && controller) {
      event.preventDefault();
      if (items.length) choose(active < 0 ? 0 : active);
      else dismiss();
    }
  });
}

;
/* dedicated_components.js */
// The library and the catalog editor use the same, current list of base rates.
let dedicatedRequest = 0;
let dedicatedEditing = null;
let dedicatedDraft = null;
const dedicatedHours = new Intl.NumberFormat('en-AU', {maximumSignificantDigits: 14});
const dedicatedRate = new Intl.NumberFormat('en-AU', {
  style: 'currency', currency: 'AUD', minimumFractionDigits: 2, maximumFractionDigits: 20
});

async function fetchDedicatedComponents() {
  const request = ++dedicatedRequest;
  const userId = state.user?.id;
  const { components } = await api('/api/dedicated-components');
  if (request === dedicatedRequest && userId === state.user?.id) state.dedicatedComponents = components;
  return components;
}

function resetDedicatedComponents() {
  dedicatedRequest++;
  dedicatedEditing = null;
  dedicatedDraft = null;
  state.dedicatedComponents = [];
  $('#dedicated-rows').replaceChildren();
  $('#dedicated-table').hidden = true;
  $('#dedicated-status').textContent = '';
  $('#dedicated-search').value = '';
  $('#dedicated-filter').value = 'all';
  $('#dedicated-form').reset();
}

function dedicatedCount(count, label) {
  return count.toLocaleString('en-AU') + ' ' + label + (count === 1 ? '' : 's');
}

function dedicatedPriceLabel(price) {
  // Hide spreadsheet floating-point noise in the list. The editor keeps the
  // actual rate, including sub-cent values for ties and small fixings.
  const value = Number(price.toPrecision(14));
  return value > 0 && value < 1e-20 ? '$' + value : dedicatedRate.format(value);
}

function dedicatedLabourLabel(component) {
  const fixed = component.labor_pricing === 'fixed';
  const value = fixed ? component.unit_labor_price : component.unit_hours;
  if (component.labor_source === 'unset' || value == null) return '<span class="helper-text">Not set</span>';
  const rate = fixed ? dedicatedPriceLabel(value) + ' fixed' : dedicatedHours.format(value) + ' hrs';
  return rate + (component.labor_source === 'catalog' ? '<small>From catalog</small>' : '');
}

function renderDedicatedComponents() {
  const list = state.dedicatedComponents || [];
  const terms = $('#dedicated-search').value.trim().toLowerCase().split(/\s+/);
  const filter = $('#dedicated-filter').value;
  const results = list.filter(c => {
    if (filter === 'pending' && c.unit_material != null) return false;
    if (filter === 'linked' && !c.catalog_count) return false;
    if (filter === 'unused' && c.catalog_count) return false;
    const text = [c.short_name, c.description, c.size, c.uom].join(' ').toLowerCase();
    return terms.every(term => text.includes(term));
  });
  $('#dedicated-status').textContent = results.length
    ? (results.length === list.length ? '' : results.length + ' of ') + dedicatedCount(list.length, 'component')
    : list.length ? 'No matches. Try another search or filter.' : 'No dedicated components yet.';
  $('#dedicated-table').hidden = !results.length;
  $('#dedicated-rows').innerHTML = results.map(c => {
    const shortName = escapeHtml(c.short_name);
    const price = c.unit_material == null
      ? '<span class="dedicated-pending">Needs price</span>'
      : '<strong>' + dedicatedPriceLabel(c.unit_material) + '</strong>' +
        (c.price_source === 'catalog' ? '<small>From catalog</small>' : '');
    return `<tr>
      <td><strong>${shortName}</strong></td>
      <td>${escapeHtml(c.description)}</td>
      <td data-label="Size">${escapeHtml(c.size || '—')}</td>
      <td data-label="Unit">${escapeHtml(c.uom)}</td>
      <td data-label="Base price (AUD)">${price}</td>
      <td data-label="Labour / unit">${dedicatedLabourLabel(c)}</td>
      <td data-label="Catalog items">${Number(c.catalog_count)}<small>${dedicatedCount(Number(c.row_count), 'row')}</small></td>
      <td><button type="button" class="button secondary small" data-dedicated-edit="${Number(c.id)}" aria-label="Edit ${shortName}">${c.unit_material == null ? 'Set price' : 'Edit'}</button></td>
    </tr>`;
  }).join('');
}

async function loadDedicatedComponents() {
  const controls = $$('.dedicated-filters > *, #dedicated-new');
  $('#dedicated-back').href = pageAddress('catalog', state.currentCatalogItem?.id);
  $('#dedicated-table').hidden = true;
  $('#dedicated-status').textContent = 'Loading components…';
  controls.forEach(control => control.disabled = true);
  const request = fetchDedicatedComponents();
  const token = dedicatedRequest;
  try {
    await request;
    if (token !== dedicatedRequest) return;
    renderDedicatedComponents();
    controls.forEach(control => control.disabled = false);
  } catch (error) {
    if (token !== dedicatedRequest) return;
    $('#dedicated-status').textContent = error.message;
    $('#dedicated-refresh').disabled = false;
  }
}

function updateDedicatedLabourFields() {
  const component = dedicatedEditing;
  const apply = $('#dedicated-apply-labor').checked;
  const required = !component || apply || component.labor_source !== 'unset';
  const basis = $('#dedicated-labor-basis').value;
  for (const key of ['hours', 'fixed']) {
    const input = $('#dedicated-' + key);
    $('#dedicated-' + key + '-label').hidden = key !== basis;
    input.disabled = key !== basis;
    input.required = key === basis && required;
    input.placeholder = required ? '' : 'Not set';
  }
  const price = component?.row_count
    ? 'Base price changes affect ' + dedicatedCount(component.row_count, 'row') + ' across ' +
      dedicatedCount(component.catalog_count, 'catalog item') + '. '
    : component ? '' : 'Matching rows will use this base price. ';
  const labour = apply
    ? 'Saving will replace labour on eligible ' + (component ? 'linked' : 'matching') + ' rows.'
    : component ? 'Labour changes set the default for future selections only.'
    : 'Leave the box clear to keep the labour already allowed on each row.';
  $('#dedicated-impact').textContent = (component?.price_source === 'catalog'
    ? 'The base price comes from matching catalog rows. ' : '') + price + labour;
}

function fillDedicatedRates(values) {
  $('#dedicated-form').elements.unit_material.value = values?.unit_material ?? '';
  const fixed = values?.labor_pricing === 'fixed';
  const unset = values?.labor_source === 'unset';
  $('#dedicated-labor-basis').value = fixed ? 'fixed' : 'hours';
  $('#dedicated-hours').value = unset || fixed ? '' : values?.unit_hours ?? 0;
  $('#dedicated-fixed').value = unset || !fixed ? '' : values.unit_labor_price ?? 0;
  updateDedicatedLabourFields();
}

function editDedicatedComponent(component, draft = null) {
  const form = $('#dedicated-form');
  const locked = Boolean(component?.is_seed || component?.row_count);
  form.reset();
  dedicatedEditing = component || null;
  dedicatedDraft = component ? draft : null;
  $('#dedicated-existing').hidden = !dedicatedDraft;
  $('#dedicated-apply-label').hidden = Boolean(component && !component.row_count);
  $('#dedicated-apply-text').textContent = component
    ? 'Replace labour on eligible linked catalog rows'
    : 'Apply labour to eligible matching catalog rows';
  $('#dedicated-apply-labor').checked = !component && Boolean(draft?.apply_labor);
  $('#dedicated-title').textContent = locked ? 'Update component rates' : component ? 'Edit dedicated component' : 'New dedicated component';
  $('#dedicated-error').textContent = '';
  const values = component || draft;
  for (const name of ['short_name', 'description', 'size', 'uom']) {
    form.elements[name].value = values?.[name] ?? (name === 'uom' ? 'EA' : '');
    form.elements[name].readOnly = locked;
  }
  form.elements.description.placeholder = component ? '' : 'Search catalog descriptions or enter a new one…';
  fillDedicatedRates(values);
  $('#dedicated-save').textContent = locked ? 'Save rates' : 'Save component';
  if (!$('#dedicated-dialog').open) $('#dedicated-dialog').showModal();
  const field = component ? form.elements.unit_material : form.elements.description;
  field.focus();
  field.select();
}

async function selectDedicatedSuggestion(item) {
  const dialog = $('#dedicated-dialog');
  if (dedicatedEditing || !dialog.open || $('#dedicated-save').disabled) return;
  const form = $('#dedicated-form');
  $('#dedicated-error').textContent = '';
  if (item.dedicated_component_id) {
    const matches = row => row.id === Number(item.dedicated_component_id);
    let existing = state.dedicatedComponents.find(matches);
    const fields = ['description', 'short_name', 'size', 'uom', 'unit_material',
      'labor_pricing', 'labor_source', 'unit_hours', 'unit_labor_price'];
    if (!existing || fields.some(key => key in item && existing[key] !== item[key])) {
      // A colleague may have created or repriced this entry since the page opened.
      const query = form.elements.description.value;
      try {
        await fetchDedicatedComponents();
      } catch (error) {
        $('#dedicated-error').textContent = error.message;
        return;
      }
      if (dedicatedEditing || !dialog.open || $('#dedicated-save').disabled || form.elements.description.value !== query) return;
      existing = state.dedicatedComponents.find(matches);
      if (!existing) {
        $('#dedicated-error').textContent = 'The library changed. Refresh and select the component again.';
        return;
      }
    }
    const draft = Object.fromEntries(new FormData(form));
    draft.labor_pricing = $('#dedicated-labor-basis').value;
    draft.unit_hours = $('#dedicated-hours').value;
    draft.unit_labor_price = $('#dedicated-fixed').value;
    draft.apply_labor = $('#dedicated-apply-labor').checked;
    editDedicatedComponent(existing, draft);
    return;
  }
  form.elements.description.value = item.description;
  form.elements.size.value = item.size || '';
  form.elements.uom.value = item.uom || 'EA';
  if (item.short_name) form.elements.short_name.value = item.short_name;
  fillDedicatedRates(item);
  const next = form.elements.short_name.value.trim() ? form.elements.unit_material : form.elements.short_name;
  next.focus();
  next.select();
}

async function saveDedicatedComponent(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = $('#dedicated-save');
  if (button.disabled || !form.reportValidity()) return;
  const item = dedicatedEditing;
  const userId = state.user?.id;
  const body = Object.fromEntries(new FormData(form));
  for (const key of Object.keys(body)) body[key] = body[key].trim();
  body.unit_material = form.elements.unit_material.valueAsNumber;
  const basis = $('#dedicated-labor-basis').value;
  const labour = $('#dedicated-' + basis);
  body.apply_labor = Boolean((!item || item.row_count) && $('#dedicated-apply-labor').checked);
  if (labour.value !== '') {
    body.labor_pricing = basis;
    body.unit_hours = basis === 'hours' ? labour.valueAsNumber : 0;
    body.unit_labor_price = basis === 'fixed' ? labour.valueAsNumber : 0;
  }
  if (item) body.version = item.version;
  $('#dedicated-error').textContent = '';
  const label = button.textContent;
  button.textContent = 'Saving…';
  for (const field of form.elements) field.disabled = true;
  try {
    const url = '/api/dedicated-components' + (item ? '/' + item.id : '');
    const result = await api(url, { method: 'POST', body });
    if (userId !== state.user?.id) return;
    dedicatedRequest++;
    state.dedicatedComponents = result.components;
    state.catalogCache.clear();
    clearSmartSearch();
    hideCatalogHover(0);
    const count = result.affected_catalogs;
    toast(count ? 'Saved. Updated ' + dedicatedCount(count, 'catalog item') + '.' : 'Component saved');
    if (state.view !== 'dedicated-components') return;
    if (!item) {
      $('#dedicated-search').value = '';
      $('#dedicated-filter').value = 'all';
    }
    $('#dedicated-dialog').close();
    renderDedicatedComponents();
    const edit = $('#dedicated-rows [data-dedicated-edit="' + Number(result.component.id) + '"]');
    (edit || $('#dedicated-search')).focus({preventScroll: Boolean(item)});
  } catch (error) {
    $('#dedicated-error').textContent = error.message;
  } finally {
    for (const field of form.elements) field.disabled = false;
    updateDedicatedLabourFields();
    button.textContent = label;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  $('#dedicated-search').addEventListener('input', renderDedicatedComponents);
  $('#dedicated-filter').addEventListener('change', renderDedicatedComponents);
  $('#dedicated-refresh').addEventListener('click', loadDedicatedComponents);
  $('#dedicated-new').addEventListener('click', () => editDedicatedComponent());
  $('#dedicated-rows').addEventListener('click', event => {
    const button = event.target.closest('[data-dedicated-edit]');
    if (!button) return;
    const item = state.dedicatedComponents.find(c => c.id === Number(button.dataset.dedicatedEdit));
    if (item) editDedicatedComponent(item);
  });
  const dialog = $('#dedicated-dialog');
  bindComponentSuggestions($('#dedicated-description'), {
    scope: 'library', enabled: () => !dedicatedEditing, onSelect: selectDedicatedSuggestion
  });
  $('#dedicated-return').addEventListener('click', () => editDedicatedComponent(null, dedicatedDraft));
  $('#dedicated-labor-basis').addEventListener('change', updateDedicatedLabourFields);
  $('#dedicated-apply-labor').addEventListener('change', updateDedicatedLabourFields);
  $('#dedicated-form').addEventListener('submit', saveDedicatedComponent);
  for (const button of $$('[data-dedicated-cancel]')) button.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if ($('#dedicated-save').disabled) event.preventDefault(); });
  window.addEventListener('hashchange', () => {
    if (dialog.open && state.view !== 'dedicated-components') dialog.close();
  });
});

;
/* dedicated_editor.js */
// The selector is a native keyboard-accessible list on desktop and mobile.
// Auto-match is decided by the server. A manual rate persists as an opt-out.
function dedicatedOptions(value, fallback = '') {
  const entries = state.dedicatedComponents || [];
  const choices = [
    ['auto', 'Auto-match'], ['manual', 'Manual price'],
    ...entries.map(c => [String(c.id), c.short_name + (c.unit_material == null ? ' · Needs price' : ''), c.unit_material == null])
  ];
  if (!choices.some(([key]) => key === value)) choices.push([value, fallback || 'Loading…']);
  return choices.map(([key, name, unset]) =>
    '<option value="' + escapeHtml(key) + '"' + (value === key ? ' selected' : '') +
    (unset && value !== key ? ' disabled' : '') + '>' + escapeHtml(name) + '</option>'
  ).join('');
}

function dedicatedCell(component) {
  const selected = component.dedicated_component_id ? String(component.dedicated_component_id)
    : component.dedicated_excluded ? 'manual' : 'auto';
  return '<td data-label="Dedicated Component" class="dedicated-choice">' +
    '<select class="component-dedicated" aria-label="Dedicated Component">' +
    dedicatedOptions(selected, component.dedicated_short_name) + '</select>' +
    '<small class="dedicated-summary"></small></td>';
}

function populateComponentDetail(row, item, workType) {
  const original = JSON.parse(row.dataset.component || '{}');
  delete row.dataset.autoDescription;
  delete row.dataset.useDedicatedLabor;
  $('.component-description', row).value = item.description;
  $('.component-uom', row).value = item.uom || 'EA';
  $('.component-size', row).value = item.size || '';
  if (item.unit_material != null) $('.component-material', row).value = item.unit_material;
  // A new material must not inherit the previous product code or the amount
  // for the opposite labour basis when switching back and forth.
  original.item_no = '';
  if (item.labor_pricing && workType !== 'supply_only') {
    const fixed = item.labor_pricing === 'fixed';
    const input = $('.component-labor-value', row);
    row.dataset.laborMode = item.labor_pricing;
    $('.component-labor-mode', row).value = item.labor_pricing;
    original.unit_hours = fixed ? 0 : (item.unit_hours ?? 0);
    original.unit_labor_price = fixed ? (item.unit_labor_price ?? 0) : 0;
    input.value = fixed ? original.unit_labor_price : original.unit_hours;
    input.setAttribute('aria-label', fixed ? 'Unit labour price' : 'Unit labour hours');
    $('.component-labor-label', row).textContent = fixed ? 'Price / unit' : 'Hours / unit';
    if (item.id && item.labor_source !== 'unset') row.dataset.useDedicatedLabor = '1';
  }
  row.dataset.component = JSON.stringify(original);
}

function chooseDetailSuggestion(row, item) {
  const select = $('.component-dedicated', row);
  const workType = $('#manual-work-type').value;
  if (select.disabled || workType === 'installation_only' || item.unit_material == null) return;
  if (item.dedicated_component_id) {
    // Search results may include newer shared rates than the open dropdown.
    const id = item.dedicated_component_id;
    const entries = state.dedicatedComponents || [];
    const index = entries.findIndex(c => c.id === id);
    const fresh = {...entries[index], ...item, id};
    if (index === -1) entries.push(fresh);
    else entries[index] = fresh;
    state.dedicatedComponents = entries;
    select.innerHTML = dedicatedOptions(String(id));
    select.value = String(id);
    syncDedicatedRow(row, workType, true);
  } else {
    if (select.value !== 'manual') select.value = 'auto';
    populateComponentDetail(row, item, workType);
  }
  refreshManualPricing();
}

function syncDedicatedRow(row, workType, userSelection = false) {
  const select = $('.component-dedicated', row);
  const original = JSON.parse(row.dataset.component || '{}');
  const input = $('.component-description', row);
  if (typeof bindComponentSuggestions === 'function') {
    bindComponentSuggestions(input, {
      scope: 'detail',
      enabled: () => !select.disabled && !input.readOnly,
      onSelect: item => chooseDetailSuggestion(row, item)
    });
  }
  const disabled = workType === 'installation_only' || Boolean(original.is_supply_copy);
  select.disabled = disabled;
  const key = disabled ? 0 : Number(select.value);
  const entry = key && state.dedicatedComponents?.find(c => c.id === key);
  const price = $('.component-material', row);
  const hint = $('.dedicated-summary', row);
  const linked = Boolean(key);
  row.classList.toggle('dedicated-linked', linked);
  for (const field of ['.component-size', '.component-uom', '.component-description', '.component-material']) {
    $(field, row).readOnly = linked;
  }
  if (userSelection) {
    delete row.dataset.useDedicatedLabor;
    if (entry) populateComponentDetail(row, entry, workType);
  }
  if (entry && entry.unit_material != null) price.value = entry.unit_material;
  const summary = disabled ? 'No shared material' : entry ? (entry.unit_material == null
    ? 'Set price in library' : dedicatedPriceLabel(entry.unit_material) + ' / ' + entry.uom)
    : linked ? 'Shared rate' : select.value === 'manual' ? 'Independent rate' : '';
  if (hint.textContent !== summary) hint.textContent = summary;
  select.title = entry ? [entry.description, entry.size, summary].filter(Boolean).join(' · ')
    : disabled ? 'This row cannot use a shared material price.'
    : 'Auto-match links exact matches on catalog save. Choose Manual price for a separate allowance.';
  price.title = linked ? 'Change this rate in Dedicated Components or choose Manual price.' : '';
}

function dedicatedFields(row, original) {
  // Remove old linkage when a copied row changes its selection.
  const value = $('.component-dedicated', row).value;
  const pending = original.dedicated_pending;
  delete original.dedicated_component_id;
  delete original.dedicated_short_name;
  delete original.dedicated_pending;
  delete original.dedicated_excluded;
  delete original.use_dedicated_labor;
  if ($('.component-dedicated', row).disabled || value === 'auto') return original;
  if (value === 'manual') return {...original, dedicated_component_id: null, dedicated_excluded: 1};
  const key = Number(value);
  const entry = state.dedicatedComponents?.find(c => c.id === key);
  return {...original, dedicated_component_id: key, dedicated_short_name: entry?.short_name,
    use_dedicated_labor: row.dataset.useDedicatedLabor === '1',
    dedicated_pending: entry ? entry.unit_material == null : Boolean(pending)};
}

async function refreshDedicatedChoices(token) {
  const userId = state.user?.id;
  try {
    await fetchDedicatedComponents();
    if (userId !== state.user?.id || token !== state.ratingDialogToken || !$('#manual-dialog').open) return;
    for (const select of $$('#manual-components .component-dedicated')) {
      select.innerHTML = dedicatedOptions(select.value);
    }
    refreshManualPricing();
  } catch (error) {
    if (token === state.ratingDialogToken && $('#manual-dialog').open) toast('Component list unavailable. Reopen the editor to retry.', true);
  }
}

function dedicatedLabel(component) {
  if (!component.dedicated_short_name) return '<span class="helper-text">—</span>';
  return '<a class="dedicated-name" href="#/dedicated-components" title="Open Dedicated Components">' +
    escapeHtml(component.dedicated_short_name) + '</a>';
}

// Fetch a fresh detail on return from another tab. Existing estimate lines stay
// at their saved prices. An open editor keeps every unsaved quantity and note.
window.addEventListener('focus', () => {
  if (!state.user) return;
  state.catalogCache.clear();
  if ($('#manual-dialog').open) {
    refreshDedicatedChoices(state.ratingDialogToken);
  } else if (state.view === 'catalog' && state.currentCatalogItem && !pageNavigation.applying) {
    showCatalogDetail(state.currentCatalogItem.id).catch(error => toast(error.message, true));
  } else if (state.view === 'dedicated-components' && !$('#dedicated-dialog').open) {
    loadDedicatedComponents().catch(error => toast(error.message, true));
  }
});

;
/* workspace.js */
function workspaceAdmin(role) { return role==='admin' || role==='pseudo_admin'; }
function accountRoleLabel(role, compact=false) {
  if(role==='pseudo_admin')return compact?'P. Admin':'Pseudo Admin';
  return role==='admin'?'Admin':'User';
}
/* Project board, account administration and deadline calendar. */
const workspaceState = { teamSummary: null, teamSummaryKey: '', teamSummaryFetched: 0, teamSummaryPending: null, teamSummaryPendingKey: '', teamSummaryRequest: 0, teamSummaryError: '', summaryMode: 'month', summaryPeriod: '', boardMonth: '', filter: 'recent', reminderRows: [], boardView: 'cards', boardSort: 'newest', users: [], teams: [], notesProjectId: null, notesRequest: 0, noteCounts: {}, noteStatusRequests: {}, noteReadPending: {}, notesSyncBusy: false, teamId: null, briefId: null, userId: null, month: new Date(new Date().getFullYear(), new Date().getMonth(), 1), briefRequest: 0, calendarDay: '' };
const statusNames = { draft: 'Not started', in_progress: 'In progress', in_review: 'In review', submitted: 'Submitted', closed: 'Closed' };

function localDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}
function dateLabel(value) {
  if (!value) return 'No deadline';
  const [y,m,d] = value.split('-').map(Number);
  return new Date(y,m-1,d).toLocaleDateString('en-AU',{day:'numeric',month:'short',year:'numeric'});
}
function isOpenProject(project) { return !['submitted','completed','closed'].includes(project.status); }
function projectDeadline(project) { return project.status==='in_review' ? project.review_deadline : project.submission_deadline; }
function isOverdue(project) { return isOpenProject(project) && projectDeadline(project) && projectDeadline(project) < localDateKey(); }
function projectStatus(project) {
  return `<span class="project-status status-${escapeHtml(project.status)}">${escapeHtml(statusNames[project.status] || project.status)}</span>`;
}
function setAccount(user, token) {
  const changedUser=state.user?.id!==user.id;
  state.user = user; state.csrfToken = token;
  if(changedUser){workspaceState.teamSummary=null;workspaceState.teamSummaryKey='';workspaceState.teamSummaryFetched=0;workspaceState.teamSummaryPending=null;workspaceState.teamSummaryPendingKey='';workspaceState.teamSummaryError='';workspaceState.teamSummaryRequest++;workspaceState.summaryMode='month';workspaceState.summaryPeriod='';workspaceState.boardMonth='';workspaceState.filter='recent';workspaceState.searchAllActive=false;workspaceState.filterBeforeSearch=null;$('#project-search').value='';workspaceState.reminderRows=[];workspaceState.boardView='cards';workspaceState.boardSort='newest';
    try{const saved=localStorage.getItem('conest-project-sort-v31-'+user.id);if(['recent','name','name-desc','deadline','deadline-desc','newest','cost-high','cost-low'].includes(saved))workspaceState.boardSort=saved;}catch(_){}
    try{const saved=localStorage.getItem('conest-project-view-'+user.id);if(['cards','list'].includes(saved))workspaceState.boardView=saved;}catch(_){}
  }
  const hideTeamFilter=user.role==='admin' || (user.role==='pseudo_admin' && !user.team_ids?.length);
  $$('.user-only').forEach(el=>el.classList.toggle('hidden',hideTeamFilter));
  if(hideTeamFilter && workspaceState.filter==='team') workspaceState.filter='all';
  $('#account-name').textContent = user.name;
  if(typeof renderAccountAvatar==='function')renderAccountAvatar(user);
  $('#account-role').textContent = [user.job_title, accountRoleLabel(user.role)].filter(Boolean).join(' · ');
  $('.app-shell').classList.remove('hidden');
  $('#login-screen').classList.add('hidden');
  $$('.workspace-admin-only').forEach(element=>element.classList.toggle('hidden',!workspaceAdmin(user.role) || Boolean(user.must_change_password)));
  $$('.admin-only').forEach(element => element.classList.toggle('hidden',user.role !== 'admin' || Boolean(user.must_change_password)));
}
function showLogin() {
  document.body.classList.remove('app-loading');
  document.getElementById('flow-guide')?.close();
  if(typeof clearProfilePhoto==='function')clearProfilePhoto();
  if(typeof resetTakeoff === 'function') resetTakeoff();
  if(typeof resetUploadHistory==='function')resetUploadHistory();
  state.projectLoadRequest=(state.projectLoadRequest||0)+1;state.catalogDetailRequest=(state.catalogDetailRequest||0)+1;
  state.user = null; state.csrfToken = ''; state.projectId = null; state.projectData = null;
  state.projects = []; state.dashboard = null; state.appSettings = null; state.catalogCache.clear();
  workspaceState.teamSummary=null;workspaceState.teamSummaryKey='';workspaceState.teamSummaryFetched=0;workspaceState.teamSummaryPending=null;workspaceState.teamSummaryPendingKey='';workspaceState.teamSummaryError='';workspaceState.teamSummaryRequest++;
  workspaceState.users = []; workspaceState.teams = []; workspaceState.noteCounts={}; workspaceState.noteStatusRequests={}; workspaceState.noteReadPending={}; workspaceState.notesProjectId=null; workspaceState.notesRequest++; workspaceState.filter = 'all'; workspaceState.briefId = null; workspaceState.briefRequest++;
  $$('dialog[open]').forEach(dialog => dialog.close());
  $('.app-shell').classList.add('hidden');
  $('#floating-search-button').classList.add('hidden');
  $('#light-price-floating-search').classList.add('hidden');
  if(typeof resetLightPrices==='function')resetLightPrices();
  if(typeof resetDedicatedComponents==='function')resetDedicatedComponents();
  $('#catalog-hover-preview').classList.add('hidden');
  $('#login-screen').classList.remove('hidden');
  $('#login-password').value = '';
}
async function enterWorkspace(result) {
  document.body.classList.add('app-loading');
  try {
    setAccount(result.user, result.csrf_token);
    if (state.user.must_change_password) { setView('profile',false); return; }
    // Apply the user's/team's starting workspace only at initial entry, not deep links.
    if(state.user.homepage==='tenders'&&(!location.hash||location.hash==='#/home')&&!new URLSearchParams(location.search).has('workspace')){location.replace('/tenders/');return;}
    await Promise.all([loadSettings(false,result.settings),loadDashboard(false,result.dashboard)]);
    if(typeof restorePage==='function')await restorePage(); else setView('home',false);
  } finally {document.body.classList.remove('app-loading');window.dispatchEvent(new Event('conest:workspace-ready'));}
}
async function bootWorkspace() {
  document.body.classList.add('app-loading');
  $('#startup-screen').classList.remove('loading-failed');
  $('#startup-message').textContent='Loading your workspace…';
  $('#startup-retry').classList.add('hidden');
  try {
    const pending=window.__estimatorBoot;delete window.__estimatorBoot;
    const result=pending ? await pending : await api('/api/bootstrap');
    if(result?.error){const error=new Error(result.error);error.status=result.status;throw error;}
    await enterWorkspace(result);
  }
  catch(error) {
    if(error.status===401){showLogin();return;}
    // A temporary network/server fault does not mean the session expired.
    document.body.classList.add('app-loading');
    $('#startup-screen').classList.add('loading-failed');
    $('#startup-message').textContent=error.message;
    $('#startup-retry').classList.remove('hidden');
  }
}
async function submitWithButton(event, action) {
  event.preventDefault();
  const button = event.submitter || $('button[type="submit"]',event.target);
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try { await action(); } catch(error) { toast(error.message,true); }
  finally { if (button) button.disabled = false; }
}

function individualNames(project) { return (project.individual_users||[]).map(u=>u.name+(u.is_active?'':' (inactive)')).join(', '); }
function teamNames(project) { return (project.teams || []).map(t=>t.name).join(', ') || 'No team assigned'; }
function inReviewQueue(project) { return workspaceAdmin(state.user?.role) && project.needs_admin_review; }
function renderHome() {
  if (!state.user) return;
  const projects = state.projects;
  $('#welcome-name').textContent = `Welcome, ${state.user.name}`;
  $('#welcome-date').textContent = new Date().toLocaleDateString('en-AU',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
  renderProjectBoard();
  if(state.view==='home'&&typeof loadReminders==='function')loadReminders().catch(error=>{toast('Deadlines could not be refreshed: '+error.message,true);});
  if(workspaceAdmin(state.user.role)){renderTeamSummary();if(state.view==='home')loadTeamSummary().catch(()=>{});}
  renderSchedule();
  const values = new Map();
  projects.filter(isOpenProject).forEach(p=>values.set(p.currency,(values.get(p.currency)||0)+Number(p.totals?.quoted||0)));
  $('#portfolio-value').textContent = values.size ? 'Active estimate value: '+[...values].map(([currency,value])=>`${currency} ${fmtMoney(value,currency)}`).join(' · ') : '';
}
/* Team-level counts only; no person cards, names or individual workload API. */
const sydneyDayFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit'
});
function sydneyCalendarDate(now = new Date()) {
  const pieces = sydneyDayFormat.formatToParts(now);
  const part=name=>Number(pieces.find(p=>p.type===name)?.value||0);
  return new Date(Date.UTC(part('year'),part('month')-1,part('day')));
}
function sydneyISOWeek(){
  const thursday=sydneyCalendarDate();
  thursday.setUTCDate(thursday.getUTCDate()+4-(thursday.getUTCDay()||7));
  const year=thursday.getUTCFullYear(),jan4=new Date(Date.UTC(year,0,4));
  jan4.setUTCDate(jan4.getUTCDate()+4-(jan4.getUTCDay()||7));
  const week=1+Math.round((thursday-jan4)/604800000);
  return `${year}-W${String(week).padStart(2,'0')}`;
}
function teamSummaryPeriod(){return workspaceState.summaryPeriod||(workspaceState.summaryMode==='week'?sydneyISOWeek():sydneyMonth());}
function renderTeamSummary(){
  if(!workspaceAdmin(state.user?.role))return;
  const box=$('#team-workload-content');if(!box)return;
  const mode=workspaceState.summaryMode,period=teamSummaryPeriod();
  $('#team-summary-mode').value=mode;
  const picker=$('#team-summary-period');picker.type=mode==='week'?'week':'month';picker.value=period;
  const label=picker.closest('label');label.firstChild.textContent=mode==='week'?'Select week':'Select month';
  if(workspaceState.teamSummaryError){box.innerHTML=`<p class="workload-error" role="alert">Could not load team activity: ${escapeHtml(workspaceState.teamSummaryError)} <button class="button secondary small" type="button" data-workload-retry>Retry</button></p>`;return;}
  const data=workspaceState.teamSummary;
  const key=`${state.user.id}:${mode}:${period}`;
  if(!data||workspaceState.teamSummaryKey!==key){box.innerHTML='<p class="helper-text">Loading team activity…</p>';return;}
  const teams=data.teams||[];
  box.innerHTML=`<p class="team-summary-period-heading">${escapeHtml(data.window.label)} <span>· ${escapeHtml(data.window.start)} to ${escapeHtml(data.window.end)}</span></p>`+
  (teams.length?`<div class="team-summary-grid">${teams.map(team=>`<section class="team-summary-card" aria-label="${escapeHtml(team.name)} summary">
    <h3>${escapeHtml(team.name)}</h3><dl class="${team.uses_estimator?'':'opportunities-only'}">
      <div><dt>Assigned opportunities</dt><dd>${Number(team.assigned_opportunities||0)}</dd></div>
      ${team.uses_estimator?`<div><dt>Estimates in progress</dt><dd>${Number(team.estimates_in_progress||0)}</dd></div>
      <div><dt>Estimates submitted</dt><dd>${Number(team.estimates_done||0)}</dd></div>`:''}
    </dl></section>`).join('')}</div>`:'<p class="helper-text">No teams have been created.</p>')+
   '';
}
async function loadTeamSummary(force=false){
  if(!workspaceAdmin(state.user?.role))return;
  const uid=state.user.id,mode=workspaceState.summaryMode,period=teamSummaryPeriod();
  const key=`${uid}:${mode}:${period}`;
  if(!force&&workspaceState.teamSummaryPending&&workspaceState.teamSummaryPendingKey===key)return workspaceState.teamSummaryPending;
  if(!force&&workspaceState.teamSummary&&workspaceState.teamSummaryKey===key&&Date.now()-workspaceState.teamSummaryFetched<60000)return;
  const request=++workspaceState.teamSummaryRequest;
  workspaceState.teamSummaryError='';
  const pending=(async()=>{
    try{const result=await api(`/api/team-summary?${new URLSearchParams({mode,period})}`);
      if(request!==workspaceState.teamSummaryRequest||uid!==state.user?.id)return;
      workspaceState.teamSummary=result;workspaceState.teamSummaryKey=key;workspaceState.teamSummaryFetched=Date.now();
    }catch(error){if(request===workspaceState.teamSummaryRequest&&uid===state.user?.id)workspaceState.teamSummaryError=error.message;throw error;}
    finally{if(request===workspaceState.teamSummaryRequest&&uid===state.user?.id)renderTeamSummary();}
  })();
  workspaceState.teamSummaryPending=pending;workspaceState.teamSummaryPendingKey=key;
  try{await pending}finally{if(workspaceState.teamSummaryPending===pending){workspaceState.teamSummaryPending=null;workspaceState.teamSummaryPendingKey='';}}
}
function renderSchedule(){
  const reminders=new Map(workspaceState.reminderRows.map(row=>[`${row.project_id}:${row.kind||'submission'}`,row]));
  const due=state.projects.filter(p=>projectDeadline(p)&&isOpenProject(p)).sort((a,b)=>projectDeadline(a).localeCompare(projectDeadline(b))||a.id-b.id);
  const render=p=>{
    const review=p.status==='in_review',deadline=projectDeadline(p);
    const reminder=reminders.get(`${p.id}:${review?'review':'submission'}`);
    const days=reminder?.days??Math.round((new Date(deadline+'T12:00:00')-new Date(localDateKey()+'T12:00:00'))/86400000);
    const timing=days<0?`${-days} day${days===-1?'':'s'} overdue`:days===0?'Due today':`Due in ${days} day${days===1?'':'s'}`;
    return `<article class="schedule-item ${review?'is-review':''} ${isOverdue(p)?'overdue':''}"><div class="schedule-date">${review?'Review by · ':''}${dateLabel(deadline)}${reminder&&!reminder.read?'<span class="schedule-new">New</span>':''}</div><button type="button" class="text-button" data-project-brief="${p.id}">${escapeHtml(p.name)}</button><small class="${isOverdue(p)?'overdue-text':''}">${timing}</small>${reminder&&!reminder.read?`<button type="button" class="schedule-seen text-button" data-read-reminder="${escapeHtml(reminder.key)}">Mark seen</button>`:''}</article>`;
  };
  $('#deadline-agenda').innerHTML=due.length?due.slice(0,5).map(render).join('')+(due.length>5?`<details class="schedule-more"><summary>${due.length-5} more deadlines</summary>${due.slice(5).map(render).join('')}</details>`:''):'<p class="board-empty">You’re up to date. No pending deadlines.</p>';
}

function projectBoardPeriod(month, now = new Date()) {
  const start = month ? new Date(month + '-01T00:00:00Z') : sydneyCalendarDate(now);
  const end = new Date(start);
  if (month) {
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
  } else {
    start.setUTCDate(start.getUTCDate() - 14);
    end.setUTCDate(end.getUTCDate() + 15);
  }
  return {start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10)};
}

function setProjectBoardFilter(filter) {
  if (filter === 'recent') workspaceState.boardMonth = '';
  workspaceState.filter = filter;
  workspaceState.searchAllActive = false;
  workspaceState.filterBeforeSearch = null;
  $('#project-search').value = '';
  renderProjectBoard();
}

function renderHomeMetrics(projects, scopeLabel) {
  const metrics = Object.entries(statusNames).map(([key,label]) => [label,projects.filter(p=>p.status===key).length,key]);
  $('#home-metrics').innerHTML = metrics.map(([label,value,filter]) => `<button class="metric home-metric ${filter==='new'?'accent':''}" type="button" data-filter="${filter}"><span>${label}</span><strong>${value}</strong><small>${filter==='new'?'Open to review new team projects':filter==='draft'?'Ready to begin':filter==='in_progress'?'Estimates being prepared':filter==='in_review'?'Review before the deadline':filter==='closed'?'Closed / not submitted':'Submitted estimate'}</small></button>`).join('');
  $('#home-metrics').classList.add('five-metrics');
  $('#home-metrics').setAttribute('aria-label', scopeLabel);
}

function renderProjectBoard() {
  const term = $('#project-search').value.trim().toLowerCase();
  const month = workspaceState.boardMonth;
  const periodFilter = month ? 'month' : 'recent';
  const filter = ['all', periodFilter, 'team', ...Object.keys(statusNames)].includes(workspaceState.filter)
    ? workspaceState.filter : 'all';
  workspaceState.filter = filter;
  const period = projectBoardPeriod(month);
  const periodLabel = 'Submission deadlines ' + dateLabel(period.start) + ' – ' + dateLabel(period.end) + ' (Sydney)';
  let scopedProjects = state.projects;
  let scopeLabel = 'All time project statistics';
  if (filter === periodFilter) {
    scopedProjects = state.projects.filter(p => p.submission_deadline >= period.start && p.submission_deadline <= period.end);
    scopeLabel = periodLabel;
  } else if (filter === 'team') {
    scopedProjects = state.projects.filter(p => p.is_assigned);
    scopeLabel = 'My team project statistics';
  }
  renderHomeMetrics(scopedProjects, scopeLabel);
  $('#project-board-month').value = month;
  $('#project-board-reset-month').classList.toggle('hidden', !month);
  const periodButton = $('#project-period-filter');
  periodButton.dataset.filter = periodFilter;
  periodButton.textContent = month ? 'Selected month' : 'Recent';
  periodButton.title = periodLabel;
  periodButton.dataset.rangeStart = period.start;
  const board=$('#project-board');board.dataset.view=workspaceState.boardView;$('#project-view-style').value=workspaceState.boardView;
  $$('#project-tabs [data-filter]').forEach(b=>{b.classList.toggle('active',b.dataset.filter===filter);b.setAttribute('aria-pressed',String(b.dataset.filter===filter));});
  $('#project-search-scope')?.classList.toggle('hidden',!term);
  const projects = (term ? state.projects : scopedProjects).filter(p => {
    if (!term) return !statusNames[filter] || p.status === filter;
    const searchable = [p.name, builderText(p), p.created_by_name, teamNames(p), ...(p.contributors || []).map(c => c.name)];
    return searchable.join(' ').toLowerCase().includes(term);
  });
  const sort=workspaceState.boardSort;
  $('#project-sort').value=sort;
  projects.sort((a,b)=>{
    // Different currencies stay in their own groups; do not imply conversion.
    if(sort==='cost-high'||sort==='cost-low')return (a.currency||'').localeCompare(b.currency||'')||(sort==='cost-high'?-1:1)*(Number(a.totals?.quoted||0)-Number(b.totals?.quoted||0))||a.name.localeCompare(b.name);
    if(sort==='name'||sort==='name-desc')return (sort==='name'?1:-1)*a.name.localeCompare(b.name,undefined,{numeric:true,sensitivity:'base'});
    if(sort==='deadline'||sort==='deadline-desc'){const ad=projectDeadline(a),bd=projectDeadline(b);return (!ad)-(!bd)||(sort==='deadline'?1:-1)*(ad||'').localeCompare(bd||'')||a.name.localeCompare(b.name);}
    const key=sort==='newest'?'created_at':'updated_at';
    return (b[key]||'').localeCompare(a[key]||'')||b.id-a.id;
  });
  board.innerHTML = projects.length ? projects.map(p=>`<article class="project-card">
    <div class="project-card-heading"><div>${builderText(p)?`<p>${escapeHtml(builderText(p))}</p>`:''}<h3><button type="button" data-project-brief="${p.id}">${escapeHtml(p.name)}</button></h3></div><div class="project-badges">${inReviewQueue(p)?'<span class="project-status status-new">Newly added</span>':''}${projectStatus(p)}</div></div>
    <div class="project-facts"><span class="${isOverdue(p)?'overdue-text':''}">${isOverdue(p)?'Overdue · ':''}${p.status==='in_review'?'Review by · ':''}${dateLabel(projectDeadline(p))}</span>${projectOutcome(p)}${p.can_edit?'':'<span class="project-readonly-badge">Read-only</span>'}</div>
    <div class="project-card-footer"><span>${p.line_count||0} items <strong>${escapeHtml(p.currency)} ${fmtMoney(p.totals?.quoted,p.currency)}</strong></span><a class="button primary small" href="#/estimate/${p.id}" data-open-project="${p.id}">Open Estimate</a></div>
    <details class="project-more"><summary>Details &amp; actions</summary>${p.scope_of_work?`<p class="project-scope-excerpt">${escapeHtml(p.scope_of_work)}</p>`:''}<p class="project-team"><strong>Team:</strong> ${escapeHtml(teamNames(p))}<br><strong>Added by:</strong> ${escapeHtml(p.created_by_name||'Creator not recorded')}${p.updated_by_name?`<br>Last edited by ${escapeHtml(p.updated_by_name)}`:''}</p><div class="project-more-actions"><button type="button" class="button secondary small" data-project-brief="${p.id}">${p.can_edit?'Manage Project':'View Project'}</button><button class="button secondary small" type="button" data-copy-project="${p.id}">Copy Project</button></div></details>
  </article>`).join('') : '<div class="board-empty"><h3>No matching projects</h3><p>Try a different search or status, or use New Project to add a project.</p></div>';

}
function renderGroupedEstimate(lines) {
  let category = null;
  $('#estimate-lines').innerHTML = lines.map(line => {
    const current = line.category_snapshot || 'Other';
    const header = category !== current ? `<tr class="estimate-category-group"><th colspan="10" scope="colgroup">${escapeHtml(current)}</th></tr>` : '';
    category = current;
    return header + renderEstimateLine(line);
  }).join('');
}
function projectProgressPicker(project){
  if(!project.can_edit)return projectStatus(project);
  return `<label class="estimate-progress-control">Progress <select id="estimate-project-progress" aria-label="Change project progress" data-project-progress="${project.id}">${Object.entries(statusNames).map(([key,label])=>`<option value="${key}" ${project.status===key?'selected':''}>${escapeHtml(label)}</option>`).join('')}</select></label>`;
}
async function changeEstimateProgress(projectId,newStatus){
  const p=state.projectData?.project;
  if(!p||p.id!==projectId||!p.can_edit)return;
  if(newStatus===p.status)return;
  // Status changes must not discard estimate settings still waiting to be saved.
  if(typeof hasUncommittedProjectSettings==='function'&&hasUncommittedProjectSettings()){
    const control=$('#estimate-project-progress');if(control)control.value=p.status;
    toast('Save or retry pending estimate changes before changing project progress.',true);return;
  }
  if(newStatus==='in_review'){
    await openProjectBrief(projectId);
    $('#brief-status').value='in_review';syncReviewDeadline(p.can_edit);
    $('#brief-review-deadline').focus();return;
  }
  const sel=$('#estimate-project-progress');if(sel)sel.disabled=true;
  try{
    const result=await api(`/api/projects/${projectId}/workflow`,{method:'PATCH',body:{status:newStatus,expected_revision:p.revision}});
    // Apply only the returned workflow fields. Re-rendering the entire Estimate
    // would replace focused quantity inputs and could discard in-flight edits.
    if(state.projectId===projectId&&result.project){
      state.projectData.project={...state.projectData.project,...result.project};
      renderEstimateBrief(state.projectData.project);
    }
    const listing=state.projects.find(row=>row.id===projectId);
    if(listing&&result.project)Object.assign(listing,result.project);
    toast('Project progress updated');
  }catch(error){if(sel){sel.value=p.status;sel.disabled=false;}toast(error.message,true);}
}
function renderEstimateBrief(project) {
  $('#estimate-header-progress').innerHTML = project.id ? projectProgressPicker(project) : '';
  $('#estimate-project-brief').innerHTML = project.id ? `<div><h2>${escapeHtml(project.name)}</h2><p>${dateLabel(project.submission_deadline)} · ${escapeHtml(teamNames(project))}${project.can_edit?'':' · Read-only &middot; no edit access assigned'}</p></div><div class="estimate-project-actions"><button class="button secondary" type="button" data-project-brief="${project.id}">${project.can_edit?'Manage Project':'View Project'}</button><button type="button" data-project-notes="${project.id}" class="button secondary note-button" aria-label="Add Note${workspaceState.noteCounts[project.id]?' — unread notes':''}">${project.can_edit?'Add Note':'View notes'}<span class="note-unread-dot ${workspaceState.noteCounts[project.id]?'':'hidden'}" aria-hidden="true"></span></button><button class="button secondary" type="button" data-revisions="${project.id}">Revisions</button><button class="button secondary" type="button" data-breakdown="${project.id}">Breakdown</button><button class="button secondary" type="button" data-copy-project="${project.id}">Copy Project</button></div>` : '';
}
async function reviewOpenedProject(project) {
  if (workspaceAdmin(state.user.role) && project.needs_admin_review) {
    const result=await api(`/api/projects/${project.id}/review`,{method:'POST',body:{}});
    Object.assign(project,result.project);
    const board=state.projects.find(p=>p.id===project.id);
    if (board) Object.assign(board,result.project);
    renderHome();
  }
  return project;
}
async function openProject(id) {
  if(await loadProject(Number(id))===false)return;
  setView('estimate',false);
}
async function loadTeams() {
  const result=await api('/api/teams'); workspaceState.teams=result.teams; return result.teams;
}
async function loadUsers(render=true) {
  const [result]=await Promise.all([api('/api/users'),loadTeams()]);
  workspaceState.users=result.users;
  if(render) {
    $('#user-rows').innerHTML=result.users.map(u=>`<tr><td><strong>${escapeHtml(u.name)}</strong><small class="line-unit">${escapeHtml(u.job_title)}</small></td><td>${escapeHtml(u.username)}</td><td>${accountRoleLabel(u.role,true)}</td><td>${escapeHtml(u.role==='admin'?'All projects':workspaceState.teams.filter(t=>(u.team_ids||[]).includes(t.id)).map(t=>t.name).join(', ')||'No team')}</td><td>${u.is_active?'Active':'Inactive'}${u.must_change_password?' · Setup pending':''}</td><td><div class="user-action-buttons"><button class="button secondary small" type="button" data-performance="${u.id}">View Contribution</button><button class="button secondary small" type="button" data-edit-user="${u.id}">Edit user</button></div></td></tr>`).join('');
    renderTeams();
  }
  return result.users;
}
function renderTeams() {
  $('#team-cards').innerHTML=workspaceState.teams.map(t=>`<article class="team-card"><div><h3>${escapeHtml(t.name)}</h3><span>${t.members.filter(m=>m.is_active).length} active members · ${t.uses_estimator?'Uses Estimator':'Tenders only'} · Opens ${t.default_homepage==='tenders'?'Tenders':'Estimator'}</span></div><p>${t.members.length?t.members.map(m=>escapeHtml(m.name)+(m.is_active?'':' (inactive)')).join(', '):'No members yet'}</p><button class="button secondary small" type="button" data-edit-team="${t.id}">Edit team & members</button><button class="button secondary small danger-text" type="button" data-delete-team="${t.id}">Delete team</button></article>`).join('');
}
async function openProjectBrief(id) {
  const request=++workspaceState.briefRequest;
  const dialog=$('#project-brief-dialog');
  workspaceState.briefId=null;workspaceState.briefProject=null;
  $('#brief-title').textContent=state.projects.find(p=>p.id===Number(id))?.name||'Project details';
  $('#brief-client').textContent='';dialog.classList.add('brief-loading');dialog.setAttribute('aria-busy','true');
  if(!dialog.open)dialog.showModal();
  try {
  const result=await api(`/api/projects/${Number(id)}/brief`);
  if(request!==workspaceState.briefRequest||!dialog.open)return;
  const p=await reviewOpenedProject(result.project);
  const {access,history}=result;
  if(request!==workspaceState.briefRequest||!dialog.open) return;
  workspaceState.briefId=p.id; workspaceState.briefProject=p;
  $('#brief-open-estimate').href=`#/estimate/${p.id}`;
  $('#brief-title').textContent=p.name; $('#brief-name').value=p.name; $('#brief-name').disabled=!p.can_manage; $('#brief-name').classList.add('hidden'); $('#brief-title').classList.remove('hidden'); $('#brief-edit-title').classList.toggle('hidden',!p.can_manage); $('#brief-client').textContent=builderText(p, 'Manage Project');
  $('#brief-summary').innerHTML=`<div class="brief-meta">${projectStatus(p)}<span>Added by: ${escapeHtml(p.created_by_name||'Creator not recorded')}</span><span>Team: ${escapeHtml(teamNames(p))}</span>${individualNames(p)?`<span>Individual editors: ${escapeHtml(individualNames(p))}</span>`:''}</div><p class="helper-text">Contributors: ${p.contributors?.length?p.contributors.map(u=>escapeHtml(u.name)).join(', '):'No recorded work yet'}</p>`;
  $('#brief-scope').value=p.scope_of_work||''; $('#brief-deadline').value=p.submission_deadline||''; $('#brief-status').value=p.status;
    $('#brief-review-deadline').value=p.review_deadline||'';syncReviewDeadline(p.can_edit);
  renderBuilderEditor('brief-builders', projectBuilders(p), p.can_manage);
  $('#brief-scope').disabled=!p.can_manage; $('#brief-deadline').disabled=!p.can_manage;
  $('#brief-award-status').value=p.award_status||'';syncProjectOutcome(p.can_edit);
  $('#brief-status').disabled=!p.can_edit; $('#brief-save').disabled=!p.can_edit;
  $('#brief-save').classList.toggle('hidden',!p.can_edit);
  $('#brief-delete').classList.toggle('hidden',!p.can_delete);
  $('#project-access-fieldset').classList.toggle('hidden',!p.can_manage);
  $('#assignment-options').innerHTML=access.teams.map(t=>`<label class="checkbox-label"><input type="checkbox" value="${t.id}" ${(p.teams||[]).some(a=>a.id===t.id)?'checked':''}><span>${escapeHtml(t.name)}<small>${t.active_members} active members</small></span></label>`).join('')||'<p class="helper-text">No teams available.</p>';
  $('#assignment-user-search').value='';
  $('#individual-assignment-options').innerHTML=access.users.map(u=>`<label class="checkbox-label" data-access-user data-search="${escapeHtml((u.name+' '+u.username+' '+(u.team_name||'')).toLowerCase())}"><input type="checkbox" value="${u.id}" ${(p.individual_users||[]).some(a=>a.id===u.id)?'checked':''}><span>${escapeHtml(u.name)}${u.is_active?'':' (inactive)'}<small>${escapeHtml(u.username)} &middot; ${escapeHtml(u.team_name||'No team')}</small></span></label>`).join('')||'<p class="helper-text">No users available for individual assignment.</p>';
  $('#assignment-user-empty').classList.add('hidden');
  $('#project-contributors').innerHTML=history.contributors?.length?'<h4>Project contributors</h4>'+history.contributors.map(c=>`<article class="contributor-card"><strong>${escapeHtml(c.name)}</strong><span>${escapeHtml(c.teams || (c.admin_contribution?'Administrator':'Historical team not recorded'))}</span><small>${c.actions} recorded actions · Last contribution ${new Date(c.last_activity).toLocaleString('en-AU')}</small></article>`).join(''):'<p class="helper-text">No contributions recorded yet.</p>';
  renderProjectActivity(history);
  } catch(error) {if(request===workspaceState.briefRequest)dialog.close();throw error;}
  finally {if(request===workspaceState.briefRequest){dialog.classList.remove('brief-loading');dialog.removeAttribute('aria-busy');}}
}
function renderProjectActivity(history, append=false) {
  const old=append?(workspaceState.activityRows||[]):[];
  workspaceState.activityRows=[...new Map([...old,...history.activity].map(a=>[a.id,a])).values()].sort((a,b)=>b.id-a.id);
  workspaceState.activityNext=history.next_before_id;
  workspaceState.activityTotal=history.total_activity;
  const rows=workspaceState.activityRows;
  $('#project-activity').innerHTML=rows.length?rows.map(a=>`<article class="activity-entry"><strong>${escapeHtml(a.name||'Former user')} &middot; ${escapeHtml(a.action)}</strong><small>${escapeHtml(a.team_name_snapshot||(a.role_snapshot==='admin'?'Administrator':'Historical team not recorded'))} &middot; ${new Date(a.created_at).toLocaleString('en-AU')}</small>${a.details?`<p>${escapeHtml(a.details)}</p>`:''}</article>`).join(''):'<p class="helper-text">No activity recorded yet.</p>';
  let footer=$('#activity-pagination');
  if(!footer){footer=document.createElement('div');footer.id='activity-pagination';$('#project-activity').after(footer);}
  renderActivityPagination();
}
function renderActivityPagination() {
  const footer=$('#activity-pagination');if(!footer)return;
  footer.innerHTML=`<span>${(workspaceState.activityRows||[]).length} of ${workspaceState.activityTotal||0} recorded updates</span>${workspaceState.activityNext?'<button class="button secondary small" type="button" data-older-activity>Load older updates</button>':''}`;
}
async function loadOlderProjectActivity(button) {
  const pid=workspaceState.briefId,cursor=workspaceState.activityNext,request=workspaceState.briefRequest;
  if(!cursor||workspaceState.activityLoading)return;
  workspaceState.activityLoading=true;button.disabled=true;
  try {
    const history=await api(`/api/projects/${pid}/activity?before_id=${cursor}`);
    if(pid===workspaceState.briefId&&request===workspaceState.briefRequest)renderProjectActivity(history,true);
  } finally {workspaceState.activityLoading=false;button.disabled=false;}
}
async function refreshReadOnlyBrief() {
  const dialog=$('#project-brief-dialog'),pid=workspaceState.briefId,request=workspaceState.briefRequest;
  if(!dialog.open||!pid||workspaceState.briefProject?.can_edit||workspaceState.briefSyncBusy||workspaceState.activityLoading)return;
  workspaceState.briefSyncBusy=true;
  try {
    const result=await api(`/api/projects/${pid}/brief`);const history=result.history;
    if(!dialog.open||pid!==workspaceState.briefId||request!==workspaceState.briefRequest)return;
    const p=result.project,old=workspaceState.briefProject;
    // Permission changes need to rebuild disabled controls from server truth.
    if(p.can_edit!==old.can_edit||p.can_manage!==old.can_manage||p.can_delete!==old.can_delete){await openProjectBrief(pid);return;}
    workspaceState.briefProject=p;
    $('#brief-title').textContent=p.name;
    $('#brief-client').textContent=builderText(p, 'View project');
    renderBuilderEditor('brief-builders', projectBuilders(p), false);
    $('#brief-scope').value=p.scope_of_work||'';$('#brief-deadline').value=p.submission_deadline||'';$('#brief-status').value=p.status;
    $('#brief-review-deadline').value=p.review_deadline||'';syncReviewDeadline(p.can_edit);
    $('#brief-award-status').value=p.award_status||'';syncProjectOutcome(false);
    $('#brief-summary').innerHTML=`<div class="brief-meta">${projectStatus(p)}<span>Added by: ${escapeHtml(p.created_by_name||'Creator not recorded')}</span><span>Team: ${escapeHtml(teamNames(p))}</span>${individualNames(p)?`<span>Individual editors: ${escapeHtml(individualNames(p))}</span>`:''}</div><p class="helper-text">Read-only &middot; latest saved project information.</p>`;
    const next=workspaceState.activityNext,oldRows=workspaceState.activityRows||[];
    // Do not skip events if more than one page arrived between refreshes.
    const newestPage=history.activity,oldTop=oldRows[0]?.id;
    const gap=oldTop&&newestPage.length===200&&newestPage[newestPage.length-1].id>oldTop;
    if(gap){renderProjectActivity(history);return;}
    const added=newestPage.some(a=>!oldRows.some(b=>a.id===b.id));
    if(added){renderProjectActivity(history,true);workspaceState.activityNext=next;renderActivityPagination();}
  } finally {workspaceState.briefSyncBusy=false;}
}
function syncReviewDeadline(editable=workspaceState.briefProject?.can_edit) {
  const review=$('#brief-status').value==='in_review';
  $('#brief-review-field').classList.toggle('hidden',!review);
  $('#brief-review-deadline').disabled=!review||!editable;
  $('#brief-review-deadline').required=review&&Boolean(editable);
}
async function saveProjectWorkflow() {
  const p=workspaceState.briefProject;
  if(!p) throw new Error('Project no longer available');
  const payload={status:$('#brief-status').value,review_deadline:$('#brief-status').value==='in_review'?$('#brief-review-deadline').value:null,award_status:$('#brief-award-status').value,expected_revision:p.revision};
  if(p.can_manage) {payload.name=$('#brief-name').value;payload.scope_of_work=$('#brief-scope').value;payload.builders=readBuilderEditor('brief-builders');payload.submission_deadline=$('#brief-deadline').value;}
  if(p.can_manage) {
    payload.team_ids=$$('#assignment-options input:checked').map(input=>Number(input.value));
    payload.user_ids=$$('#individual-assignment-options input:checked').map(input=>Number(input.value));
  }
  await api(`/api/projects/${p.id}/workflow`,{method:'PATCH',body:payload});
  $('#project-brief-dialog').close(); await loadDashboard();
  if(state.view==='calendar') renderCalendar(); toast('Project updated');
}
async function deleteManagedProject() {
  const p=workspaceState.briefProject;
  if(!p?.can_delete || !confirm(`Delete “${p.name}” and all its estimate lines for everyone? This cannot be undone. Saved catalog items will remain.`)) return;
  const button=$('#brief-delete'); button.disabled=true;
  try {
    await api(`/api/projects/${p.id}`,{method:'DELETE',body:{expected_revision:p.revision}});
    $('#project-brief-dialog').close();
    if(state.projectId===p.id) {state.projectId=null;state.projectData=null;}
    await loadDashboard(false); renderCalendar(); toast('Project deleted');
  } finally {button.disabled=false;}
}
function renderProfile() {
  const u=state.user; if(!u) return;
  if(!u.must_change_password) loadMyTeam().catch(error=>{ $('#my-team-details').textContent=error.message; });
  $('#profile-form').reset();
  $('#profile-contact').value=u.contact_number||'';
  if(typeof resetProfilePhoto==='function')resetProfilePhoto(u);
  $('#profile-email').value=u.email||'';$('#profile-name').value=u.name; $('#profile-username').value=u.username;
  $('#profile-title').value=u.job_title; $('#profile-role').value=accountRoleLabel(u.role);
  $('#profile-homepage').value=u.preferred_homepage||'auto';
  $('#profile-homepage').disabled=false;
  $('#profile-homepage-note').textContent=`Currently opens ${u.homepage==='tenders'?'Tenders':'Estimator'}. Changes apply the next time you sign in.`;
  $('#password-setup-note').classList.toggle('hidden',!u.must_change_password);
  $('#profile-new-password').required=Boolean(u.must_change_password);
  $('#profile-current-password').required=Boolean(u.must_change_password);
  $('#profile-confirm-password').required=Boolean(u.must_change_password);
}
async function saveProfile() {
  const password=$('#profile-new-password').value;
  if (password!==$('#profile-confirm-password').value) throw new Error('The new passwords do not match');
  if(profilePhotoState.reading)throw new Error('Please wait for the photo to finish loading, then save.');
  const payload={email:$('#profile-email').value,contact_number:$('#profile-contact').value,name:$('#profile-name').value,username:$('#profile-username').value,job_title:$('#profile-title').value,homepage:$('#profile-homepage').value,password,current_password:$('#profile-current-password').value};
  if(profilePhotoState.dataUrl)payload.photo_data_url=profilePhotoState.dataUrl;
  else if(profilePhotoState.remove)payload.remove_photo=true;
  const controls=$$('input,button', $('#profile-form')), previous=controls.map(el=>el.disabled);
  profilePhotoState.busy=true;controls.forEach(el=>el.disabled=true);
  try {
    const result=await api('/api/auth/profile',{method:'PATCH',body:payload});
    const setup=state.user.must_change_password;
    setAccount(result.user,result.csrf_token);
    if (setup) await enterWorkspace(result); else { renderProfile(); await loadDashboard(); }
    toast('Profile saved');
  } finally {profilePhotoState.busy=false;controls.forEach((el,i)=>el.disabled=previous[i]);renderProfilePhoto();}
}

function openUserEditor(id=null) {
  const u=workspaceState.users.find(u=>u.id===Number(id));
  workspaceState.userId=u?.id||null;
  $('#user-form').reset();
  $('#delete-user-button').classList.toggle('hidden',!u);
  $('#delete-user-button').disabled=Boolean(u && u.id===state.user.id);
  $('#delete-user-button').title=u?.id===state.user.id?'You cannot delete your own signed-in account':'Delete login; preserve projects, notes and history';
  $('#user-dialog-title').textContent=u?'Edit user':'Add user';
  $('#user-name').value=u?.name||''; $('#user-username').value=u?.username||'';
  $('#user-email').value=u?.email||'';
  $('#user-contact').value=u?.contact_number||'';
  $('#user-title').value=u?.job_title||''; $('#user-role').value=u?.role||'user';
  $('#user-team').innerHTML='<option value="">No team</option>'+workspaceState.teams.map(t=>`<option value="${t.id}">${escapeHtml(t.name)}</option>`).join('');
  $('#user-team').value=u?.team_id||'';
  $('#user-membership-options').innerHTML=workspaceState.teams.map(t=>`<label class="checkbox-label"><input type="checkbox" value="${t.id}" ${(u?.team_ids||[]).includes(t.id)?'checked':''}><span>${escapeHtml(t.name)}</span></label>`).join('')||'<p class="helper-text">Create a team first.</p>';
  syncUserRole();
  $('#user-active').checked=u?Boolean(u.is_active):true;
  $('#user-active').disabled=!u;
  $('#user-password').required=!u;
  $('#user-password-note').textContent=u?'Leave the password blank to keep it. Enter a temporary password to reset access; the user chooses a new one at sign-in.':'The user chooses a new password at their next sign-in.';
  $('#user-dialog').showModal();
}
async function saveUser() {
  const id=workspaceState.userId;
  const payload={email:$('#user-email').value,contact_number:$('#user-contact').value,name:$('#user-name').value,username:$('#user-username').value,job_title:$('#user-title').value,role:$('#user-role').value,team_id:$('#user-role').value==='admin'?null:Number($('#user-team').value)||null};
  payload.team_ids=payload.role==='admin'?[]:[...new Set([...$$('#user-membership-options input:checked').map(el=>Number(el.value)),...(payload.team_id?[payload.team_id]:[])])];
  if (id) payload.is_active=$('#user-active').checked;
  if ($('#user-password').value) payload.password=$('#user-password').value;
  await api(id?`/api/users/${id}`:'/api/users',{method:id?'PATCH':'POST',body:payload});
  $('#user-dialog').close();
  if (id===state.user.id) {
    try { const result=await api('/api/auth/session'); setAccount(result.user,result.csrf_token); }
    catch(error) { showLogin(); toast('Your account changed. Sign in again.'); return; }
  }
  await loadUsers(); await loadDashboard(false); await loadTeamWorkload(true).catch(()=>{}); toast(id?'User updated':'User created');
}

function syncUserRole() {
  const admin=$('#user-role').value==='admin';
  $('#user-team').disabled=admin;
  $('#user-memberships-fieldset').disabled=admin;
  if(admin) $('#user-team').value='';
  $('#user-team-note').textContent=admin?'Admins can manage every project and have no team.':$('#user-role').value==='pseudo_admin'?'Pseudo Admins can manage all projects and belong to multiple teams. Only full Admins can manage users and app settings.':'A user can belong to multiple teams. The primary team is used for defaults; all memberships grant their team access.';
}
function openTeamEditor(id=null) {
  const team=workspaceState.teams.find(t=>t.id===Number(id)); workspaceState.teamId=team?.id||null;
  $('#team-form').reset(); $('#team-dialog-title').textContent=team?'Edit team':'Add team'; $('#team-name').value=team?.name||'';
  $('#team-uses-estimator').checked=team?.uses_estimator??true;
  $('#team-default-homepage').value=team?.default_homepage||'estimator';
  $('#team-member-options').innerHTML=workspaceState.users.filter(u=>['user','pseudo_admin'].includes(u.role)).map(u=>`<label class="checkbox-label"><input type="checkbox" value="${u.id}" ${(u.team_ids||[]).includes(team?.id)?'checked':''}><span>${escapeHtml(u.name)}<small>${escapeHtml(u.team_name||'No team')}${u.is_active?'':' · Inactive'}</small></span></label>`).join('')||'<p class="helper-text">Add a user first.</p>';
  $('#team-dialog').showModal();
}
async function saveTeam() {
  const id=workspaceState.teamId;
  await api(id?`/api/teams/${id}`:'/api/teams',{method:id?'PATCH':'POST',body:{name:$('#team-name').value,uses_estimator:$('#team-uses-estimator').checked,default_homepage:$('#team-default-homepage').value,member_ids:$$('#team-member-options input:checked').map(i=>Number(i.value))}});
  $('#team-dialog').close(); await loadUsers(); await loadDashboard(false); workspaceState.teamSummaryFetched=0; await loadTeamSummary(true).catch(()=>{}); toast('Team settings saved');
}
async function refreshBoard() {
  if(workspaceState.boardRefreshing)return;
  const uid=state.user?.id;
  workspaceState.boardRefreshing=true;
  try{
    const session=await api('/api/auth/session');
    if(uid!==state.user?.id)return;
    setAccount(session.user,session.csrf_token);
    if(session.user.must_change_password){setView('profile',false);return;}
    const result=await api('/api/projects');
    if(uid!==state.user?.id)return;
    if (JSON.stringify(state.projects) === JSON.stringify(result.projects)) {
      if (state.view === 'home' && workspaceState.filter === 'recent' &&
          $('#project-period-filter').dataset.rangeStart !== projectBoardPeriod('').start) renderProjectBoard();
      return;
    }
    state.projects=result.projects;renderProjectSelect();
    if(state.view==='home')renderHome();
    if(state.view==='calendar')renderCalendar();
  }finally{workspaceState.boardRefreshing=false;}
}

async function loadMyTeam() {
  $('#profile-team-title').textContent=workspaceAdmin(state.user.role)?'Teams overview':'My team';
  const teams=await loadTeams();
  $('#my-team-details').innerHTML=teams.length?teams.map(t=>`<article class="team-card"><h3>${escapeHtml(t.name)}</h3><p>${t.members.filter(m=>m.is_active).length} active members</p><ul class="member-list">${t.members.map(m=>`<li><strong>${escapeHtml(m.name)}${m.id===state.user.id?' (you)':''}</strong><span>${escapeHtml(m.username)}${m.is_active?'':' · Inactive'}</span></li>`).join('')||'<li>No members yet</li>'}</ul></article>`).join(''):'<p class="helper-text">You are not currently assigned to a team. Your administrator can update your membership.</p>';
}
function updateNoteBadge(id,count) {
  workspaceState.noteCounts[id]=count;
  const button=$(`[data-project-notes="${id}"]`);
  if(!button) return;
  $('.note-unread-dot',button)?.classList.toggle('hidden',!count);
  button.setAttribute('aria-label',count?`Add Note — ${count} unread notes`:'Add Note');
  button.title=count?`${count} unread note${count===1?'':'s'}`:'Open shared project notes';
}
async function refreshNoteBadge(id) {
  if(workspaceState.noteReadPending[id]) return;
  const userId=state.user?.id, request=(workspaceState.noteStatusRequests[id]||0)+1;
  workspaceState.noteStatusRequests[id]=request;
  const result=await api(`/api/projects/${id}/notes/status`);
  if(state.user?.id===userId && workspaceState.noteStatusRequests[id]===request && !workspaceState.noteReadPending[id]) updateNoteBadge(id,result.unread_count);
}
async function acknowledgeDisplayedNotes(id,notes) {
  if(!$('#notes-dialog').open || document.hidden || id!==workspaceState.notesProjectId) return;
  const userId=state.user?.id, request=(workspaceState.noteStatusRequests[id]||0)+1;
  workspaceState.noteStatusRequests[id]=request;
  workspaceState.noteReadPending[id]=(workspaceState.noteReadPending[id]||0)+1;
  try {
    const result=await api(`/api/projects/${id}/notes/read`,{method:'POST',body:{note_ids:notes.map(n=>n.id)}});
    if(state.user?.id===userId && workspaceState.noteStatusRequests[id]===request) updateNoteBadge(id,result.unread_count);
  } finally {
    if(state.user?.id===userId) workspaceState.noteReadPending[id]--;
  }
}
async function loadProjectNotes() {
  const id=workspaceState.notesProjectId, request=++workspaceState.notesRequest;
  const result=await api(`/api/projects/${id}/notes`);
  if(request!==workspaceState.notesRequest || id!==workspaceState.notesProjectId) return;
  $('#notes-form').classList.toggle('hidden',!result.can_edit);
  $('#notes-readonly').classList.toggle('hidden',Boolean(result.can_edit));
  renderProjectNotes(result.notes);
  await acknowledgeDisplayedNotes(id,result.notes);
}
function renderProjectNotes(notes) {
  $('#project-notes-list').innerHTML=notes.length?notes.map(n=>`<article class="shared-note"><header><div><strong>${escapeHtml(n.author_name)}</strong><small>${new Date(n.created_at).toLocaleString('en-AU')}</small></div>${n.can_delete?`<button type="button" class="button secondary small danger-text" data-remove-note="${n.id}">Remove</button>`:''}</header><p>${escapeHtml(n.body)}</p></article>`).join(''):'<p class="helper-text">No project notes yet.</p>';
}
async function openProjectNotes(id) {
  workspaceState.notesProjectId=Number(id); $('#notes-form').reset();
  const project=state.projectData?.project?.id===Number(id)?state.projectData.project:state.projects.find(p=>p.id===Number(id));
  $('#notes-form').classList.toggle('hidden',!project?.can_edit);
  $('#notes-readonly').classList.toggle('hidden',Boolean(project?.can_edit));
  $('#notes-title').textContent=project?.name||'Important notes';
  $('#project-notes-list').textContent='Loading notes…';
  if(!$('#notes-dialog').open) $('#notes-dialog').showModal();
  await loadProjectNotes(); if(project?.can_edit)$('#note-body').focus();
}
async function saveProjectNote() {
  const id=workspaceState.notesProjectId;
  const result=await api(`/api/projects/${id}/notes`,{method:'POST',body:{body:$('#note-body').value}});
  if(id!==workspaceState.notesProjectId) return;
  workspaceState.notesRequest++;
  $('#note-body').value=''; renderProjectNotes(result.notes); await acknowledgeDisplayedNotes(id,result.notes); toast('Note shared with the project');
}
async function removeProjectNote(button) {
  if(!confirm('Remove this note for everyone?')) return;
  const id=workspaceState.notesProjectId; button.disabled=true;
  try {
    const result=await api(`/api/projects/${id}/notes/${Number(button.dataset.removeNote)}`,{method:'DELETE',body:{}});
    if(id===workspaceState.notesProjectId) {workspaceState.notesRequest++; renderProjectNotes(result.notes); await acknowledgeDisplayedNotes(id,result.notes);}
  } finally {button.disabled=false;}
}

function renderCalendar() {
  hideEstimatorCalendarPreview();
  const month=workspaceState.month;
  const y=month.getFullYear(), m=month.getMonth(), prefix=localDateKey(month).slice(0,7);
  if(workspaceState.calendarDay&&!workspaceState.calendarDay.startsWith(prefix))workspaceState.calendarDay='';
  $('#calendar-month').textContent=month.toLocaleDateString('en-AU',{month:'long',year:'numeric'});
  $('#calendar-month-picker').value=prefix;
  const offset=(new Date(y,m,1).getDay()+6)%7;
  const dayCount=new Date(y,m+1,0).getDate();
  const cells=Math.ceil((offset+dayCount)/7)*7;
  let html=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((d,i)=>`<div class="calendar-weekday ${i>=5?'is-weekend':''}"><span>${d}</span>${i>=5?'<small>Off day</small>':''}</div>`).join('');
  const projects=state.projects.filter(p=>p.submission_deadline);
  const reviews=state.projects.filter(p=>p.status==='in_review'&&p.review_deadline);
  for(let i=0;i<cells;i++) {
    const day=new Date(y,m,i-offset+1), key=localDateKey(day);
    const items=projects.filter(p=>p.submission_deadline===key).map(p=>({project:p,reviewOnly:false}));
    const weekend=day.getDay()===0||day.getDay()===6, today=key===localDateKey();
    items.push(...reviews.filter(p=>p.review_deadline===key&&p.submission_deadline!==key).map(p=>({project:p,reviewOnly:true})));
    const event=({project:p,reviewOnly})=>{
      const review=p.status==='in_review',reviewToday=review&&p.review_deadline===key;
      const label=reviewOnly?'Review due':reviewToday?'Submission · Review due':'Submission due';
      return `<button class="calendar-event ${reviewOnly||reviewToday?'is-review':['submitted','closed'].includes(p.status)?'done':isOverdue(p)?'late':p.is_assigned?'assigned':''}" type="button" data-project-brief="${p.id}" data-calendar-preview="${p.id}" data-calendar-date="${key}" data-event-kind="${reviewOnly?'review':'submission'}" aria-label="${escapeHtml(p.name+' · '+label+' · '+dateLabel(key)+' · '+(statusNames[p.status]||p.status))}"><span class="calendar-event-label">${escapeHtml(p.name)}</span>${reviewToday?`<span class="calendar-review-stamp">${label}</span>`:''}</button>`;
    };
    html+=`<div class="calendar-day ${weekend?'is-weekend':''} ${day.getMonth()!==m?'outside-month':''} ${today?'is-today':''} ${key===workspaceState.calendarDay?'is-selected':''}" data-calendar-day="${key}"><button type="button" class="calendar-date-button" data-calendar-select="${key}" aria-label="${escapeHtml(dateLabel(key))}${today?', today':''}${weekend?', off day':''}; ${items.length} deadline${items.length===1?'':'s'}" aria-pressed="${key===workspaceState.calendarDay}"${today?' aria-current="date"':''}><time datetime="${key}">${day.getDate()}</time></button><div class="calendar-day-events">${items.slice(0,2).map(event).join('')}${items.length>2?`<button type="button" class="calendar-more-events" data-calendar-select="${key}" aria-label="Show all ${items.length} deadlines for ${escapeHtml(dateLabel(key))}">+${items.length-2} more</button>`:''}</div></div>`;
  }
  $('#calendar-grid').innerHTML=html;
  const monthProjects=projects.filter(p=>p.submission_deadline.startsWith(prefix)).sort((a,b)=>a.submission_deadline.localeCompare(b.submission_deadline));
  // Monetary totals and counts use submission dates only, never review entries.
  renderCalendarSummary(monthProjects);
}
function selectEstimatorCalendarDate(key,scroll=true) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(key))return;
  const [year,month,day]=key.split('-').map(Number),date=new Date(year,month-1,day);
  if(localDateKey(date)!==key)return;
  workspaceState.calendarDay=key;
  workspaceState.month=new Date(year,month-1,1);
  renderCalendar();
  if(scroll)$('#calendar-agenda').scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'nearest'});
}
let estimatorCalendarPreviewTarget=null,estimatorCalendarPreviewTimer=null;
function hideEstimatorCalendarPreview() {
  if(estimatorCalendarPreviewTimer!==null)clearTimeout(estimatorCalendarPreviewTimer);
  estimatorCalendarPreviewTimer=null;
  estimatorCalendarPreviewTarget?.removeAttribute('aria-describedby');
  estimatorCalendarPreviewTarget=null;
  const preview=document.getElementById?.('estimator-calendar-preview');
  if(preview)preview.hidden=true;
}
function estimatorCalendarPreviewContent(project,key,kind) {
  const review=project.status==='in_review'&&project.review_deadline===key;
  const label=kind==='review'?'Review deadline':review?'Submission and review deadline':'Submission deadline';
  const row=(name,value)=>`<div><dt>${name}</dt><dd>${escapeHtml(value)}</dd></div>`;
  let details=row('Builder',builderText(project,'Not assigned'))+row('Team',teamNames(project));
  const people=(project.individual_users||[]).map(person=>person.name).filter(Boolean).join(', ');
  details+=row('Estimator',people||project.owner_name||project.created_by_name||'Not recorded');
  details+=row('Progress',statusNames[project.status]||project.status||'Not recorded');
  if(project.award_status)details+=row('Result',project.award_status==='won'?'Won':project.award_status==='lost'?'Lost':'Not recorded');
  const totals=project.totals;
  if(project.can_view!==false&&totals){
    const money=key=>`${project.currency||'AUD'} ${fmtMoney(totals[key]||0,project.currency)}`;
    details+=row('Labour allowance',`${fmtNumber(totals.hours||0,2)} hrs`)+row('Labour price',money('labor'))+row('Material cost',money('material'))+row('Estimate / quoted value',money('quoted'));
  }
  return `<header class="calendar-preview-heading ${review?'is-review':''}"><span class="calendar-preview-type">${label}</span></header><div class="calendar-preview-body"><h3>${escapeHtml(project.name)}</h3><p class="calendar-preview-date">${escapeHtml(dateLabel(key))}</p><dl>${details}</dl><p class="calendar-preview-hint">Click the entry to open this project.</p></div>`;
}
function showEstimatorCalendarPreview(target) {
  clearTimeout(estimatorCalendarPreviewTimer);
  if(target===estimatorCalendarPreviewTarget)return;
  const project=state.projects.find(p=>String(p.id)===target.dataset.calendarPreview);
  if(!project)return;
  hideEstimatorCalendarPreview();
  let preview=document.getElementById('estimator-calendar-preview');
  if(!preview){
    preview=document.createElement('aside');preview.id='estimator-calendar-preview';preview.className='estimator-calendar-preview';preview.setAttribute('role','tooltip');
    preview.addEventListener('pointerenter',()=>clearTimeout(estimatorCalendarPreviewTimer));
    preview.addEventListener('pointerleave',()=>{if(!estimatorCalendarPreviewTarget?.contains(document.activeElement))hideEstimatorCalendarPreview();});
    document.body.appendChild(preview);
  }
  preview.innerHTML=estimatorCalendarPreviewContent(project,target.dataset.calendarDate,target.dataset.eventKind);
  preview.hidden=false;preview.style.left='12px';preview.style.top='12px';
  const anchor=target.getBoundingClientRect(),box=preview.getBoundingClientRect(),gap=8,margin=12;
  const maxLeft=Math.max(margin,window.innerWidth-box.width-margin),maxTop=Math.max(margin,window.innerHeight-box.height-margin);
  const top=anchor.bottom+gap+box.height<=window.innerHeight-margin?anchor.bottom+gap:anchor.top-box.height-gap;
  preview.style.left=`${Math.min(maxLeft,Math.max(margin,anchor.left))}px`;
  preview.style.top=`${Math.min(maxTop,Math.max(margin,top))}px`;
  estimatorCalendarPreviewTarget=target;target.setAttribute('aria-describedby',preview.id);
}

function bindWorkspaceEvents() {
  setInterval(async()=>{
    if(!state.user || state.user.must_change_password || document.hidden || state.apiPendingCount || workspaceState.notesSyncBusy) return;
    workspaceState.notesSyncBusy=true;
    try {
      if($('#notes-dialog').open) await loadProjectNotes();
      else if(state.view==='estimate' && state.projectId) await refreshNoteBadge(state.projectId);
    } catch(_) {} finally {workspaceState.notesSyncBusy=false;}
  },45000+Math.random()*5000);
  // The project brief is refreshed on navigation as well. Do not continuously
  // fetch it every 30 seconds while a user is editing an estimate.
  let briefRefreshPending=false;
  setInterval(async()=>{
    if(briefRefreshPending || !state.user || state.user.must_change_password || document.hidden || state.apiPendingCount || $('dialog[open]'))return;
    if(!['home','calendar'].includes(state.view) || !workspaceState.briefId)return;
    briefRefreshPending=true;
    try{await refreshReadOnlyBrief();}catch(_){}finally{briefRefreshPending=false;}
  },90000+Math.random()*15000);

  $('#notes-form').addEventListener('submit',event=>submitWithButton(event,saveProjectNote));
  $('#refresh-notes').addEventListener('click',()=>loadProjectNotes().catch(error=>toast(error.message,true)));
  setInterval(()=>{
    if(state.user && !state.user.must_change_password && ['home','calendar'].includes(state.view) && !document.hidden && !state.apiPendingCount && !$('dialog[open]')) refreshBoard().catch(()=>{});
  },60000+Math.random()*10000);
  $('#login-form').addEventListener('submit',event=>submitWithButton(event,async()=>{
    $('#login-error').textContent='';$('#login-form').setAttribute('aria-busy','true');$('#login-submit').textContent='Signing in…';
    try {
      const result=await api('/api/auth/login',{method:'POST',body:{username:$('#login-username').value,password:$('#login-password').value}});
      $('#login-password').value=''; await enterWorkspace(result);
    } catch(error) { $('#login-error').textContent=error.message; }
    finally {$('#login-form').removeAttribute('aria-busy');$('#login-submit').innerHTML='Sign in <span aria-hidden="true">→</span>';} 
  }));
  $('#logout-button').addEventListener('click',async()=>{
    try { await api('/api/auth/logout',{method:'POST',body:{}}); showLogin(); }
    catch(error) { toast(error.message,true); }
  });
  $('#profile-form').addEventListener('submit',event=>submitWithButton(event,saveProfile));
  $('#user-form').addEventListener('submit',event=>submitWithButton(event,saveUser));
  $('#assignment-user-search').addEventListener('input',()=>{
    const term=$('#assignment-user-search').value.trim().toLowerCase();
    const choices=$$('#individual-assignment-options [data-access-user]');
    choices.forEach(el=>el.classList.toggle('hidden',!el.dataset.search.includes(term)));
    $('#assignment-user-empty').classList.toggle('hidden',!choices.length||choices.some(el=>!el.classList.contains('hidden')));
  });
  $('#assignment-user-search').addEventListener('keydown',event=>{if(event.key==='Enter')event.preventDefault();});
  $('#brief-edit-title').addEventListener('click',()=>{if(!workspaceState.briefProject?.can_manage)return;$('#brief-title').classList.add('hidden');$('#brief-name').classList.remove('hidden');$('#brief-name').focus();$('#brief-name').select();});
  $('#brief-status').addEventListener('change',()=>syncReviewDeadline());
  document.addEventListener('change',event=>{const picker=event.target.closest('[data-project-progress]');if(picker)changeEstimateProgress(Number(picker.dataset.projectProgress),picker.value).catch(error=>toast(error.message,true));});
  $('#project-workflow-form').addEventListener('submit',event=>submitWithButton(event,saveProjectWorkflow));
  $('#team-form').addEventListener('submit',event=>submitWithButton(event,saveTeam));
  $('#add-team').addEventListener('click',()=>openTeamEditor());
  $('#user-role').addEventListener('change',syncUserRole);
  $('#brief-delete').addEventListener('click',()=>deleteManagedProject().catch(error=>toast(error.message,true)));
  $('#add-user').addEventListener('click',()=>openUserEditor());
  $('#project-search').addEventListener('input',event=>{
    const searching=Boolean(event.target.value.trim());
    if(searching && !workspaceState.searchAllActive){
      workspaceState.filterBeforeSearch=workspaceState.filter;
      workspaceState.searchAllActive=true;
      workspaceState.filter='all';
    }else if(!searching && workspaceState.searchAllActive){
      workspaceState.filter=workspaceState.filterBeforeSearch||'recent';
      workspaceState.searchAllActive=false;
      workspaceState.filterBeforeSearch=null;
    }
    renderProjectBoard();
  });
  $('#workload-refresh').addEventListener('click',()=>loadTeamSummary(true).catch(()=>{}));
  $('#team-summary-mode').addEventListener('change',event=>{
    workspaceState.summaryMode=event.target.value==='week'?'week':'month';
    workspaceState.summaryPeriod='';renderTeamSummary();loadTeamSummary(true).catch(()=>{});
  });
  $('#team-summary-period').addEventListener('change',event=>{
    if(!event.target.value)return;
    workspaceState.summaryPeriod=event.target.value;renderTeamSummary();loadTeamSummary(true).catch(()=>{});
  });
  $('#project-board-month').addEventListener('change',event=>{
    const month = event.target.value;
    if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return;
    workspaceState.boardMonth = month;
    setProjectBoardFilter(month ? 'month' : 'recent');
  });
  $('#project-board-reset-month').addEventListener('click', () => setProjectBoardFilter('recent'));
  $('#project-sort').addEventListener('change',event=>{
    const value=event.target.value;if(!['recent','name','name-desc','deadline','deadline-desc','newest','cost-high','cost-low'].includes(value))return;
    workspaceState.boardSort=value;
    try{localStorage.setItem('conest-project-sort-v31-'+state.user.id,value);}catch(_){}
    renderProjectBoard();
  });
  $('#project-view-style').addEventListener('change',event=>{
    const value=event.target.value;if(!['cards','list'].includes(value))return;
    workspaceState.boardView=value;
    try{localStorage.setItem('conest-project-view-'+state.user.id,value);}catch(_){}
    renderProjectBoard();
  });
  $('#open-calendar').addEventListener('click',event=>{if(event.currentTarget.tagName!=='A')setView('calendar');});
  $('#brief-open-estimate').addEventListener('click',event=>{ if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return; $('#project-brief-dialog').close(); if(event.currentTarget.tagName!=='A')openProject(workspaceState.briefId).catch(error=>toast(error.message,true)); });
  const changeCalendarMonth=delta=>{workspaceState.calendarDay='';workspaceState.month=new Date(workspaceState.month.getFullYear(),workspaceState.month.getMonth()+delta,1);renderCalendar();};
  $('#calendar-prev').addEventListener('click',()=>changeCalendarMonth(-1));
  $('#calendar-next').addEventListener('click',()=>changeCalendarMonth(1));
  $('#calendar-today').addEventListener('click',()=>selectEstimatorCalendarDate(localDateKey()));
  $('#calendar-month-picker').addEventListener('change',event=>{
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(event.target.value))return;
    const [year,month]=event.target.value.split('-').map(Number);
    workspaceState.month=new Date(year,month-1,1);workspaceState.calendarDay='';renderCalendar();
  });
  $('#calendar-grid').addEventListener('click',event=>{
    const select=event.target.closest('[data-calendar-select]');
    if(select)selectEstimatorCalendarDate(select.dataset.calendarSelect);
    else if(!event.target.closest('button,a')){
      const cell=event.target.closest('[data-calendar-day]');if(cell)selectEstimatorCalendarDate(cell.dataset.calendarDay);
    }
  });
  $('#calendar-agenda').addEventListener('click',event=>{if(event.target.closest('[data-calendar-month-agenda]')){workspaceState.calendarDay='';renderCalendar();}});
  document.addEventListener('pointerover',event=>{const target=event.target.closest('[data-calendar-preview]');if(target)showEstimatorCalendarPreview(target);});
  document.addEventListener('pointerout',event=>{
    const target=event.target.closest('[data-calendar-preview]');
    if(target&&!target.contains(event.relatedTarget)&&!target.contains(document.activeElement))estimatorCalendarPreviewTimer=setTimeout(hideEstimatorCalendarPreview,140);
  });
  document.addEventListener('focusin',event=>{const target=event.target.closest('[data-calendar-preview]');if(target)showEstimatorCalendarPreview(target);});
  document.addEventListener('focusout',event=>{if(estimatorCalendarPreviewTarget?.contains(event.target)&&!estimatorCalendarPreviewTarget.contains(event.relatedTarget))hideEstimatorCalendarPreview();});
  document.addEventListener('keydown',event=>{if(event.key==='Escape')hideEstimatorCalendarPreview();});
  document.addEventListener('click',hideEstimatorCalendarPreview);
  window.addEventListener('resize',hideEstimatorCalendarPreview);
  document.addEventListener('scroll',event=>{if(!document.getElementById('estimator-calendar-preview')?.contains(event.target))hideEstimatorCalendarPreview();},{capture:true,passive:true});
  document.addEventListener('click',event=>{
    if(event.target.closest('[data-workload-retry]'))loadTeamSummary(true).catch(()=>{});
    const older=event.target.closest('[data-older-activity]');
    if(older)loadOlderProjectActivity(older).catch(error=>toast(error.message,true));
    const note=event.target.closest('[data-project-notes]');
    if(note) openProjectNotes(note.dataset.projectNotes).catch(error=>toast(error.message,true));
    const removeNote=event.target.closest('[data-remove-note]');
    if(removeNote) removeProjectNote(removeNote).catch(error=>toast(error.message,true));
    const brief=event.target.closest('[data-project-brief]');
    if (brief) openProjectBrief(brief.dataset.projectBrief).catch(error=>toast(error.message,true));
    const open=event.target.closest('[data-open-project]');
    if (open && open.tagName!=='A') openProject(open.dataset.openProject).catch(error=>toast(error.message,true));
    const performance=event.target.closest('[data-performance]');
    if(performance)openPerformance(performance.dataset.performance);
    const user=event.target.closest('[data-edit-user]');
    if(user) openUserEditor(user.dataset.editUser);
    const removedTeam=event.target.closest('[data-delete-team]');
    if(removedTeam && confirm('Delete this team? Members become unassigned and team-based project access is removed. Users and projects are kept.')) {
      api(`/api/teams/${removedTeam.dataset.deleteTeam}`,{method:'DELETE'}).then(async()=>{await loadUsers();await loadDashboard(false);toast('Team deleted');}).catch(error=>toast(error.message,true));
    }
    const team=event.target.closest('[data-edit-team]');
    if(team) openTeamEditor(team.dataset.editTeam);
    const refresh=event.target.closest('[data-refresh-estimate]');
    if(refresh) loadProject(Number(refresh.dataset.refreshEstimate),{force:true}).catch(error=>toast(error.message,true));
    const filter=event.target.closest('[data-filter]');
    if (filter) setProjectBoardFilter(filter.dataset.filter);
  });
}

;
/* productivity.js */
/* Productivity tools keep draft fields intact during background refreshes. */
const productivityState={tab:Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'),presence:null,presenceProject:null,busy:false,revisionProject:null,revisionVersion:null,priceItem:null,preview:null,reminderRequest:0};
async function loadReminders(force=false){
  const uid=state.user?.id;if(!uid)return;
  if(!force && productivityState.reminderUser===uid && Date.now()-(productivityState.reminderFetched||0)<45000)return;
  if(productivityState.reminderPending && productivityState.reminderUser===uid)return productivityState.reminderPending;
  const request=++productivityState.reminderRequest;
  productivityState.reminderUser=uid;
  const task=(async()=>{
    const result=await api('/api/reminders');
    if(uid!==state.user?.id||request!==productivityState.reminderRequest)return;
    workspaceState.reminderRows=result.reminders;
    productivityState.reminderFetched=Date.now();
    renderSchedule();
  })();
  productivityState.reminderPending=task;
  try{return await task;}finally{if(productivityState.reminderPending===task)productivityState.reminderPending=null;}
}

function renderCollaboration(){
  const data=productivityState.presence,pid=state.projectId,box=$('#collaboration-status');
  if(!pid||productivityState.presenceProject!==pid||!data){box.innerHTML='';return;}
  const others=data.people.filter(p=>p.id!==state.user?.id);
  const changed=data.revision>Number(state.projectData?.project.revision||0);
  box.innerHTML=`<span>${others.length?`Also viewing: ${others.map(p=>escapeHtml(p.name)).join(', ')}`:'You are the only active viewer'}</span>${changed?`<div class="change-alert">${escapeHtml(data.updated_by||'A colleague')} updated this estimate. Your unsaved fields are kept. <button class="button secondary small" data-refresh-estimate="${pid}">Review latest changes</button></div>`:''}`;
}
async function pollPresence(){
  if(state.apiPendingCount||productivityState.busy||!state.user||state.user.must_change_password||document.hidden)return;
  const pid=state.view==='estimate'?state.projectId:null,uid=state.user.id;
  productivityState.busy=true;
  try{
    if(productivityState.presenceProject&&productivityState.presenceProject!==pid){
      await api(`/api/projects/${productivityState.presenceProject}/presence`,{method:'POST',body:{tab_id:productivityState.tab,leave:true}}).catch(()=>{});
      productivityState.presenceProject=null;productivityState.presence=null;
    }
    if(pid){
      const result=await api(`/api/projects/${pid}/presence`,{method:'POST',body:{tab_id:productivityState.tab}});
      if(state.user?.id===uid&&state.projectId===pid){
        productivityState.presenceProject=pid;productivityState.presence=result;
        const project=state.projectData?.project;
        const permissionChanged=typeof result.can_edit==='boolean'&&result.can_edit!==project?.can_edit;
        const changed=result.revision>Number(project?.revision||0);
        if((permissionChanged||(!project?.can_edit&&changed))&&!$('dialog[open]')){
          const scroll=window.scrollY;await loadProject(pid);window.scrollTo({top:scroll,behavior:'instant'});
        }
        renderCollaboration();
      }
    }
  }finally{productivityState.busy=false;}
}
async function loadBackups(){
  const result=await api('/api/backups');
  $('#backup-list').innerHTML=result.backups.length?result.backups.map(b=>{
    const encrypted=b.encrypted===true||String(b.name).endsWith('.db.enc');
    const protection=encrypted?'Encrypted':'Legacy unencrypted';
    return `<article class="tool-row"><div><strong>${b.database==='tenders'?'Tenders':'Catalog / Estimator'} · ${escapeHtml(b.reason||'Backup')}</strong><small>${escapeHtml(b.created_at||b.name)} · ${(b.bytes/1048576).toFixed(1)} MB · ${protection}</small></div><a class="button secondary small" href="/api/backups/${encodeURIComponent(b.name)}/download" title="${encrypted?'Download encrypted backup (.db.enc)':'Download legacy unencrypted backup (.db)'}">Download</a>${b.database==='tenders'?'':`<button class="button secondary small" data-restore-backup="${escapeHtml(b.name)}">Restore</button>`}</article>`;
  }).join(''):'<p>No backups yet. New backups are encrypted. Daily backups are scheduled for 12:10 am server time.</p>';
}
async function openRevisions(pid){
  productivityState.revisionProject=Number(pid);
  productivityState.revisionVersion=state.projectData?.project.id===Number(pid)?state.projectData.project.revision:null;
  productivityState.revisionRows=[];productivityState.revisionSelectedId=null;productivityState.revisionRequest=(productivityState.revisionRequest||0)+1;
  $('#revision-label').value='';$('#revision-comparison').innerHTML='<div class="revision-empty"><h3>Choose a saved revision</h3><p>Select <strong>View</strong> to see the estimate as it was saved, or <strong>Compare</strong> to review changes.</p></div>';
  $('#revision-form').classList.toggle('hidden',!state.projectData?.project.can_edit);
  $('#revision-list').textContent='Loading…';$('#revision-dialog').showModal();
  const result=await api(`/api/projects/${pid}/revisions`);
  if(productivityState.revisionProject===Number(pid))renderRevisions(result.revisions);
}
function revisionRow(id){return (productivityState.revisionRows||[]).find(row=>Number(row.id)===Number(id));}
function markSelectedRevision(id,mode){
 productivityState.revisionSelectedId=Number(id);
 $$('#revision-list .revision-entry').forEach(entry=>{
  const selected=Number(entry.dataset.revisionId)===Number(id);
  entry.classList.toggle('selected',selected);
  entry.querySelectorAll('[data-view-revision],[data-compare-revision]').forEach(button=>button.setAttribute('aria-pressed',String(selected && (mode==='view'?button.hasAttribute('data-view-revision'):button.hasAttribute('data-compare-revision')))));
 });
}
function revisionEstimateAction(row){
 if(!row.can_open)return '';
 const label='Open as estimate';
 const title='Open the editable revision estimate in a new tab';
 if(row.working_project_id){
  return `<a class="button primary small" href="${pageAddress('estimate',row.working_project_id)}" target="_blank" rel="noopener" title="${title}">${label}</a>`;
 }
 return `<button type="button" class="button primary small" data-open-revision="${Number(row.id)}" title="${title}">${label}</button>`;
}
async function openRevisionEstimate(button){
 const pid=productivityState.revisionProject;
 const rid=Number(button.dataset.openRevision);
 const row=revisionRow(rid);
 if(!row?.can_open||button.disabled)return;
 button.disabled=true;
 // Reserve the tab during the click so opening it does not depend on network timing.
 const tab=window.open('about:blank','_blank');
 try{
  if(tab)tab.opener=null;
  const result=await api(`/api/projects/${pid}/revisions/${rid}/open`,{method:'POST',body:{}});
  const projectId=Number(result.project_id);
  if(!Number.isSafeInteger(projectId)||projectId<=0)throw new Error('Unable to open the revision estimate.');
  row.working_project_id=projectId;
  if(productivityState.revisionProject===pid)renderRevisions(productivityState.revisionRows);
  if(tab&&!tab.closed){
   const url=new URL(location.href);
   url.hash=pageAddress('estimate',projectId);
   tab.location.replace(url.href);
  }else{
   toast('Revision estimate ready. Select Open as estimate to open its tab.');
  }
 }catch(error){
  if(tab&&!tab.closed)tab.close();
  throw error;
 }finally{
  button.disabled=false;
 }
}
function renderRevisions(rows){
 rows=rows||[];
 productivityState.revisionRows=rows;
 const selected=productivityState.revisionSelectedId;
 if(selected&&!revisionRow(selected)){
  productivityState.revisionSelectedId=null;
  $('#revision-comparison').innerHTML='<div class="revision-empty"><h3>Choose a saved revision</h3><p>Select View to inspect the estimate, or Compare to review changes.</p></div>';
 }
 $('#revision-list').innerHTML=rows.length?`<div class="revision-list-heading"><h3>Saved revisions</h3><span class="pill">${rows.length}</span></div>`+rows.map(r=>`<article class="revision-entry${Number(r.id)===Number(productivityState.revisionSelectedId)?' selected':''}" data-revision-id="${Number(r.id)}"><div class="revision-entry-heading"><strong>${escapeHtml(r.label)}</strong><small>${escapeHtml(r.author||'Unknown')} · ${escapeHtml(new Date(r.created_at).toLocaleString('en-AU'))}</small><b>${escapeHtml(r.currency)} ${fmtMoney(r.quoted,r.currency)}</b></div><div class="revision-entry-actions">${revisionEstimateAction(r)}<button type="button" class="button secondary small" data-view-revision="${Number(r.id)}">View</button><button type="button" class="button secondary small" data-compare-revision="${Number(r.id)}">Compare</button><a class="button secondary small" href="/api/projects/${productivityState.revisionProject}/revisions/${Number(r.id)}/export">Excel</a></div>${r.can_redeploy||r.can_delete?`<details class="revision-more"><summary>More actions</summary><div class="revision-actions">${r.can_redeploy?`<button type="button" class="button secondary small" data-redeploy-revision="${Number(r.id)}" data-revision-label="${escapeHtml(r.label)}">Restore to working estimate</button>`:''}${r.can_delete?`<button type="button" class="button secondary small danger-text" data-delete-revision="${Number(r.id)}" data-revision-label="${escapeHtml(r.label)}">Delete revision</button>`:''}</div></details>`:''}</article>`).join(''):'<p class="helper-text">No saved revisions yet. Save an Original estimate to start your revision history.</p>';
}
function focusRevisionPanelOnNarrowScreens(){
 // The preview appears below the revision list on phones and tablets.
 if(typeof window!=='undefined'&&window.matchMedia?.('(max-width:900px)').matches){
  $('#revision-comparison')?.scrollIntoView?.({behavior:'smooth',block:'start'});
 }
}
function revisionTotals(totals,currency){
 const metrics=[['material','Materials',false],['hours','Labour hours',true],['labor','Labour cost',false],['quoted','Quoted total',false]];
 return `<div class="revision-metric-grid">${metrics.map(([key,label,hours])=>`<div><small>${label}</small><strong>${hours?fmtNumber(totals?.[key]||0)+' hrs':fmtMoney(totals?.[key]||0,currency)}</strong></div>`).join('')}</div>`;
}
async function viewRevision(rid){
 const pid=productivityState.revisionProject,row=revisionRow(rid);
 if(!row)return;
 const request=++productivityState.revisionRequest;
 markSelectedRevision(rid,'view');
 $('#revision-comparison').innerHTML='<p class="helper-text">Loading saved revision…</p>';
 focusRevisionPanelOnNarrowScreens();
 const result=await api(`/api/projects/${pid}/revisions/${rid}?view=1`);
 if(productivityState.revisionProject!==pid||request!==productivityState.revisionRequest)return;
 const snapshot=result.snapshot||{},saved=snapshot.project||{},lines=snapshot.lines||[];
 const currency=saved.currency||row.currency||'AUD';
 $('#revision-comparison').innerHTML=`<div class="revision-detail-heading"><div><p class="eyebrow">Read-only saved snapshot</p><h3>${escapeHtml(row.label)}</h3><p class="helper-text">Saved by ${escapeHtml(row.author||'Unknown')} · ${escapeHtml(new Date(row.created_at).toLocaleString('en-AU'))}</p></div><span class="revision-readonly">View only</span></div>${revisionTotals(snapshot.totals||{},currency)}${projectComparison(snapshot.totals||{},currency)}<div class="revision-snapshot-heading"><h4>Saved estimate items</h4><span class="pill">${lines.length} items</span></div><div class="table-scroll"><table class="mini-table revision-snapshot-table"><thead><tr><th>Item / reference</th><th>Category</th><th>Quantity</th><th>Quoted</th></tr></thead><tbody>${lines.map(line=>`<tr><td><strong>${escapeHtml(line.name_snapshot||'Item')}</strong>${line.reference_name?`<small>Ref: ${escapeHtml(line.reference_name)}</small>`:''}${line.notes?`<small class="revision-line-notes">Remarks: ${escapeHtml(line.notes)}</small>`:''}</td><td>${escapeHtml(line.category_snapshot||'Other')}</td><td>${fmtNumber(line.quantity||0)} ${escapeHtml(line.uom||'')}</td><td>${fmtMoney(line.quoted_total||0,currency)}${alternativeAmounts(line,'quoted',line.quoted_total||0,currency)}</td></tr>`).join('')}</tbody></table></div><p class="revision-readonly-note">This is an archived version. Viewing it does not change your current estimate. Use Compare to check differences or More actions to restore it.</p>`;
}
function showRevisionComparePicker(rid){
 const row=revisionRow(rid);if(!row)return;
 productivityState.revisionRequest=(productivityState.revisionRequest||0)+1;
 markSelectedRevision(rid,'compare');
 const other=(productivityState.revisionRows||[]).filter(r=>Number(r.id)!==Number(rid));
 $('#revision-comparison').innerHTML=`<div class="revision-detail-heading"><div><p class="eyebrow">Revision comparison</p><h3>${escapeHtml(row.label)}</h3><p class="helper-text">Compare this saved revision against another version. No estimate data is changed.</p></div></div><div class="revision-compare-setup"><label>Compare with<select id="revision-compare-target"><option value="current">Current working estimate</option>${other.map(r=>`<option value="${Number(r.id)}">${escapeHtml(r.label)} · ${escapeHtml(new Date(r.created_at).toLocaleDateString('en-AU'))}</option>`).join('')}</select></label><button type="button" class="button primary" data-run-revision-compare="${Number(rid)}">Show differences</button></div><div id="revision-diff-results" class="revision-diff-results"><p class="helper-text">Choose a version and select Show differences. Only changed items and settings will be listed.</p></div>`;
 focusRevisionPanelOnNarrowScreens();
}
async function compareRevision(rid){
 const pid=productivityState.revisionProject,base=revisionRow(rid),select=$('#revision-compare-target');
 if(!base||!select)return;
 const target=select.value,other=target==='current'?null:revisionRow(target);
 if(target!=='current'&&!other)return;
 const request=++productivityState.revisionRequest;
 const slot=$('#revision-diff-results');slot.innerHTML='<p class="helper-text">Comparing saved estimates…</p>';
 const result=await api(`/api/projects/${pid}/revisions/${rid}?compare=${encodeURIComponent(target)}`);
 if(pid!==productivityState.revisionProject||request!==productivityState.revisionRequest)return;
 const c=result.comparison;const sameCurrency=c.before_currency===c.after_currency;
 const money=(n,currency)=>fmtMoney(Number(n||0),currency);
 const cellValue=(row,key,side)=>{
  const field=row.fields?.[key];if(!field)return '—';
  const value=field[side];
  if(value===null||value===undefined)return 'Not present';
  return key==='quantity'?fmtNumber(Number(value)) : key==='quoted_total'?money(value,side==='before'?c.before_currency:c.after_currency):escapeHtml(String(value));
 };
 const prettyField=key=>({reference_name:'Reference',name_snapshot:'Name',category_snapshot:'Category',quantity:'Quantity',quoted_total:'Quoted total',components:'Material / labour components',notes:'Remarks',area_allocations:'Area allocations',alternative_supply_costs:'Alternative supply prices',supply_unit_cost_override:'Supply allowance',supply_quantity_override:'Supply quantity'}[key]||key.replaceAll('_',' '));
 const val=(v,field,currency)=>{
  if(field==='alternative_supply_costs' && v) {
   const entries=Object.entries(v);
   return entries.map(([slot,price])=>'Alt '+escapeHtml(slot)+' · '+(price==null?'Original price':money(price,currency))).join('<br>')||'None';
  }
  if(v===null||v===undefined)return '—';
  if(Array.isArray(v))return v.length&&v.every(x=>x&&typeof x==='object'&&!Array.isArray(x))?`<div class="table-scroll"><table class="mini-table revision-component-table"><thead><tr><th>Component</th><th>Qty / item</th><th>Material / unit</th><th>Labour / unit</th></tr></thead><tbody>${v.map(x=>`<tr><td>${escapeHtml(x.description||'Component')}</td><td>${fmtNumber(x.quantity_per_unit||0)} ${escapeHtml(x.uom||'')}</td><td>${fmtMoney(x.unit_material||0)}</td><td>${x.labor_pricing==='fixed'?fmtMoney(x.unit_labor_price||0):fmtNumber(x.unit_hours||0)+' hrs'}</td></tr>`).join('')}</tbody></table></div>`:v.map(x=>escapeHtml(String(x))).join('; ')||'None';
  if(typeof v==='object')return escapeHtml(JSON.stringify(v));
  return escapeHtml(String(v));
 };
 const metricNames=[['material','Material cost'],['hours','Labour hours'],['labor','Labour cost'],['quoted','Quoted total']];
 const metrics=`<div class="table-scroll"><table class="mini-table revision-comparison-table"><thead><tr><th>Metric</th><th>Saved: ${escapeHtml(base.label)}</th><th>${target==='current'?'Current estimate':escapeHtml(other.label)}</th><th>Change</th></tr></thead><tbody>${metricNames.map(([key,label])=>{
   const left=Number(c.before_totals?.[key]||0),right=Number(c.after_totals?.[key]||0),delta=right-left;
   return `<tr><th scope="row">${label}</th><td>${key==='hours'?fmtNumber(left)+' hrs':money(left,c.before_currency)}</td><td>${key==='hours'?fmtNumber(right)+' hrs':money(right,c.after_currency)}</td><td class="revision-delta">${key==='hours'?(delta>0?'+':'')+fmtNumber(delta)+' hrs':sameCurrency?(delta>0?'+':'')+money(delta,c.after_currency):'Different currencies'}</td></tr>`;
  }).join('')}</tbody></table></div>`;
 const changes=c.changes||[],settings=Object.entries(c.settings||{});
 const changeList=changes.length?changes.map(row=>`<details class="revision-diff-item"><summary><span><strong>${escapeHtml(row.name||'Item')}</strong><small>${escapeHtml(row.kind)} · ${Object.keys(row.fields||{}).map(prettyField).join(', ')}</small></span><span class="revision-change-quick">${row.fields?.quantity?`${cellValue(row,'quantity','before')} → ${cellValue(row,'quantity','after')}`:''}</span></summary><div class="table-scroll"><table class="mini-table revision-fields-table"><thead><tr><th>Changed field</th><th>Saved revision</th><th>Compared version</th></tr></thead><tbody>${Object.entries(row.fields||{}).map(([field,v])=>`<tr><th scope="row">${escapeHtml(prettyField(field))}</th><td>${field==='quoted_total'?cellValue(row,field,'before'):val(v.before,field,c.before_currency)}</td><td>${field==='quoted_total'?cellValue(row,field,'after'):val(v.after,field,c.after_currency)}</td></tr>`).join('')}</tbody></table></div></details>`).join(''):'<p class="revision-no-changes">No item changes between these versions.</p>';
 const settingsList=settings.length?`<details class="revision-settings"><summary>${settings.length} project setting${settings.length===1?'':'s'} changed</summary><div class="table-scroll"><table class="mini-table"><thead><tr><th>Setting</th><th>Saved revision</th><th>Compared version</th></tr></thead><tbody>${settings.map(([key,v])=>`<tr><th scope="row">${escapeHtml(prettyField(key))}</th><td>${val(v.before)}</td><td>${val(v.after)}</td></tr>`).join('')}</tbody></table></div></details>`:'';
 slot.innerHTML=`<div class="revision-compare-result-title"><h4>Differences</h4><span class="pill">${changes.length} item${changes.length===1?'':'s'} changed</span></div>${!sameCurrency?'<p class="helper-text">These versions use different currencies. Monetary changes are not converted.</p>':''}${metrics}<div class="revision-changes-heading"><h4>Changed estimate items</h4><small>Select an item to see its before-and-after values</small></div>${changeList}${settingsList}`;
}
function renderImportPreview(preview){
  productivityState.preview=preview;
  const box=$('#import-preview');box.classList.remove('hidden');
  box.innerHTML=`<h3>Review ${preview.name?escapeHtml(preview.name):'workbook'}</h3><p>${preview.rows.filter(r=>r.status==='new').length} new · ${preview.rows.filter(r=>r.status==='changed').length} changed prices · ${preview.rows.filter(r=>r.status==='duplicate').length} duplicates. Identical rows are skipped. Changed prices are saved as separate versions.</p><div class="inline-form"><label>Supplier<input id="import-supplier" maxlength="1000"></label><label>Quote date<input id="import-quote-date" type="date"></label><label>Source / reference<input id="import-source" maxlength="1000"></label></div><div class="inline-form"><button class="button secondary small" data-import-select="new">Select new items</button><button class="button secondary small" data-import-select="all">Select all new & changed</button><button class="button secondary small" data-import-select="none">Clear selection</button></div><div class="table-scroll import-preview-table"><table class="mini-table"><thead><tr><th>Keep</th><th>Item / sheet</th><th>Status</th><th>Existing base allowance</th><th>Incoming base allowance</th></tr></thead><tbody>${preview.rows.map(r=>`<tr><td><input type="checkbox" data-import-row="${r.key}" ${r.status==='new'?'checked':''} ${r.status==='duplicate'?'disabled':''} aria-label="Keep ${escapeHtml(r.name)}"></td><td>${escapeHtml(r.name)}<small>${escapeHtml(r.sheet)} · ${escapeHtml(r.unit)}</small></td><td>${escapeHtml(r.status)}</td><td>${previewAllowance(r.before)}</td><td>${previewAllowance(r.after)}</td></tr>`).join('')}</tbody></table></div>${preview.issues.length?`<details><summary>${preview.issues.length} parsing issues — review before importing</summary>${preview.issues.map(i=>`<p>${escapeHtml(i.sheet)} · row ${i.row_no||'—'}: ${escapeHtml(i.message)}</p>`).join('')}</details>`:''}<button class="button primary" id="commit-import-preview">Back up & import selected items</button>`;
}
function previewAllowance(a){return a?`${fmtMoney(a.material)} material · ${fmtNumber(a.hours)} hrs · ${fmtMoney(a.fixed_labor)} fixed labour`:'—';}
async function openPriceHistory(id){
  productivityState.priceItem=Number(id);$('#price-source-form').reset();$('#price-history-list').textContent='Loading…';$('#price-dialog').showModal();
  const result=await api(`/api/catalog/${id}/price-history`);if(productivityState.priceItem===Number(id))renderPriceHistory(result);
}
function renderPriceHistory(result){
  $('#price-history-list').innerHTML=result.history.map(h=>`<article class="check-row"><strong>${escapeHtml(h.snapshot.name)} · ${escapeHtml(h.supplier||'Supplier not recorded')}</strong><p>Quote date: ${escapeHtml(h.quote_date||'Not recorded')} · Source: ${escapeHtml(h.source||'Not recorded')}</p><p>Material ${fmtMoney(h.snapshot.unit_material)} · Labour ${fmtNumber(h.snapshot.unit_hours)} hrs + ${fmtMoney(h.snapshot.unit_labor_price||0)} fixed / ${escapeHtml(h.snapshot.base_uom)}</p><small>Recorded ${escapeHtml(h.created_at)} by ${escapeHtml(h.author||'System')}</small><details><summary>Component prices</summary><div class="table-scroll"><table class="mini-table"><tbody>${(h.snapshot.components||[]).map(c=>`<tr><td>${escapeHtml(c.description)}</td><td>${fmtMoney(c.unit_material)}</td><td>${componentLaborLabel(c)}</td></tr>`).join('')}</tbody></table></div></details></article>`).join('')+`<h3>Original workbook sources</h3>${result.sources.map(s=>`<p>${escapeHtml(s.file_name)} · ${escapeHtml(s.sheet_name)} · imported ${escapeHtml(s.imported_at)}</p>`).join('')||'<p>No source dates recorded.</p>'}`;
}
function bindProductivityEvents(){
  $('#refresh-backups').addEventListener('click',()=>loadBackups().catch(e=>toast(e.message,true)));
  $('#create-backup').addEventListener('click',async event=>{event.target.disabled=true;try{await api('/api/backups',{method:'POST',body:{}});await loadBackups();toast('Database backup saved');}catch(e){toast(e.message,true);}finally{event.target.disabled=false;}});
  $('#revision-dialog').addEventListener('change',event=>{
    if(event.target.id==='revision-compare-target')$('#revision-diff-results').innerHTML='<p class="helper-text">Comparison target changed. Select Show differences to update the report.</p>';
  });
  $('#revision-form').addEventListener('submit',event=>submitWithButton(event,async()=>{const pid=productivityState.revisionProject;const result=await api(`/api/projects/${pid}/revisions`,{method:'POST',body:{label:$('#revision-label').value,expected_revision:productivityState.revisionVersion}});renderRevisions(result.revisions);$('#revision-label').value='';toast('Tender revision saved');}));
  $('#price-source-form').addEventListener('submit',event=>submitWithButton(event,async()=>{const result=await api(`/api/catalog/${productivityState.priceItem}/price-history`,{method:'POST',body:{supplier:$('#price-supplier').value,quote_date:$('#price-date').value,source:$('#price-source').value}});renderPriceHistory(result);toast('Price source recorded');}));
  document.addEventListener('click',async event=>{
    const target=event.target.closest('button');if(!target)return;
    try{
      if(target.dataset.close)$('#'+target.dataset.close).close();
      if(target.dataset.revisions)await openRevisions(target.dataset.revisions);
      if(target.dataset.openRevision)await openRevisionEstimate(target);
      if(target.dataset.viewRevision)await viewRevision(target.dataset.viewRevision);
      if(target.dataset.compareRevision)showRevisionComparePicker(target.dataset.compareRevision);
      if(target.dataset.runRevisionCompare)await compareRevision(target.dataset.runRevisionCompare);
      if(target.dataset.redeployRevision){
        if(projectSettingsBusy||projectSettingsQueued){toast('Wait for your current changes to finish saving, then reopen revisions.',true);return;}
        if(!confirm(`Redeploy “${target.dataset.revisionLabel}” as the working estimate? A safety revision of the current estimate will be saved first. Project access, deadlines and progress will stay unchanged.`))return;
        target.disabled=true;
        const pid=productivityState.revisionProject;
        await api(`/api/projects/${pid}/revisions/${target.dataset.redeployRevision}/redeploy`,{method:'POST',body:{expected_revision:productivityState.revisionVersion}});
        $('#revision-dialog').close();
        await loadDashboard(false);
        await loadProject(pid);
        toast('Revision redeployed. Previous estimate saved as a safety revision.');
      }
      if(target.dataset.deleteRevision && confirm(`Delete revision “${target.dataset.revisionLabel}”? The current estimate will stay unchanged.`)){
        target.disabled=true;
        const pid=productivityState.revisionProject;
        const result=await api(`/api/projects/${pid}/revisions/${target.dataset.deleteRevision}`,{method:'DELETE',body:{}});
        if(pid===productivityState.revisionProject)renderRevisions(result.revisions);
        toast('Revision deleted');
      }
      if(target.dataset.priceHistory)await openPriceHistory(target.dataset.priceHistory);
      if(target.dataset.readReminder){await api('/api/reminders/read',{method:'POST',body:{key:target.dataset.readReminder}});await loadReminders(true);}
      if(target.dataset.restoreBackup){
        const confirmation=prompt('Restore this backup? This replaces ALL current projects, catalogue data, users and settings. A safety backup is saved first. Everyone must sign in again. Type RESTORE to proceed.');
        if(confirmation==='RESTORE'){target.disabled=true;await api(`/api/backups/${encodeURIComponent(target.dataset.restoreBackup)}/restore`,{method:'POST',body:{confirmation}});showLogin();toast('Restored. Sign in using the accounts from the backup.');}
      }
      if(target.dataset.importSelect){
        const mode=target.dataset.importSelect;
        $$('[data-import-row]').forEach(box=>{const row=productivityState.preview.rows.find(r=>r.key===Number(box.dataset.importRow));box.checked=!box.disabled&&(mode==='all'||mode==='new'&&row.status==='new');});
      }
      if(target.id==='commit-import-preview'){
        target.disabled=true;
        try{
          const result=await api(`/api/import-previews/${productivityState.preview.token}/commit`,{method:'POST',body:{selected:$$('[data-import-row]:checked').map(b=>Number(b.dataset.importRow)),supplier:$('#import-supplier').value,quote_date:$('#import-quote-date').value,source:$('#import-source').value}});
          $('#import-preview').classList.add('hidden');$('#import-progress').textContent=`Saved ${result.report.catalog_items_created} catalogue versions. A database backup was created before import.`;
          state.catalogCache.clear();await loadDashboard(false);await loadImports();toast('Selected items imported');
        }finally{target.disabled=false;}
      }
    }catch(error){toast(error.message,true);target.disabled=false;}
  });
  setInterval(()=>pollPresence().catch(()=>{}),30000+Math.random()*5000);
  setInterval(()=>{if(state.user&&!state.user.must_change_password&&!document.hidden&&!state.apiPendingCount&&state.view==='home')loadReminders().catch(()=>{});},60000+Math.random()*10000);
}

;
/* estimate_workspace.js */
/* Estimate navigation and editing. Saved data is always updated through guarded APIs. */
const estimateViewState={collapsed:new Set(),expanded:new Set(),query:'',drag:null,busy:false};
// Keep each user's expanded/collapsed categories and search across navigation/reload.
// These are UI preferences, never pricing or shared project data.
function estimateViewPreferenceKey(){
  const uid=Number(state.user?.id)||0,pid=Number(state.projectId)||0;
  return uid&&pid?`estidoc:estimate-view:${uid}:${pid}`:null;
}
function restoreEstimateViewPreferences(){
  const key=estimateViewPreferenceKey();
  if(!key||estimateViewState.preferenceKey===key)return;
  estimateViewState.preferenceKey=key;
  estimateViewState.collapsed=new Set();estimateViewState.expanded=new Set();
  estimateViewState.query='';estimateViewState.bulkCollapsed=false;
  try{
    const saved=JSON.parse(sessionStorage.getItem(key)||'{}');
    if(Array.isArray(saved.collapsed))estimateViewState.collapsed=new Set(saved.collapsed.filter(value=>typeof value==='string').slice(0,150));
    if(Array.isArray(saved.expanded))estimateViewState.expanded=new Set(saved.expanded.filter(Number.isSafeInteger).slice(0,400));
    if(typeof saved.query==='string')estimateViewState.query=saved.query.slice(0,160);
    estimateViewState.bulkCollapsed=saved.bulkCollapsed===true;
  }catch(_){/* Invalid local preferences must never block an estimate. */}
  const input=document.getElementById('estimate-find-input');if(input)input.value=estimateViewState.query;
}
function saveEstimateViewPreferences(){
  const key=estimateViewPreferenceKey();if(!key)return;
  try{sessionStorage.setItem(key,JSON.stringify({collapsed:[...estimateViewState.collapsed].slice(0,150),
   expanded:[...estimateViewState.expanded].slice(0,400),query:estimateViewState.query,bulkCollapsed:estimateViewState.bulkCollapsed===true}));}catch(_){}
}
// 0 = clear, 1 = yellow for review, 2 = red for urgent correction.
// The database owns these flags, so the whole team sees the same review state.
const estimateHighlightPending=new Set();
function estimateLineHighlightLevel(id){
  const line=state.projectData?.lines?.find(l=>l.id===Number(id));
  const level=Number(line?.highlight_level||0);
  return level===1||level===2?level:0;
}
function estimateLineHighlighted(id){return estimateLineHighlightLevel(id)>0;}
function estimateHighlightTitle(level){return level===0?'Mark yellow (click 1 of 3)':level===1?'Marked yellow · click for red (2 of 3)':'Marked red · click to clear (3 of 3)';}
function showEstimateHighlight(button,level){
  const row=button.closest('.assembly-row');
  row?.classList.toggle('catalog-highlight-yellow',level===1);
  row?.classList.toggle('catalog-highlight-red',level===2);
  button.dataset.highlightLevel=String(level);
  button.setAttribute('aria-pressed',String(level!==0));
  button.setAttribute('aria-label',estimateHighlightTitle(level));
  button.title=estimateHighlightTitle(level);
}
async function toggleEstimateHighlight(button){
  const pid=state.projectId,id=Number(button.dataset.lineId);
  if(!state.projectData?.project?.can_edit){toast('This estimate is read-only',true);return;}
  if(estimateHighlightPending.has(id))return;
  const line=state.projectData.lines.find(l=>l.id===id);
  if(!line)return;
  const before=estimateLineHighlightLevel(id),level=(before+1)%3;
  estimateHighlightPending.add(id);
  line.highlight_level=level;showEstimateHighlight(button,level);button.disabled=true;
  let conflicted=false;
  try{
    const result=await api(`/api/projects/${pid}/lines/${id}/highlight`,{method:'PATCH',body:{level,expected_level:before}});
    if(state.projectId===pid){
      const current=state.projectData?.lines.find(l=>l.id===id);
      if(current)current.highlight_level=result.level;
      const live=$(`#estimate-lines .catalog-highlight-toggle[data-line-id="${id}"]`);
      if(live)showEstimateHighlight(live,result.level);
    }
  }catch(error){
    if(state.projectId===pid){
      const current=state.projectData?.lines.find(l=>l.id===id);
      if(current)current.highlight_level=before;
      const live=$(`#estimate-lines .catalog-highlight-toggle[data-line-id="${id}"]`);
      if(live)showEstimateHighlight(live,before);
    }
    toast(`Highlight was not saved: ${error.message}`,true);
    conflicted=error.status===409;
  }finally{
    estimateHighlightPending.delete(id);
    const live=$(`#estimate-lines .catalog-highlight-toggle[data-line-id="${id}"]`);
    if(live)live.disabled=state.projectData?.project?.can_edit!==true;
    if(conflicted)refreshEstimateHighlights().catch(()=>{});
  }
}
async function refreshEstimateHighlights(){
  const pid=state.projectId;
  if(state.view!=='estimate'||!pid||!state.projectData||document.hidden)return;
  const result=await api(`/api/projects/${pid}/highlights`);
  if(state.projectId!==pid)return;
  for(const mark of result.highlights||[]){
    if(estimateHighlightPending.has(mark.id))continue;
    const line=state.projectData?.lines.find(l=>l.id===mark.id);
    if(!line||Number(line.highlight_level||0)===mark.level)continue;
    line.highlight_level=mark.level;
    const button=$(`#estimate-lines .catalog-highlight-toggle[data-line-id="${mark.id}"]`);
    if(button)showEstimateHighlight(button,mark.level);
  }
}
function scopeKey(category){return `${state.projectId}:${category}`;}
// The server key is authoritative; the fallback matches Python clean_text for old snapshots.
function estimateSectionName(line){return line?.category_key||String(line?.category_snapshot??'').replace(/[\u0009-\u000d\u001c-\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g,' ').replace(/^ | $/g,'')||'Other';}
function fitEstimateText(){
  if(!$('#estimate-view').classList.contains('active'))return;
  const fields=$$('#estimate-lines textarea');
  fields.forEach(field=>field.style.height='auto');
  const heights=fields.map(field=>field.scrollHeight+2);
  fields.forEach((field,i)=>field.style.height=`${heights[i]}px`);
}
function renderGroupedEstimate(lines){
  restoreEstimateViewPreferences();
  const groups=new Map();
  const query=estimateViewState.query.normalize('NFKC').trim().toLowerCase();
  const matches=lines.filter(l=>!query||[l.display_name,l.name_snapshot,l.reference_name,l.notes,l.size_snapshot,l.category_snapshot,estimateSectionName(l),...(l.components||[]).map(c=>`${c.description} ${c.size}`)].join(' ').normalize('NFKC').toLowerCase().includes(query));
  for(const line of matches){const key=estimateSectionName(line);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(line);}
  const scopeTotals=new Map();
  for(const line of (state.projectData?.lines||lines)){
    const key=estimateSectionName(line),totals=scopeTotals.get(key)||{material:0,hours:0,labor:0,quoted:0};
    totals.material+=Number(line.total_material||0);totals.hours+=Number(line.total_hours||0);totals.labor+=Number(line.total_labor||0);totals.quoted+=Number(line.quoted_total||0);scopeTotals.set(key,totals);
  }
  for (const scope of state.projectData?.scope_summary || []) {
    const totals = scopeTotals.get(scope.category);
    if (totals) totals.alternative_totals = scope.alternative_totals;
  }
  $('#estimate-lines').innerHTML=[...groups].map(([category,items])=>{
    const totals=scopeTotals.get(category),currency=state.projectData?.project?.currency;
    const collapsed=estimateViewState.collapsed.has(scopeKey(category))&&(!query||estimateViewState.bulkCollapsed);
    const included=items[0]?.included_in_total!==false;
    return `<tr class="scope-divider ${included?'':'scope-is-excluded'}" data-scope="${escapeHtml(category)}"><td colspan="11"><div class="scope-heading-row"><button class="toggle-scope" type="button" data-scope="${escapeHtml(category)}" aria-label="${collapsed?'Expand':'Collapse'} ${escapeHtml(category)}" title="${collapsed?'Expand':'Collapse'} category" aria-expanded="${!collapsed}">${collapsed?'▲':'▼'}</button><button type="button" class="scope-inclusion" role="switch" aria-checked="${included}" data-scope="${escapeHtml(category)}" aria-label="Include ${escapeHtml(category)} in estimate total" title="${included?'Included in estimate total. Switch to optional cost.':'Optional cost, excluded from estimate total. Switch to include.'}"><span class="scope-switch-track" aria-hidden="true"></span></button><span class="drag-handle scope-drag" draggable="true" data-drag-kind="scope" data-scope="${escapeHtml(category)}" title="Drag this category above or below another">⠿</span><strong>${escapeHtml(category)}</strong><span class="scope-item-count">${items.length} items${included?'':'<small class="scope-excluded-label">Optional cost</small>'}</span><span class="scope-totals"><span class="scope-metric">Total Material <b>${fmtMoney(totals.material,currency)}</b>${totals.alternative_totals?alternativeAmounts(totals,'material',totals.material,currency):''}</span><span class="scope-metric">Total Hours <b>${fmtNumber(totals.hours)} hrs</b></span><span class="scope-metric">Total Labour <b>${fmtMoney(totals.labor,currency)}</b></span><span class="scope-metric scope-quoted">Quoted Total <b>${fmtMoney(totals.quoted,currency)}</b>${totals.alternative_totals?alternativeAmounts(totals,'quoted',totals.quoted,currency):''}</span></span><span class="scope-order-actions"><button type="button" class="scope-move" data-scope="${escapeHtml(category)}" data-direction="-1" aria-label="Move ${escapeHtml(category)} up" title="Move category up">↑</button><button type="button" class="scope-move" data-scope="${escapeHtml(category)}" data-direction="1" aria-label="Move ${escapeHtml(category)} down" title="Move category down">↓</button><button type="button" class="scope-delete danger-text" data-scope="${escapeHtml(category)}" aria-label="Delete ${escapeHtml(category)} section" title="Delete whole section">×</button></span></div></td></tr>`+(collapsed?'':items.map(renderEstimateLine).join(''));
  }).join('');
  if(query&&!matches.length)$('#estimate-lines').innerHTML='<tr><td colspan="11" class="scope-empty">No matching item in this estimate.</td></tr>';
  // Column labels do not add value when Shrink All leaves only category summary rows.
  const allScopesCollapsed=groups.size>0&&[...groups.keys()].every(category=>estimateViewState.collapsed.has(scopeKey(category)));
  $('#estimate-columns-heading')?.classList.toggle('hidden',Boolean(estimateViewState.bulkCollapsed&&allScopesCollapsed&&!query));
  for(const id of estimateViewState.expanded){
    $$(`.detail-row[data-parent="${id}"]`).forEach(row=>row.classList.remove('hidden-row'));
  }
  const names=scopeNames();
  $$('.scope-move').forEach(button=>{const at=names.indexOf(button.dataset.scope);button.disabled=!names[at+Number(button.dataset.direction)]||!state.projectData?.project?.can_edit;});
  fitEstimateText();
  if (typeof layoutAlternativeEditor === 'function') layoutAlternativeEditor();
  syncCategoryToggle();
  syncExpandEstimateAll();
  if(state.projectData?.project?.can_edit===false){
    $$('#estimate-lines input, #estimate-lines textarea, #estimate-lines select, #estimate-lines button').forEach(field=>field.disabled=!field.matches('.toggle-details,.toggle-scope'));
  }
  $('#estimate-line-count').textContent=query?`${matches.length} of ${lines.length} items`:`${lines.length} items`;
  $('#floating-bottom-button').classList.toggle('hidden',state.view!=='estimate'||!state.projectId);
  saveEstimateViewPreferences();
}
async function estimateOperation(path,payload,record){
  if(estimateViewState.busy){toast('Please wait for the current change to finish.');return;}
  if(!state.projectData?.project?.can_edit)throw new Error('This estimate is read-only');
  estimateViewState.busy=true;
  const pid=state.projectId,before=state.projectData,table=$('#estimate-lines');
  table.inert=true;table.setAttribute('aria-busy','true');
  const reorder=/\/projects\/\d+\/reorder$/.test(path);
  if(reorder){
    const rows=new Map(before.lines.map(line=>[line.id,line]));
    state.projectData={...before,lines:payload.ids.map(id=>rows.get(id))};
    renderGroupedEstimate(state.projectData.lines);
  }
  try{
    const result=await api(path,{method:'POST',body:{...payload,expected_revision:record.revision}});
    if(state.projectId===pid && Number(result.project.revision)>=Number(state.projectData?.project?.revision||0)){state.projectData=result;if(Array.isArray(state.projects)){const index=state.projects.findIndex(p=>p.id===pid);if(index>=0)state.projects[index]={...state.projects[index],...result.project,totals:result.totals};}if(reorder)renderGroupedEstimate(result.lines);else renderProject();}
  }catch(error){
    if(state.projectId===pid&&reorder&&state.projectData?.project?.revision===before.project.revision){state.projectData=before;renderGroupedEstimate(before.lines);}
    throw error;
  }finally{estimateViewState.busy=false;table.inert=false;table.removeAttribute('aria-busy');}
}

function lineById(id){return state.projectData.lines.find(l=>l.id===Number(id));}
async function deleteSearchItem(id){
  const item=await fetchCatalogItem(id);
  if(!confirm(`Delete "${item.display_name||cleanEstimateTitle(item.name)}" from the catalog? Saved estimates keep their descriptions and prices. Only this version is deleted.`))return;
  await api(`/api/catalog/${id}`,{method:'DELETE',body:{}});
  state.catalogCache.clear();clearSmartSearch();hideCatalogHover(0);
  if(state.currentCatalogItem?.id===Number(id)){state.currentCatalogItem=null;$('#catalog-detail').innerHTML='Select another catalog item.';}
  await loadDashboard();toast('Catalog item deleted; saved estimates are preserved.');
}
async function copyProject(id){
  const result=await api(`/api/projects/${Number(id)}`);
  openProjectForm(result.project);
}
function moveId(ids,id,target,after){const result=ids.filter(x=>x!==id),at=result.indexOf(target);result.splice(at+(after?1:0),0,id);return result;}

function scopeNames(){return [...new Set((state.projectData?.lines||[]).map(l=>estimateSectionName(l)))];}
async function moveScope(source,target,after){
  if(estimateViewState.busy){toast('Please wait for the current change to finish.');return;}
  const names=scopeNames();if(source===target||!names.includes(source)||!names.includes(target))return;
  const scope_order=moveId(names,source,target,after);
  const ids=scope_order.flatMap(category=>state.projectData.lines.filter(l=>(estimateSectionName(l))===category).map(l=>l.id));
  await estimateOperation(`/api/projects/${state.projectId}/reorder`,{ids,scope_order},state.projectData.project);
  toast('Category order saved');
}
function clearDropHint(){$$('.drop-before,.drop-after').forEach(row=>row.classList.remove('drop-before','drop-after'));}

document.addEventListener('DOMContentLoaded',()=>{
  // Lightweight marker refresh; never rebuild or scroll the estimate.
  setInterval(()=>refreshEstimateHighlights().catch(()=>{}),20000);
  new MutationObserver(fitEstimateText).observe($('#estimate-view'),{attributes:true,attributeFilter:['class']});
  if(typeof window!=='undefined')window.addEventListener('resize',fitEstimateText);
  $('#floating-bottom-button').addEventListener('click',()=>$('#estimate-lines').closest('section').scrollIntoView({behavior:'smooth',block:'end'}));
  // Visibility follows the existing floating search control when changing views.
  new MutationObserver(()=>$('#floating-bottom-button').classList.toggle('hidden',$('#floating-search-button').classList.contains('hidden'))).observe($('#floating-search-button'),{attributes:true,attributeFilter:['class']});
  $('#find-estimate-button').addEventListener('click',()=>{$('#estimate-find-input').classList.remove('hidden');$('#estimate-find-input').focus();});
  $('#estimate-find-input').addEventListener('input',event=>{estimateViewState.query=event.target.value;estimateViewState.bulkCollapsed=false;renderGroupedEstimate(state.projectData?.lines||[]);});
  document.addEventListener('click',event=>{
    const copy=event.target.closest('[data-copy-project]');if(copy)copyProject(copy.dataset.copyProject).catch(error=>toast(error.message,true));
    const del=event.target.closest('.search-delete-item');if(del)deleteSearchItem(del.dataset.id).catch(error=>toast(error.message,true));
  });
  $('#estimate-lines').addEventListener('input',event=>{if(event.target.matches('textarea')){event.target.style.height='auto';event.target.style.height=`${event.target.scrollHeight+2}px`;}});
  $('#estimate-lines').addEventListener('click',event=>{
    const highlight=event.target.closest('.catalog-highlight-toggle');
    if(highlight){toggleEstimateHighlight(highlight).catch(error=>toast(error.message,true));return;}
    const inclusion=event.target.closest('.scope-inclusion');
    if(inclusion){
      const category=inclusion.dataset.scope,included=inclusion.getAttribute('aria-checked')!=='true';
      estimateOperation(`/api/projects/${state.projectId}/sections/inclusion`,{category,included},state.projectData.project).then(()=>{const replacement=[...$$('.scope-inclusion')].find(button=>button.dataset.scope===category);replacement?.focus({preventScroll:true});toast(`${category} ${included?'included in estimate total':'saved as optional cost'}`);}).catch(error=>toast(error.message,true));
      return;
    }
    const sectionDelete=event.target.closest('.scope-delete');
    if(sectionDelete){
      const category=sectionDelete.dataset.scope,count=state.projectData.lines.filter(l=>(estimateSectionName(l))===category).length;
      if(confirm(`Delete the whole “${category}” section and all ${count} items from this estimate? A safety revision will be saved first. Catalogue items stay unchanged.`))estimateOperation(`/api/projects/${state.projectId}/sections/remove`,{category},state.projectData.project).then(()=>toast('Section removed. Restore its safety revision from Revisions if needed.')).catch(error=>toast(error.message,true));
      return;
    }
    const move=event.target.closest('.scope-move');
    if(move){const names=scopeNames(),at=names.indexOf(move.dataset.scope),direction=Number(move.dataset.direction);if(names[at+direction])moveScope(move.dataset.scope,names[at+direction],direction>0).catch(error=>toast(error.message,true));return;}
    const scope=event.target.closest('.toggle-scope');
    if(scope){const key=scopeKey(scope.dataset.scope);if(estimateViewState.collapsed.has(key))estimateViewState.collapsed.delete(key);else estimateViewState.collapsed.add(key);renderGroupedEstimate(state.projectData.lines);return;}

    const copy=event.target.closest('.copy-estimate-line');
    if(copy){const line=lineById(copy.dataset.lineId);estimateOperation(`/api/projects/${state.projectId}/lines/${line.id}/copy`,{},line).catch(error=>toast(error.message,true));}
    const remove=event.target.closest('.component-remove-live');
    if(remove){const line=lineById(remove.dataset.lineId);estimateViewState.expanded.add(line.id);estimateOperation(`/api/projects/${state.projectId}/lines/${line.id}/components/${remove.dataset.componentId}/remove`,{},line).then(()=>toast('Component removed from this estimate only')).catch(error=>toast(error.message,true));return;}
    const component=event.target.closest('.component-copy-live');
    if(component){const line=lineById(component.dataset.lineId);estimateViewState.expanded.add(line.id);estimateOperation(`/api/projects/${state.projectId}/lines/${line.id}/components/${component.dataset.componentId}/copy`,{},line).catch(error=>toast(error.message,true));}
  });
  $('#manual-components').addEventListener('click',event=>{
    const copy=event.target.closest('.copy-manual-component');if(!copy)return;
    const row=copy.closest('.manual-component'),rows=$$('#manual-components .manual-component');
    const component=readManualComponents()[rows.indexOf(row)];row.insertAdjacentHTML('afterend',componentRow({...component,is_parent:0,is_supply_copy:component.is_supply_copy||(lightingCategories.has($('#manual-category').value)&&component.is_parent&&!component.dedicated_component_id?1:0)}));refreshManualPricing();
  });
  document.addEventListener('dragstart',event=>{
    const handle=event.target.closest('.drag-handle');if(!handle)return;
    const kind=handle.dataset.dragKind;
    if(kind!=='manual'&&(estimateViewState.busy||!state.projectData?.project?.can_edit)){event.preventDefault();return;}
    estimateViewState.drag={kind,scope:handle.dataset.scope,lineId:Number(handle.dataset.lineId),componentId:Number(handle.dataset.componentId),row:handle.closest('tr')};
    event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',kind);
  });
  document.addEventListener('dragover',event=>{const row=event.target.closest('#estimate-lines tr, #manual-components tr');if(estimateViewState.drag&&row){event.preventDefault();event.dataTransfer.dropEffect='move';clearDropHint();const after=event.clientY>row.getBoundingClientRect().top+row.getBoundingClientRect().height/2;row.classList.add(after?'drop-after':'drop-before');}});
  document.addEventListener('drop',event=>{
    const drag=estimateViewState.drag;if(!drag)return;estimateViewState.drag=null;clearDropHint();
    const row=event.target.closest('tr');if(!row)return;event.preventDefault();
    const after=event.clientY>row.getBoundingClientRect().top+row.getBoundingClientRect().height/2;
    if(drag.kind==='scope'){
      let category=row.dataset.scope;
      if(row.matches('.assembly-row'))category=estimateSectionName(lineById(row.dataset.lineId));
      if(row.matches('.detail-row'))category=estimateSectionName(lineById(row.dataset.parent));
      if(category)moveScope(drag.scope,category,after).catch(error=>toast(error.message,true));return;
    }
    if(drag.kind==='manual'){
      if(!row.matches('.manual-component')||row===drag.row)return;
      row.insertAdjacentElement(after?'afterend':'beforebegin',drag.row);refreshManualPricing();return;
    }
    let path,payload,record;
    if(drag.kind==='line'){
      if(!row.matches('.assembly-row,.detail-row'))return;
      const target=lineById(row.dataset.lineId||row.dataset.parent),source=lineById(drag.lineId);if(target.id===source.id)return;
      if(estimateSectionName(target)!==estimateSectionName(source)){toast('Move items within the same scope. Change Category to move between scopes.');return;}
      payload={ids:moveId(state.projectData.lines.map(l=>l.id),source.id,target.id,after)};record=state.projectData.project;path=`/api/projects/${state.projectId}/reorder`;
    } else {
      if(!row.matches('.detail-row')||Number(row.dataset.parent)!==drag.lineId)return;
      const line=lineById(drag.lineId),target=Number(row.dataset.componentId);if(target===drag.componentId)return;
      payload={ids:moveId(line.components.map(c=>c.id),drag.componentId,target,after)};record=line;path=`/api/projects/${state.projectId}/lines/${line.id}/components/reorder`;
    }
    estimateOperation(path,payload,record).catch(error=>toast(error.message,true));
  });
  document.addEventListener('dragend',()=>{estimateViewState.drag=null;clearDropHint();});
});

function syncExpandEstimateAll(){
 const button=$('#expand-estimate-all');if(!button)return;
 const lines=state.projectData?.lines||[];
 const all=lines.length>0&&lines.every(l=>!estimateViewState.collapsed.has(scopeKey(estimateSectionName(l)))&&estimateViewState.expanded.has(l.id));
 button.textContent=all?'Shrink All':'Expand All';button.setAttribute('aria-expanded',String(all));button.disabled=!lines.length;
}
$('#expand-estimate-all')?.addEventListener('click',()=>{
 const lines=state.projectData?.lines||[],shrink=$('#expand-estimate-all').getAttribute('aria-expanded')==='true';
 for(const line of lines){const key=scopeKey(estimateSectionName(line));if(shrink){estimateViewState.collapsed.add(key);estimateViewState.expanded.delete(line.id);}else{estimateViewState.collapsed.delete(key);estimateViewState.expanded.add(line.id);}}
 estimateViewState.bulkCollapsed=shrink;renderGroupedEstimate(lines);
});

;
/* navigation.js */
/* Hash addresses work on the existing Python server without rewrite rules.
   Native anchors retain Ctrl/Cmd-click, middle-click and Open in new tab. */
const pageNavigation={request:0,applying:0};
const pageNames=new Set(['home','estimate','takeoff','calendar','catalog','dedicated-components','users','imports','settings','profile','light-prices']);
function pageAddress(view,id,file=null){
  const projectId=Number.isSafeInteger(Number(id)) && Number(id)>0 ? Number(id) : null;
  if(view==='takeoff'){
    const key=/^draft-[1-9]\d*$/.test(id)?id:projectId;
    if(!key)return '#/takeoff';
    return '#/takeoff/'+key+(file===0?'/workbooks/all':Number.isSafeInteger(file)&&file>0?'/workbooks/'+file:'');
  }
  return `#/${view}${['estimate','catalog','light-prices'].includes(view)&&projectId?`/${projectId}`:''}`;
}
function currentPageRoute(){
  const parts=location.hash.replace(/^#\/?/,'').split('/');
  if(parts[0]==='takeoff'){
    const key=/^draft-[1-9]\d*$/.test(parts[1])?parts[1]:
      /^[1-9]\d*$/.test(parts[1])&&Number.isSafeInteger(Number(parts[1]))?Number(parts[1]):null;
    let file=null;
    if(key && parts.length===4 && parts[2]==='workbooks'){
      if(parts[3]==='all')file=0;
      else if(/^[1-9]\d*$/.test(parts[3])&&Number.isSafeInteger(Number(parts[3])))file=Number(parts[3]);
    }
    return {view:'takeoff',id:key,file};
  }
  if(!pageNames.has(parts[0])||parts.length>2)return {view:'home',id:null};
  if(parts[1] && (!['estimate','catalog','light-prices'].includes(parts[0])||!/^\d+$/.test(parts[1])||!Number.isSafeInteger(Number(parts[1]))||Number(parts[1])<1))return {view:parts[0],id:null};
  return {view:parts[0],id:parts[1]?Number(parts[1]):null};
}
function updateEstimateLink(){
  const link=document.querySelector('.nav-button[data-view="estimate"]');
  const selected=state.view==='takeoff' && typeof takeoffUI!=='undefined' ? takeoffUI.key : state.projectId;
  if(link)link.href=pageAddress('estimate',Number(selected)||state.projectId);
}
function rememberPage(view,id,replace=false){
  updateEstimateLink();
  if(!state.user||pageNavigation.applying)return;
  if(id===undefined)id=view==='takeoff'?takeoffUI.key:view==='estimate'?state.projectId:view==='catalog'?state.currentCatalogItem?.id:view==='light-prices'?lightPriceState.selected:null;
  const address=pageAddress(view,id,view==='takeoff' && id?takeoffUI.file:null);
  if(location.hash!==address)history[replace?'replaceState':'pushState'](null,'',address);
}
async function restorePage(){
  if(!state.user)return;
  const request=++pageNavigation.request;
  state.projectLoadRequest=(state.projectLoadRequest||0)+1;
  state.catalogDetailRequest=(state.catalogDetailRequest||0)+1;
  if(typeof lightPriceState!=='undefined')lightPriceState.detailRequest++;
  pageNavigation.applying++;
  const route=currentPageRoute();
  const previousView=state.view;
  let id=route.id;
  try{
    if(setView(route.view,false,false)===false)return;
    if(state.view!==route.view)id=null; // Role restrictions are still authoritative.
    const view=state.view;
    if(view==='estimate'){
      // Keep the current estimate visible while the requested project loads.
      // Re-entering the same route must not fetch it or wipe unsaved inputs.
      if(id && (id!==state.projectId || !state.projectData)){
        const loaded=await loadProject(id);
        if(loaded===false)return;
      }
    }else if(view==='takeoff'){
      await openTakeoffPage(id,route.file);
    }else if(view==='catalog'){
      state.currentCatalogItem=null;
      $('#catalog-detail').innerHTML='<p class="helper-text">Select a catalogue item to review.</p>';
      $('#catalog-detail').classList.add('empty-detail');
      // A result click only changes the detail. Keep all Show more pages
      // mounted so opening a result does not send the reviewer back to page 1.
      const results=$('#catalog-results');
      const count=results.querySelectorAll('.catalog-result').length;
      if (previousView !== 'catalog' || !count || !id) {
        const returning=previousView === 'dedicated-components';
        const scroll=results.scrollTop;
        await loadCatalog(null,false,returning ? count : 0);
        if(request!==pageNavigation.request)return;
        if(returning)results.scrollTop=scroll;
      }
      if(id) {
        state.catalogCache.delete(Number(id));
        await showCatalogDetail(id);
      }
    }else if(view==='dedicated-components'){
      await loadDedicatedComponents();
    }else if(view==='light-prices'){
      lightPriceState.selected=null;$('#light-price-detail').classList.add('hidden');await loadLightPrices();
      if(request!==pageNavigation.request)return;
      if(id)await showLightPrice(id);
    }else if(view==='users')await loadUsers();
    else if(view==='imports')await loadImports();
    else if(view==='settings'){
      await loadSettings();
      if(request===pageNavigation.request && typeof loadBackups==='function')await loadBackups();
    }
  }catch(error){
    if(request!==pageNavigation.request)return;
    toast(error.message,true);
    // Errors must leave the previous project and its draft intact.
    if(state.view==='catalog')state.currentCatalogItem=null;
    if(state.view==='light-prices')lightPriceState.selected=null;
    id=null;
  }finally{
    pageNavigation.applying--;
    if(request===pageNavigation.request && state.user){
      const selected=state.view==='takeoff'?takeoffUI.key:state.view==='estimate'?state.projectId:state.view==='catalog'?state.currentCatalogItem?.id:state.view==='light-prices'?lightPriceState.selected:null;
      history.replaceState(null,'',pageAddress(state.view,selected,state.view==='takeoff'?takeoffUI.file:null));
      updateEstimateLink();
    }
  }
}
window.addEventListener('hashchange',()=>{restorePage().catch(error=>toast(error.message,true));});

;
/* takeoff.js */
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

;
/* user_guide.js */
/* Shared by Estimator and Tenders. Examples are local illustrations. */
(() => {
  function init() {
    const host = document.createElement('div');
    host.innerHTML = `
      <button type="button" id="guide-launch" aria-haspopup="dialog">? Help</button>
      <dialog id="flow-guide" aria-labelledby="guide-title">
        <header><h2 id="guide-title">TEC Flow User Guide</h2><button type="button" data-close>Close</button></header>
        <label>Find a task<input type="search" placeholder="Try Breakdown, contacts or chase-up" autofocus></label>
        <div class="guide-layout"><nav aria-label="Guide topics"></nav><article aria-live="polite"></article></div>
      </dialog>`;
    if (location.pathname.startsWith('/tenders')) host.classList.add('tender-guide');
    document.body.append(host);
    const launch = host.querySelector('#guide-launch');
    const dialog = host.querySelector('dialog');
    const search = dialog.querySelector('input');
    const nav = dialog.querySelector('nav');
    const article = dialog.querySelector('article');
    let topics = [];
    let selected = location.pathname.startsWith('/tenders') ? 'first-follow-up' : 'first-estimate';
    let stage = 0;

    function node(tag, text) {
      const element = document.createElement(tag);
      element.textContent = text;
      return element;
    }

    function showArticle(topic) {
      article.replaceChildren(node('small', topic.group), node('h3', topic.title));
      if (topic.walkthrough.length) {
        const [label, instruction, fields] = topic.walkthrough[stage];
        const figure = document.createElement('figure');
        figure.append(node('figcaption', 'Worked example · ' + (stage + 1) + ' of ' + topic.walkthrough.length));
        const preview = document.createElement('dl');
        for (const [name, value] of fields) {
          preview.append(node('dt', name), node('dd', value));
        }
        if (stage === 0) {
          const screenshot = document.createElement('img');
          const estimate = topic.id === 'first-estimate';
          screenshot.src = estimate ? '/assets/guide-catalog-search.png' : '/assets/guide-tender-search.png';
          screenshot.alt = estimate ? 'Estimate search with 12 x downlight entered and Qty showing 12.' : 'Project Chase-up search with Example office fitout entered.';
          figure.append(screenshot);
        }
        figure.append(preview);
        article.append(figure, node('h4', label), node('p', instruction));
        const controls = document.createElement('div');
        controls.className = 'guide-controls';
        for (const [name, offset] of [['Previous', -1], ['Next step', 1]]) {
          const button = node('button', name);
          button.disabled = !topic.walkthrough[stage + offset];
          button.onclick = () => {
            stage += offset;
            showArticle(topic);
            const buttons = article.querySelectorAll('.guide-controls button');
            const preferred = buttons[offset < 0 ? 0 : 1];
            (preferred.disabled ? article.querySelector('button:enabled') : preferred).focus();
          };
          controls.append(button);
        }
        article.append(controls);
      } else {
        const steps = document.createElement('ol');
        topic.steps.forEach(step => steps.append(node('li', step)));
        article.append(steps);
      }
      article.append(node('aside', topic.note));
      article.scrollTop = 0;
    }

    function render() {
      const terms = search.value.trim().toLowerCase().split(/\s+/);
      const hits = topics.filter(topic => {
        const body = [topic.title, topic.group, topic.note, ...topic.steps].join(' ').toLowerCase();
        return terms.every(word => body.includes(word));
      });
      nav.replaceChildren();
      if (!hits.length) {
        article.textContent = 'No matching topics. Try a shorter search or clear the search field.';
        return;
      }
      if (!hits.some(item => item.id === selected)) {
        selected = hits[0].id;
        stage = 0;
      }
      let group;
      for (const topic of hits) {
        if (group !== topic.group) {
          group = topic.group;
          nav.append(node('h4', group));
        }
        const button = node('button', topic.title);
        button.setAttribute('aria-current', String(selected === topic.id));
        button.onclick = () => {
          selected = topic.id;
          stage = 0;
          nav.querySelector('[aria-current="true"]')?.setAttribute('aria-current', 'false');
          button.setAttribute('aria-current', 'true');
          showArticle(topic);
        };
        nav.append(button);
      }
      showArticle(hits.find(item => item.id === selected));
    }

    async function load() {
      search.disabled = true;
      article.textContent = 'Loading guide…';
      try {
        const response = await fetch('/api/help/guide', {credentials: 'same-origin'});
        if (!response.ok) throw Error(response.status === 401 ? 'Sign in to open the guide.' : 'The guide could not be loaded.');
        const data = await response.json();
        topics = data.sections.flatMap(group => group.articles.map(topic => ({...topic, group: group.title})));
        search.disabled = false;
        render();
        if (dialog.open) search.focus();
      } catch (error) {
        article.textContent = error.message + ' ';
        const retry = node('button', 'Try again');
        retry.onclick = load;
        article.append(retry);
      }
    }
    launch.onclick = () => {
      dialog.showModal();
      if (!topics.length) load();
      else search.focus();
    };
    dialog.querySelector('[data-close]').onclick = () => dialog.close();
    search.oninput = render;
    const app = document.getElementById('authenticated-app');
    if (app) {
      const sync = () => {
        launch.hidden = !state.user || state.user.must_change_password || app.classList.contains('hidden');
        if (launch.hidden && dialog.open) dialog.close();
      };
      new MutationObserver(sync).observe(app, {attributes: true, attributeFilter: ['class']});
      sync();
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

;
/* estimate_extras.js */
function updateEstimateExtras(data){
  const project=data.project||{};
  $('#project-hours-per-day').value=project.hours_per_day||8;$('#project-crew-size').value=project.crew_size||2;
  renderEstimateTimeSummary(data,project.hours_per_day||8,project.crew_size||2);
}
function renderEstimateTimeSummary(data,hoursPerDay,crewSize){
  const project=data.project||{},hours=Number(data.totals?.hours||0);
  const valid=Number.isFinite(hoursPerDay)&&hoursPerDay>0&&Number.isFinite(crewSize)&&crewSize>0;
  const personDays=valid?fmtNumber(hours/hoursPerDay):'—';
  const crewDays=valid?fmtNumber(hours/(hoursPerDay*crewSize)):'—';
  let days=$('#metric-person-days');if(!days){days=document.createElement('small');days.id='metric-person-days';$('#metric-hours').after(days);}
  days.textContent=`${personDays} person-days · ${crewDays} crew working days`;
  const total=$('#floating-estimate-total');
  total.textContent='';
  const name=document.createElement('span');name.className='floating-project-name';name.textContent=project.name||'';total.append(name);
  total.append(document.createTextNode(`Quoted total · ${fmtMoney(data.totals?.quoted||0,project.currency)}\n${fmtNumber(hours)} hrs · ${crewDays} crew days`));
  refreshFloatingTotal();
}
function previewEstimateTimeSummary(){
  if(!state.projectData)return;
  renderEstimateTimeSummary(state.projectData,Number($('#project-hours-per-day').value),Number($('#project-crew-size').value));
}
function refreshFloatingTotal(){
  $('#floating-estimate-total').classList.toggle('hidden',state.view!=='estimate'||!state.projectId);
}
document.addEventListener('DOMContentLoaded',()=>{
  ['#project-hours-per-day','#project-crew-size'].forEach(selector=>$(selector).addEventListener('input',previewEstimateTimeSummary));
  document.addEventListener('click',event=>{const button=event.target.closest('[data-password-target]');if(!button)return;const input=document.getElementById(button.dataset.passwordTarget),show=input.type==='password';input.type=show?'text':'password';if(!button.classList.contains('login-eye'))button.textContent=show?'Hide':'Show';button.setAttribute('aria-pressed',String(show));button.setAttribute('aria-label',show?'Hide password':'Show password');});
  document.addEventListener('submit',event=>{event.target.querySelectorAll('[data-password-target]').forEach(button=>{document.getElementById(button.dataset.passwordTarget).type='password';if(!button.classList.contains('login-eye'))button.textContent='Show';button.setAttribute('aria-pressed','false');button.setAttribute('aria-label','Show password');});},true);
  window.addEventListener('scroll',refreshFloatingTotal,{passive:true});window.addEventListener('resize',refreshFloatingTotal);
  new MutationObserver(refreshFloatingTotal).observe($('#estimate-view'),{attributes:true,attributeFilter:['class']});
  $('#floating-estimate-total').addEventListener('click',()=>$('#metric-quoted').scrollIntoView({behavior:'smooth',block:'center'}));
  $('#toggle-all-categories').addEventListener('click',()=>{
    const lines=state.projectData?.lines||[];
    const allCollapsed=lines.length>0&&lines.every(line=>estimateViewState.collapsed.has(scopeKey(estimateSectionName(line))));
    estimateViewState.bulkCollapsed=!allCollapsed;
    for(const line of lines){const key=scopeKey(estimateSectionName(line));if(allCollapsed)estimateViewState.collapsed.delete(key);else estimateViewState.collapsed.add(key);}
    renderGroupedEstimate(lines);
  });
});
function syncCategoryToggle(){
  const button=$('#toggle-all-categories'),lines=state.projectData?.lines||[];
  button.classList.toggle('hidden',state.view!=='estimate'||!state.projectId);
  button.disabled=!lines.length;
  const collapsed=lines.length>0&&lines.every(line=>estimateViewState.collapsed.has(scopeKey(estimateSectionName(line))));
  const label=collapsed?'Expand all categories':'Collapse all categories';
  button.textContent=collapsed?'▲':'▼';
  button.title=label;button.setAttribute('aria-label',label);button.setAttribute('aria-expanded',String(!collapsed));
}

;
/* light_prices.js */
/* Quoted lighting packages: inline details, explicit arithmetic, editable working copies. */
const lightPriceState={request:0,detailRequest:0,offset:0,total:0,selected:null,item:null,results:[],suppliers:[],editing:false,dirty:false,busy:false,photoDataUrl:null,removePhoto:false,photoLoading:false,photoReadId:0};
function renderSupplierPicker(options){
  const active=document.activeElement,preserve=$('#light-price-supplier').contains(active)&&active.matches('input'),all=active?.dataset?.allSuppliers!==undefined,activeValue=active?.value;
  lightPriceState.supplierOptions=options;
  const selected=lightPriceState.suppliers;
  $('#light-price-supplier summary').textContent=selected.length===0?'All suppliers':selected.length===1?selected[0]:`${selected.length} suppliers`;
  $('#light-price-supplier .supplier-choices').innerHTML=`<label><input type="checkbox" data-all-suppliers ${selected.length?'':'checked'}>All suppliers</label>`+options.map(s=>`<label><input type="checkbox" data-supplier value="${escapeHtml(s)}" ${selected.includes(s)?'checked':''}>${escapeHtml(s)}</label>`).join('');
  filterSupplierOptions();
  if(preserve){const control=$$('#light-price-supplier input').find(el=>all?el.dataset.allSuppliers!==undefined:el.value===activeValue);control?.focus();}
}
function filterSupplierOptions(){
  const term=$('#supplier-filter').value.trim().toLocaleLowerCase();
  $$('#light-price-supplier .supplier-choices label').forEach(label=>{label.hidden=!label.querySelector('[data-all-suppliers]')&&!label.textContent.toLocaleLowerCase().includes(term);});
  const box=$('#light-price-supplier .supplier-choices');box.querySelector('.supplier-no-match')?.remove();
  if(!$$('#light-price-supplier input[data-supplier]').some(el=>!el.parentElement.hidden))box.insertAdjacentHTML('beforeend','<p class="supplier-no-match helper-text">No matching suppliers.</p>');
}
function lightMoney(value){return value===null||value===undefined?'Not priced':fmtMoney(value,'AUD');}
function lightRate(value){return value===null||value===undefined?'Not priced':new Intl.NumberFormat('en-AU',{style:'currency',currency:'AUD',minimumFractionDigits:2,maximumFractionDigits:4}).format(value);}
function lightQty(value){return value===null||value===undefined?'Not set':fmtNumber(value,4);}
function lightPhotoURL(item){return `/api/light-prices/${item.id}/photo?v=${item.revision||0}`;}
function resetLightPrices(){
  if(typeof resetQuoteReview==='function')resetQuoteReview();
  $('#light-price-import-form').reset();$('#light-price-import-status').textContent='';
  lightPriceState.request++;lightPriceState.detailRequest++;
  Object.assign(lightPriceState,{selected:null,item:null,results:[],suppliers:[],editing:false,dirty:false,busy:false,photoDataUrl:null,removePhoto:false,photoLoading:false,photoReadId:(lightPriceState.photoReadId||0)+1});
  const box=$('#light-price-detail');box.classList.add('hidden');$('#light-prices-view').appendChild(box);box.innerHTML='';
  $('#light-include-hidden').checked=false;$('#light-price-results').innerHTML='';$('#light-price-search').value='';$('#supplier-filter').value='';renderSupplierPicker([]);
}
function confirmLightDiscard(){return !lightPriceState.dirty||confirm('Discard the unsaved changes to this light?');}
function closeLightPrice(remember=true){
  if(lightPriceState.busy||!confirmLightDiscard())return false;
  lightPriceState.detailRequest++;
  Object.assign(lightPriceState,{selected:null,item:null,editing:false,dirty:false,photoDataUrl:null,removePhoto:false,photoLoading:false,photoReadId:(lightPriceState.photoReadId||0)+1});
  const box=$('#light-price-detail');box.classList.add('hidden');$('#light-prices-view').appendChild(box);box.innerHTML='';
  $$('.light-price-card').forEach(card=>card.setAttribute('aria-expanded','false'));
  $$('.light-price-result').forEach(card=>card.classList.remove('is-expanded'));
  if(remember)rememberPage('light-prices',null);
  return true;
}
function lightLabels(item){
  const type=item.light_type?`<span class="light-type">${escapeHtml(item.light_type)}</span>`:'';
  const symbols=(item.symbols||[]).map(code=>`<span class="light-symbol">${escapeHtml(code)}</span>`).join('');
  return `${type}${symbols}${item.hidden?'<span class="light-caution">Non-lighting</span>':''}`;
}
function lightMeta(fields){
  return fields.filter(Boolean).map(escapeHtml).join(' &middot; ');
}
function lightCard(item){
  const warnings=[item.missing_prices?`${item.missing_prices} unpriced included row(s)`:null,item.difference_count?`${item.difference_count} row total(s) differ from qty x rate`:null,!item.included_count?'No rows included':null].filter(Boolean);
  const metadata=lightMeta([item.supplier,item.cat_no,item.project,item.quote_date,item.reference]);
  const unit=!item.primary_unit||item.primary_unit==='primary unit'?'unit':item.primary_unit;
  return `<a class="light-price-card" href="#/light-prices/${item.id}" data-light-open="${item.id}" aria-expanded="false">
    <div class="light-card-main">
      ${item.has_photo?`<img class="light-card-photo" src="${lightPhotoURL(item)}" alt="" loading="lazy">`:'<span class="light-card-placeholder" aria-hidden="true">&#9788;</span>'}
      <div>
        <div class="light-card-title"><strong>${escapeHtml(item.display_name||item.description)}</strong>${lightLabels(item)}</div>
        ${item.nickname?`<span class="light-nickname">${escapeHtml(item.nickname)}</span>`:''}
        ${metadata?`<small>${metadata}</small>`:''}
        ${warnings.map(text=>`<small class="light-caution">${escapeHtml(text)}</small>`).join('')}
      </div>
    </div>
    <div class="light-price-card-cost">
      <span>Supply / ${escapeHtml(unit)} (ex GST)</span>
      <b>${lightMoney(item.connected_unit_ex)}</b>
      <small>${item.source_count>1?`${item.source_count} sources &middot; `:''}<span class="light-expand-text">Details / edit &#9662;</span></small>
    </div>
  </a>`;
}
async function loadLightPrices(offset=0,saved=null){
  if(lightPriceState.busy||!confirmLightDiscard())return false;
  const request=++lightPriceState.request;lightPriceState.detailRequest++;
  const query=$('#light-price-search').value.trim(),suppliers=[...lightPriceState.suppliers];
  $('#light-price-status').textContent='Searching supplier quotes...';
  const data=await api(`/api/light-prices?q=${encodeURIComponent(query)}&offset=${offset}${$('#light-include-hidden').checked?'&include_hidden=1':''}${suppliers.map(s=>'&supplier='+encodeURIComponent(s)).join('')}`);
  if(request!==lightPriceState.request||(saved&&(lightPriceState.item!==saved||lightPriceState.editing)))return false;
  if(offset && offset>=data.total)return loadLightPrices(Math.floor(Math.max(0,data.total-1)/40)*40,saved);
  lightPriceState.dirty=false;closeLightPrice(false);
  Object.assign(lightPriceState,{offset,total:data.total,results:data.results});
  renderSupplierPicker(data.suppliers||[]);
  $('#light-price-status').textContent=data.total?`${offset+1}-${offset+data.results.length} of ${data.total} matches. Click a result to expand it here.`:'No matches. Try a symbol, light type, name, supplier or catalogue number.';
  $('#light-price-results').innerHTML=data.results.map(item=>`<article class="light-price-result" data-light-id="${item.id}">${lightCard(item)}</article>`).join('');
  $('#light-price-prev').disabled=offset===0;$('#light-price-next').disabled=offset+data.results.length>=data.total;
  if(saved&&state.view==='light-prices')displayLightItem(saved,false);
  if(state.view==='light-prices')rememberPage('light-prices',lightPriceState.selected,true);
  return true;
}
function lightTotals(item){
  return `<div class="light-total-grid"><div><span>Main row unit rate</span><strong>${lightRate(item.main_row_unit_ex)}</strong><small>Not the combined package price</small></div><div><span>${item.missing_prices?'Partial included row total':'Included row total'}</span><strong>${lightMoney(item.connected_total_ex)}</strong><small>${item.included_count} of ${item.component_count} rows included</small></div><div><span>Division quantity</span><strong>${lightQty(item.base_qty)}</strong><small>${escapeHtml(item.primary_unit||'primary unit')}(s)</small></div><div class="light-package-total"><span>Package supply / ${escapeHtml(item.primary_unit||'primary unit')}</span><strong>${lightRate(item.connected_unit_ex)}</strong><small>AUD excluding GST</small></div></div><p class="light-formula">${item.connected_unit_ex===null?'A complete package unit price is unavailable. Check the included rows and division quantity.':`${lightMoney(item.connected_total_ex)} included row total &divide; ${lightQty(item.base_qty)} ${escapeHtml(item.primary_unit||'primary unit')}(s) = <strong>${lightRate(item.connected_unit_ex)} per ${escapeHtml(item.primary_unit||'primary unit')}</strong>`}</p>`;
}
function lightWarnings(item){
  const messages=[];
  if(item.missing_prices)messages.push(`${item.missing_prices} included row(s) have no usable total. The sum is partial, and the package unit price is deliberately withheld. A blank price is not treated as a quoted zero.`);
  if(!item.base_qty||item.base_qty<0)messages.push('The division quantity is missing or zero. Enter the number of primary units before calculating a package unit price.');
  if(!item.included_count)messages.push('No component rows are included in this package.');
  if(item.difference_count)messages.push(`${item.difference_count} included quoted row total(s) differ from quantity x rate. The selected quoted totals are used, not silently replaced. Change the total basis in Edit details when appropriate.`);
  if(item.implicit_links)messages.push(`${item.implicit_links} included row(s) were linked to the preceding light because the source type was blank. Check that accessories or freight belong to this light; untick Include when they do not.`);
  if(item.base_differs)messages.push('The division quantity differs from the first row quantity. This may be intentional for sets or lengths; confirm the correct package basis.');
  return messages.length?`<div class="light-warning-box" role="note">${messages.map(message=>`<p>${escapeHtml(message)}</p>`).join('')}</div>`:'';
}
function lightReadTable(item){
  return `<div class="table-scroll"><table class="mini-table light-calculation-table"><caption>All amounts are AUD ex GST. Only included rows contribute. Per-primary amounts show up to 4 decimals; displayed rounding can differ slightly from the unrounded division.</caption><thead><tr><th>Include</th><th>Component / source</th><th>Quote qty</th><th>Unit rate</th><th>Qty &times; rate</th><th>Quoted row total</th><th>Total used</th><th>Qty / primary</th><th>Cost / primary</th></tr></thead><tbody>${item.components.map((c,index)=>`<tr class="${c.included?'':'light-excluded'}"><td>${c.included?'&#10003; Yes':'&#10007; No'}</td><td><strong>${escapeHtml(c.description)}</strong><small>${escapeHtml(c.supplier)} &middot; ${escapeHtml(c.cat_no)}</small><small>Row ${index+1} &middot; ${c.page?`PDF page ${c.page}`:'Manual / workbook row'} &middot; ${escapeHtml(c.connection_basis||'Imported connection')}</small>${c.status?`<small>${escapeHtml(c.status)}</small>`:''}</td><td>${lightQty(c.quantity)}</td><td>${lightRate(c.unit_ex)}</td><td>${lightMoney(c.calculated_total_ex)}</td><td>${lightMoney(c.total_ex)}${c.has_difference?`<small class="light-caution">Difference ${c.difference_ex>0?'+':''}${lightMoney(c.difference_ex)}</small>`:''}</td><td><strong>${c.included?lightMoney(c.resolved_total_ex):'Excluded'}</strong><small>${c.total_mode==='calculated'?'Qty x rate':'Quoted total'}</small></td><td>${lightQty(c.quantity_per_primary)}</td><td>${c.included?lightRate(c.contribution_unit_ex):'Excluded'}</td></tr>`).join('')}</tbody><tfoot><tr><th colspan="6">${item.missing_prices?'Partial sum of included totals':'Sum of included totals'}</th><th>${lightMoney(item.connected_total_ex)}</th><th>&divide; ${lightQty(item.base_qty)}</th><th>${lightRate(item.connected_unit_ex)}</th></tr></tfoot></table></div>`;
}
function lightSource(item){
  return `<details class="light-source-record"><summary>Original import / audit information</summary><p class="helper-text">Source: ${escapeHtml(item.source||'Not recorded')}<br>Original quote: ${escapeHtml(item.original_reference||'')} &middot; ${escapeHtml(item.original_project||'')} &middot; ${escapeHtml(item.original_quote_date||'')}<br>${item.edit_count||0} saved edit(s). ${item.updated_at?`Last saved ${escapeHtml(item.updated_at)}${item.edited_by?' by '+escapeHtml(item.edited_by):''}.`:''} Working edits stay in this price library; the source PDF and shared estimating catalogue are not changed.</p><div class="table-scroll"><table class="mini-table"><thead><tr><th>Row</th><th>Original description / cat no</th><th>Original qty</th><th>Original rate</th><th>Original total</th></tr></thead><tbody>${item.components.map((c,i)=>`<tr><td>${i+1}</td><td>${escapeHtml(c.original?.Description||'Manually added / original not recorded')}<small>${escapeHtml(c.original?.['Cat No']||'')}</small></td><td>${escapeHtml(String(c.original?.Qty??''))}</td><td>${escapeHtml(String(c.original?.['Unit Ex GST']??''))}</td><td>${escapeHtml(String(c.original?.['Total Ex GST']??''))}</td></tr>`).join('')}</tbody></table></div></details>`;
}
function lightSourcePicker(item){
  if(!(item.sources?.length>1))return '';
  const options=item.sources.map((source,index)=>{
    const label=lightMeta([source.project,source.reference,source.quote_date]);
    return `<option value="${Number(source.id)}" ${source.id===item.id?'selected':''}>${index+1}. ${label}</option>`;
  });
  return `<label class="light-quote-picker">Source quote (${options.length} matching prices)
    <select id="light-quote-source">${options.join('')}</select></label>`;
}
function renderLightDetail(item){
  Object.assign(lightPriceState,{item,editing:false,dirty:false,photoDataUrl:null,removePhoto:false,photoLoading:false,photoReadId:(lightPriceState.photoReadId||0)+1});
  const box=$('#light-price-detail');
  box.innerHTML=`<div class="panel-heading light-detail-heading">
    <div><p class="eyebrow">Connected supply calculation</p><h3>${escapeHtml(item.display_name||item.description)}</h3>
      ${lightSourcePicker(item)||`<p class="helper-text">${lightMeta([item.project,item.reference,item.quote_date])}</p>`}
    </div>
    <div class="inline-actions"><button type="button" class="button primary small" data-light-edit>Edit details / photo</button><button type="button" class="button secondary small" data-light-close>Close</button></div>
    </div>
    ${item.has_photo?`<img class="light-detail-photo" src="${lightPhotoURL(item)}" alt="${escapeHtml(item.display_name||item.description)}">`:''}
    ${lightTotals(item)}${lightWarnings(item)}${item.notes?`<p class="light-item-notes">${escapeHtml(item.notes)}</p>`:''}${lightReadTable(item)}${lightSource(item)}`;
  const picker=$('#light-quote-source');
  if(picker)picker.addEventListener('change',async()=>{
    picker.disabled=true;
    try{await showLightPrice(picker.value);}
    catch(error){picker.value=String(item.id);toast(error.message,true);}
    finally{picker.disabled=false;}
  });
}
function matchingLightCard(item){
  // A deep link or source switch can point at a different quote for this same price.
  const ids=new Set([item.id,...(item.sources||[]).map(source=>source.id)]);
  return $$('#light-price-results [data-light-id]').find(card=>ids.has(Number(card.dataset.lightId)));
}
function displayLightItem(item,allowInsert=true){
  let card=matchingLightCard(item);
  if(!card&&!allowInsert)return;
  lightPriceState.dirty=false;closeLightPrice(false);
  lightPriceState.selected=item.id;
  if(!card){
    card=document.createElement('article');
    card.className='light-price-result';
    $('#light-price-results').prepend(card);
  }
  card.dataset.lightId=String(item.id);
  card.innerHTML=lightCard(item);
  const box=$('#light-price-detail');card.appendChild(box);card.classList.add('is-expanded');card.querySelector('.light-price-card').setAttribute('aria-expanded','true');
  box.classList.remove('hidden');renderLightDetail(item);rememberPage('light-prices',item.id);
}
async function showLightPrice(id){
  id=Number(id);if(lightPriceState.busy)return;
  if(lightPriceState.selected===id){closeLightPrice();return;}
  if(!confirmLightDiscard())return;
  const request=++lightPriceState.detailRequest;
  const data=await api(`/api/light-prices/${id}`);
  if(request!==lightPriceState.detailRequest||state.view!=='light-prices')return;
  displayLightItem(data.item);
}
function lightEditRow(c){
  const field=(key,label,value,attributes='')=>`<input name="${key}" aria-label="${label}" ${attributes} value="${escapeHtml(String(value??''))}">`;
  return `<tr data-light-component="${c.id||''}"><td><input name="included" type="checkbox" aria-label="Include this component in package total" ${c.included?'checked':''}></td><td><textarea name="description" aria-label="Component description" rows="2" maxlength="4000" required>${escapeHtml(c.description||'')}</textarea><div class="light-component-identifiers">${field('supplier','Component supplier',c.supplier,'maxlength="250" placeholder="Supplier"')}${field('cat_no','Catalogue number',c.cat_no,'maxlength="250" placeholder="Cat no"')}</div>${field('status','Pricing status',c.status,'maxlength="100" placeholder="Status / note"')}</td><td>${field('quantity','Quoted component quantity',c.quantity,'type="number" min="0" max="1000000000000" step="any"')}</td><td>${field('unit_ex','Unit rate excluding GST',c.unit_ex,'type="number" min="0" max="1000000000000" step="any"')}</td><td><span data-calculated-total>${lightMoney(c.calculated_total_ex)}</span><small>Qty x rate</small></td><td>${field('total_ex','Quoted row total excluding GST',c.total_ex,'type="number" min="0" max="1000000000000" step="any"')}<small>Retained when not used</small></td><td><select name="total_mode" aria-label="Which row total to use"><option value="quoted" ${c.total_mode!=='calculated'?'selected':''}>Quoted total</option><option value="calculated" ${c.total_mode==='calculated'?'selected':''}>Qty x rate</option></select><strong data-used-total>${lightMoney(c.resolved_total_ex)}</strong><small data-row-difference></small></td></tr>`;
}
function lightSymbolField(symbol){
  const value=escapeHtml(symbol);
  return `<span class="light-symbol-input"><input data-light-symbol value="${value}" aria-label="Edit drawing symbol ${value}" size="${Math.max(3,symbol.length)}" maxlength="40" autocomplete="off" spellcheck="false"><button type="button" data-light-remove-symbol aria-label="Remove drawing symbol ${value}">×</button></span>`;
}
function lightLabelFields(item){
  const types=['Batten','Bollard','Ceiling light','Downlight','Emergency light','Exit sign','Floodlight',
    'High bay','Linear','Low bay','Oyster light','Panel light','Pendant','Spotlight','Step light',
    'Street light','Strip light','Track light','Troffer','Tube light','Uplight','Wall light'];
  return `<div class="light-label-fields">
    <div class="light-label-heading"><label for="light-type">Light type</label><button id="light-reset-type" class="text-button" type="button">Use automatic type</button></div>
    <input id="light-type" name="light_type" list="light-type-options" value="${escapeHtml(item.light_type)}" placeholder="Choose or enter a type" maxlength="80" autocomplete="off">
    <datalist id="light-type-options">${types.map(type=>`<option value="${type}"></option>`).join('')}</datalist>
    <div class="light-label-heading"><label for="light-symbol-entry">Drawing symbols</label><button id="light-reset-symbols" class="text-button" type="button">Use detected symbols</button></div>
    <div id="light-symbol-list">${item.symbols.map(lightSymbolField).join('')}</div>
    <div class="light-symbol-add"><input id="light-symbol-entry" placeholder="LT12, D1, D2" autocomplete="off" spellcheck="false" aria-describedby="light-symbol-help"><button id="light-symbol-add" type="button" class="button secondary small">Add symbol</button></div>
    <small id="light-symbol-help">Enter one or more symbols separated by commas. Click a symbol to edit it or × to remove it.</small>
  </div>`;
}
function lightSymbolValues(values){
  const symbols=new Set();
  for(const value of values){
    for(const token of value.split(/[,;\r\n]+/)){
      const code=token.trim().replace(/\s+/g,' ').toUpperCase();
      if(!code)continue;
      if(code.length>40)throw new Error('Each drawing symbol must be 40 characters or fewer.');
      symbols.add(code);
    }
  }
  if(symbols.size>100)throw new Error('Use up to 100 drawing symbols for one fitting.');
  return [...symbols];
}
function lightLabelChanges(item,form){
  const changes={labels_revision:item.labels_revision};
  const type=form.querySelector('#light-type'),value=type.value.trim();
  if(type.dataset.auto==='true')changes.light_type='';
  else if(value!==item.light_type)changes.light_type=value;
  const entries=$$('[data-light-symbol],#light-symbol-entry',form).map(input=>input.value).filter(Boolean);
  // Leave imported lists intact when editing unrelated fields, even on large shared fittings.
  const unchanged=codes=>codes.length===item.symbols.length&&codes.every((code,i)=>code===item.symbols[i]);
  if(!unchanged(entries)){
    const symbols=lightSymbolValues(entries);
    if(!unchanged(symbols))changes.symbols=symbols;
  }
  return changes;
}
function bindLightLabels(form,item){
  const list=$('#light-symbol-list'),entry=$('#light-symbol-entry'),type=$('#light-type');
  function setSymbols(symbols){
    list.innerHTML=symbols.map(lightSymbolField).join('');
    entry.value='';
    entry.setCustomValidity('');
    markLightDirty();
  }
  function add(){
    try{
      setSymbols(lightSymbolValues([...$$('[data-light-symbol]',list).map(input=>input.value),entry.value]));
      entry.focus();
    }catch(error){
      entry.setCustomValidity(error.message);entry.reportValidity();
    }
  }
  $('#light-symbol-add').addEventListener('click',add);
  form.querySelector('.light-label-fields').addEventListener('keydown',event=>{
    if(!event.target.matches('[data-light-symbol],#light-symbol-entry'))return;
    if(event.key==='Enter'&&!event.isComposing){event.preventDefault();add();}
  });
  entry.addEventListener('paste',event=>{
    const text=event.clipboardData?.getData('text/plain');
    if(/[\r\n]/.test(text)){
      event.preventDefault();
      entry.setRangeText(text.replace(/[\r\n]+/g,', '),entry.selectionStart,entry.selectionEnd,'end');
      add();
    }
  });
  list.addEventListener('input',event=>{
    const input=event.target;
    if(!input.matches('[data-light-symbol]'))return;
    input.size=Math.max(3,input.value.length);
    input.setAttribute('aria-label','Edit drawing symbol '+input.value);
    input.nextElementSibling.setAttribute('aria-label','Remove drawing symbol '+input.value);
  });
  form.addEventListener('input',()=>entry.setCustomValidity(''));
  list.addEventListener('click',event=>{
    const button=event.target.closest('[data-light-remove-symbol]');
    if(!button)return;
    button.closest('.light-symbol-input').remove();
    entry.setCustomValidity('');entry.focus();markLightDirty();
  });
  $('#light-reset-symbols').addEventListener('click',()=>setSymbols(item.detected_symbols));
  $('#light-reset-type').addEventListener('click',()=>{
    type.value=item.detected_type||'';type.dataset.auto='true';markLightDirty();
  });
  type.addEventListener('input',()=>delete type.dataset.auto);
}
function renderLightEditor(){
  const item=lightPriceState.item;if(!item)return;
  Object.assign(lightPriceState,{editing:true,dirty:false,photoDataUrl:null,removePhoto:false,photoLoading:false,photoReadId:(lightPriceState.photoReadId||0)+1});
  const input=(key,label,value,attrs='')=>`<label>${label}<input name="${key}" value="${escapeHtml(String(value??''))}" ${attrs}></label>`;
  $('#light-price-detail').innerHTML=`<form id="light-edit-form"><div class="panel-heading"><div><p class="eyebrow">Edit price library working copy</p><h3>Light details &amp; photo</h3></div><button type="button" class="button secondary small" data-light-cancel>Cancel</button></div><p class="helper-text">Light type and drawing symbols are shared across projects for matching fittings. Price edits apply to this quote only. Saved estimates and the catalogue stay unchanged.</p><div class="light-editor-top"><div class="light-editor-fields">${input('description','Light name',item.display_name||item.description,'required maxlength="1000"')}${lightLabelFields(item)}${input('nickname','Searchable nickname',item.nickname,'maxlength="120" placeholder="For example: Office batten"')}<div class="light-editor-pair">${input('base_qty','Primary quantity / divisor',item.base_qty,'type="number" min="0" max="1000000000000" step="any"')}${input('primary_unit','Primary unit label',item.primary_unit,'required maxlength="40" placeholder="For example: fitting, set, m"')}</div><div class="light-editor-pair">${input('reference','Quote reference (working label)',item.reference,'required maxlength="250"')}${input('quote_date','Quote date',item.quote_date,'type="date"')}</div>${input('project','Quoted project',item.project,'maxlength="500"')}<label>Light notes / specification<textarea name="notes" rows="3" maxlength="10000">${escapeHtml(item.notes||'')}</textarea></label></div><div class="light-photo-editor"><div class="light-photo-zone" id="light-photo-zone" tabindex="0" role="group" aria-label="Light photo. Drop an image here or click here and press Control V to paste."><div id="light-photo-preview"></div><strong>Drop or paste a light photo</strong><p>Copy image (not the image address), click here, then press Ctrl+V / Cmd+V.</p><label class="button secondary small light-photo-choose">Choose image<input id="light-photo-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"></label><small>PNG, JPEG, WebP, GIF or BMP &middot; up to 12 MB</small></div><button type="button" class="text-button danger-text" data-light-remove-photo>Remove photo</button><p id="light-photo-status" class="helper-text" role="status"></p></div></div><div class="panel-heading"><div><h3>Connected component rows</h3><p class="helper-text">Untick Include to leave a row out of the package. Choose which total to use explicitly. Blank means unpriced; enter 0 only when it really is a quoted zero.</p></div><button type="button" class="button secondary small" data-light-add-component>+ Component</button></div><div class="table-scroll"><table class="mini-table light-edit-table"><thead><tr><th>Include</th><th>Component / supplier / cat no</th><th>Qty</th><th>Unit rate ex GST</th><th>Calculated</th><th>Quoted total ex GST</th><th>Total to use</th></tr></thead><tbody id="light-edit-rows">${item.components.map(lightEditRow).join('')}</tbody></table></div><div id="light-live-totals" aria-live="polite"></div><p id="light-save-error" class="form-error" role="alert"></p><div class="light-edit-actions"><span id="light-dirty-label" class="helper-text">No unsaved changes</span><button type="button" class="button secondary" data-light-cancel>Cancel</button><button type="submit" class="button primary">Save light details</button></div></form>`;
  renderLightPhotoPreview();updateLightPreview();
  const form=$('#light-edit-form');
  bindLightLabels(form,item);
  form.addEventListener('input',event=>{markLightDirty();if(!event.target.closest('.light-label-fields'))updateLightPreview();});
  form.addEventListener('change',event=>{if(event.target.type!=='file'){markLightDirty();updateLightPreview();}});
  form.addEventListener('submit',event=>{event.preventDefault();saveLightDetails().catch(error=>{const box=$('#light-save-error');if(box)box.textContent=error.message;toast(error.message,true);});});
  $('#light-photo-file').addEventListener('change',event=>{const file=event.target.files?.[0];if(file)readLightPhoto(file);});
  const zone=$('#light-photo-zone');
  zone.addEventListener('click',event=>{if(!event.target.closest('label,input,button'))zone.focus({preventScroll:true});});
  ['dragenter','dragover'].forEach(name=>zone.addEventListener(name,event=>{event.preventDefault();event.stopPropagation();zone.classList.add('dragover');}));
  zone.addEventListener('dragleave',()=>zone.classList.remove('dragover'));
  zone.addEventListener('drop',event=>{event.preventDefault();event.stopPropagation();zone.classList.remove('dragover');const file=event.dataTransfer?.files?.[0];if(file)readLightPhoto(file);else $('#light-photo-status').textContent='Drop an image file, or use Copy image and paste here. Image links are not imported.';});
  form.addEventListener('paste',event=>{
    const images=[...(event.clipboardData?.items||[])].filter(item=>item.kind==='file'&&item.type.startsWith('image/'));
    const file=images[0]?.getAsFile();
    if(file){event.preventDefault();event.stopPropagation();readLightPhoto(file);}
    else if(event.target.closest('#light-photo-zone')){event.preventDefault();$('#light-photo-status').textContent='No image was found on the clipboard. Use Copy image rather than Copy image address, or choose an image file.';}
  });
}
function markLightDirty(){lightPriceState.dirty=true;const label=$('#light-dirty-label');if(label)label.textContent='Unsaved changes - Save light details to apply';}
function renderLightPhotoPreview(){
  const item=lightPriceState.item;
  const src=lightPriceState.photoDataUrl||(!lightPriceState.removePhoto&&item.has_photo?lightPhotoURL(item):null);
  $('#light-photo-preview').innerHTML=src?`<img src="${src}" alt="Light photo preview">`:'<span class="light-photo-empty" aria-hidden="true">&#9788;</span>';
}
function readLightPhoto(file){
  const status=$('#light-photo-status');
  if(lightPriceState.busy)return;
  if(!/^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type)){status.textContent='Choose a PNG, JPEG, WebP, GIF or BMP image.';return;}
  if(file.size>12*1024*1024){status.textContent='The image must be smaller than 12 MB.';return;}
  const itemId=lightPriceState.selected;const readId=(lightPriceState.photoReadId||0)+1;lightPriceState.photoReadId=readId;lightPriceState.photoLoading=true;markLightDirty();status.textContent='Reading image...';
  const reader=new FileReader();reader.onload=()=>{
    if(lightPriceState.photoReadId!==readId)return;lightPriceState.photoLoading=false;
    if(!lightPriceState.editing||lightPriceState.selected!==itemId)return;
    lightPriceState.photoDataUrl=String(reader.result);lightPriceState.removePhoto=false;
    renderLightPhotoPreview();markLightDirty();status.textContent='Photo ready. Save light details to store it with this light.';
  };reader.onerror=()=>{if(lightPriceState.photoReadId!==readId)return;lightPriceState.photoLoading=false;status.textContent='The image could not be read. Try choosing the file again.';};reader.readAsDataURL(file);
}
function readLightEdit(){
  const form=$('#light-edit-form');
  const payload={expected_revision:lightPriceState.item.revision};
  ['description','nickname','notes','primary_unit','reference','quote_date','project'].forEach(key=>payload[key]=form.querySelector(`.light-editor-fields [name="${key}"]`).value);
  if(payload.description===(lightPriceState.item.display_name||lightPriceState.item.description))delete payload.description;
  const numeric=value=>value.trim()===''?null:Number(value);
  payload.base_qty=numeric(form.elements.namedItem('base_qty').value);
  payload.components=$$('#light-edit-rows tr').map(row=>{
    const component={id:row.dataset.lightComponent?Number(row.dataset.lightComponent):null,included:row.querySelector('[name="included"]').checked};
    ['description','supplier','cat_no','status','total_mode'].forEach(key=>component[key]=row.querySelector(`[name="${key}"]`).value);
    ['quantity','unit_ex','total_ex'].forEach(key=>component[key]=numeric(row.querySelector(`[name="${key}"]`).value));return component;
  });
  if(lightPriceState.photoDataUrl)payload.photo_data_url=lightPriceState.photoDataUrl;
  else if(lightPriceState.removePhoto)payload.remove_photo=true;
  return payload;
}
function lightPreviewProduct(quantity,rate){
  if(quantity===null||rate===null||!Number.isFinite(quantity)||!Number.isFinite(rate)||quantity<0||rate<0)return null;
  // Decimal multiplication with cents rounding, matching the server's ROUND_HALF_UP.
  const decimal=value=>{const [mantissa,exponent='0']=String(value).toLowerCase().split('e');const fraction=(mantissa.split('.')[1]||'').length;return [BigInt(mantissa.replace('.','')),fraction-Number(exponent)];};
  const [a,as]=decimal(quantity),[b,bs]=decimal(rate),scale=as+bs-2,product=a*b;
  const cents=scale<=0?product*10n**BigInt(-scale):(product+10n**BigInt(scale)/2n)/(10n**BigInt(scale));
  return Number(cents)/100;
}
function updateLightPreview(){
  if(!$('#light-edit-form'))return;
  const data=readLightEdit(),old=lightPriceState.item;
  const item={...old,...data,components:data.components.map((c,index)=>({...old.components[index],...c})),component_count:data.components.length,included_count:0,missing_prices:0,connected_total_ex:0,difference_count:0,implicit_links:0};
  item.components.forEach((c,index)=>{
    c.calculated_total_ex=lightPreviewProduct(c.quantity,c.unit_ex);
    c.resolved_total_ex=c.total_mode==='calculated'?c.calculated_total_ex:c.total_ex;
    c.difference_ex=c.total_ex!==null&&c.calculated_total_ex!==null?c.total_ex-c.calculated_total_ex:null;
    c.has_difference=c.difference_ex!==null&&Math.abs(c.difference_ex)>=.009;
    if(c.included){item.included_count++;if(c.resolved_total_ex===null)item.missing_prices++;else item.connected_total_ex+=c.resolved_total_ex;if(c.has_difference&&c.total_mode==='quoted')item.difference_count++;if((c.connection_basis||'').toLowerCase().includes('previous'))item.implicit_links++;}
    const row=$$('#light-edit-rows tr')[index];row.querySelector('[data-calculated-total]').textContent=lightMoney(c.calculated_total_ex);row.querySelector('[data-used-total]').textContent=c.included?lightMoney(c.resolved_total_ex):'Excluded';row.querySelector('[data-row-difference]').textContent=c.has_difference?`Quoted difference: ${lightMoney(c.difference_ex)}`:'';row.classList.toggle('light-excluded',!c.included);
  });
  item.main_row_unit_ex=item.components[0]?.unit_ex??null;item.base_differs=Boolean(item.components.length&&item.base_qty!==item.components[0].quantity);
  item.connected_unit_ex=item.base_qty>0&&!item.missing_prices&&item.included_count?item.connected_total_ex/item.base_qty:null;
  $('#light-live-totals').innerHTML='<h3>Live calculation preview</h3>'+lightTotals(item)+lightWarnings(item);
}
async function saveLightDetails(){
  const form=$('#light-edit-form');if(!form||!form.reportValidity()||lightPriceState.busy)return;
  if(lightPriceState.photoLoading){$('#light-save-error').textContent='Please wait for the image to finish loading, then save.';return;}
  const payload={...readLightEdit(),...lightLabelChanges(lightPriceState.item,form)};
  lightPriceState.busy=true;$('#light-save-error').textContent='';
  const buttons=$$('button,input,textarea,select',form);buttons.forEach(button=>button.disabled=true);
  let result;
  try{
    result=await api(`/api/light-prices/${lightPriceState.selected}`,{method:'PATCH',body:payload});
  }finally{lightPriceState.busy=false;buttons.forEach(button=>button.disabled=false);}
  if(form!==$('#light-edit-form'))return;
  const item=result.item;
  // Editing a price can split or merge cards. Label edits also affect other prices.
  displayLightItem(item);
  toast('Light details saved.');
  if(state.view==='light-prices'){
    try{await loadLightPrices(lightPriceState.offset,item);}
    catch(error){toast('Changes saved. Refresh the list to see all updated prices.',true);}
  }
}
document.addEventListener('DOMContentLoaded',()=>{
  let timer;
  const runSearch=()=>loadLightPrices().catch(error=>toast(error.message,true));
  $('#light-include-hidden').addEventListener('change',()=>{clearTimeout(timer);runSearch();});
  $('#supplier-filter').addEventListener('input',filterSupplierOptions);
  $('#supplier-filter').addEventListener('keydown',event=>{if(event.key==='Enter')event.preventDefault();});
  $('#light-price-supplier').addEventListener('change',event=>{if(event.target.id==='supplier-filter')return;clearTimeout(timer);if(event.target.dataset.allSuppliers!==undefined){lightPriceState.suppliers=[];}else{lightPriceState.suppliers=$$('#light-price-supplier input[data-supplier]:checked').map(el=>el.value);}renderSupplierPicker(lightPriceState.supplierOptions||[]);runSearch();});
  document.addEventListener('click',event=>{const picker=$('#light-price-supplier');if(!picker.contains(event.target))picker.open=false;});
  $('#light-price-supplier').addEventListener('keydown',event=>{if(event.key==='Escape'){event.currentTarget.open=false;event.currentTarget.querySelector('summary').focus();}});
  $('#light-price-search').addEventListener('input',()=>{clearTimeout(timer);lightPriceState.request++;timer=setTimeout(runSearch,250);});
  $('#light-price-search-form').addEventListener('submit',event=>{event.preventDefault();clearTimeout(timer);runSearch();});
  $('#light-price-prev').addEventListener('click',()=>loadLightPrices(Math.max(0,lightPriceState.offset-40)).catch(error=>toast(error.message,true)));
  $('#light-price-next').addEventListener('click',()=>loadLightPrices(lightPriceState.offset+40).catch(error=>toast(error.message,true)));
  $('#light-price-results').addEventListener('click',event=>{
    const open=event.target.closest('[data-light-open]');
    if(open&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey){event.preventDefault();showLightPrice(open.dataset.lightOpen).catch(error=>toast(error.message,true));}
    if(event.target.closest('[data-light-edit]'))renderLightEditor();
    if(event.target.closest('[data-light-close]'))closeLightPrice();
    if(event.target.closest('[data-light-cancel]')&&!lightPriceState.busy&&confirmLightDiscard())renderLightDetail(lightPriceState.item);
    if(event.target.closest('[data-light-add-component]')){
      $('#light-edit-rows').insertAdjacentHTML('beforeend',lightEditRow({id:null,description:'',supplier:'',cat_no:'',status:'Manual',included:1,total_mode:'calculated',quantity:1,unit_ex:null,total_ex:null}));markLightDirty();updateLightPreview();
    }
    if(event.target.closest('[data-light-remove-photo]')){lightPriceState.photoReadId=(lightPriceState.photoReadId||0)+1;lightPriceState.photoLoading=false;lightPriceState.photoDataUrl=null;lightPriceState.removePhoto=true;renderLightPhotoPreview();markLightDirty();$('#light-photo-status').textContent='Photo will be removed when you save.';}
  });
  $('#light-price-floating-search').addEventListener('click',()=>{$('#light-price-search-form').scrollIntoView({behavior:'smooth',block:'center'});$('#light-price-search').focus({preventScroll:true});});
  document.addEventListener('click',event=>{
    if(event.target.closest('.nav-button,.brand-home')&&!event.ctrlKey&&!event.metaKey&&state.view==='light-prices'&&lightPriceState.dirty&&!confirmLightDiscard()){event.preventDefault();event.stopImmediatePropagation();}
  },true);
});
window.addEventListener('beforeunload',event=>{if(lightPriceState.dirty){event.preventDefault();event.returnValue='';}});

;
/* v23.js */
/* v2.3 project workspace. All totals use the same visible projects as the board. */
function projectOutcome(project) {
  return project.award_status==='won'?'<span class="project-outcome is-won">&#10003; Won</span>':project.award_status==='lost'?'<span class="project-outcome is-lost">&#10007; Lost</span>':'';
}
function syncProjectOutcome(editable=true) {
  const value=$('#brief-award-status').value;
  $$('[data-award-status]').forEach(button=>{
    button.disabled=!editable;
    button.setAttribute('aria-pressed',String(Boolean(value)&&button.dataset.awardStatus===value));
  });
  $('#brief-award-label').textContent=value==='won'?'Project won':value==='lost'?'Project not won':'Not recorded';
}
function closeProjectPicker() {
  $('#project-picker-menu').classList.add('hidden');
  $('#project-picker-button').setAttribute('aria-expanded','false');
}
function renderProjectPicker() {
  const active=state.projects.find(p=>p.id===state.projectId);
  $('#project-picker-label').textContent=active?.name||'Choose a project';
  $('#project-picker-button').disabled=!state.projects.some(p=>p.can_view);
  const term=$('#project-picker-search').value.trim().toLowerCase();
  const projects=state.projects.filter(p=>p.can_view&&`${p.name} ${builderText(p)}`.toLowerCase().includes(term))
    .sort((a,b)=>(b.updated_at||'').localeCompare(a.updated_at||'')||b.id-a.id);
  $('#project-picker-options').innerHTML=projects.length?projects.map(p=>`<button type="button" class="project-picker-option" role="option" aria-selected="${p.id===state.projectId}" data-project-pick="${p.id}"><strong>${escapeHtml(p.name)}</strong><small>${escapeHtml(builderText(p, 'No builder assigned'))} &middot; ${escapeHtml(statusNames[p.status]||p.status)}${p.can_edit?'':' &middot; Read-only'}</small></button>`).join(''):'<p class="helper-text">No matching projects.</p>';
}
function monthMoney(projects,key) {
  const values=new Map();
  projects.filter(p=>p.status!=='closed').forEach(p=>values.set(p.currency,(values.get(p.currency)||0)+Number(p.totals?.[key]||0)));
  return values.size?[...values].map(([currency,value])=>`${escapeHtml(currency)} ${fmtMoney(value,currency)}`).join('<br>'):'&mdash;';
}
function renderCalendarSummary(projects) {
  const prefix=localDateKey(workspaceState.month).slice(0,7);
  const created=state.projects.filter(p=>(p.created_at||'').slice(0,7)===prefix).length;
  const won=projects.filter(p=>p.award_status==='won'),lost=projects.filter(p=>p.award_status==='lost');
  const hours=projects.filter(p=>p.status!=='closed').reduce((sum,p)=>sum+Number(p.totals?.hours||0),0);
  const items=projects.reduce((sum,p)=>sum+Number(p.line_count||0),0);
  const metrics=[
    ['Projects due this month',projects.length,`${created} projects created this month (across all deadlines)`],
    ['Labour allowance',`${fmtNumber(hours,2)} hrs`,`${items} estimate items across this month's projects`],
    ['Total labour price',monthMoney(projects,'labor'),'Hours at project rate plus fixed labour allowances; excludes overhead and GST'],
    ['Total material cost',monthMoney(projects,'material'),'Includes project material markup; excludes overhead and GST'],
    ['Total estimate / quoted value',monthMoney(projects,'quoted'),'Current saved estimate values; excluding GST'],
  ];
  $('#calendar-summary').innerHTML=`<div class="calendar-metric-grid">${metrics.map(([label,value,note])=>`<article class="calendar-metric" title="${escapeHtml(note)}"><span>${label}</span><strong>${value}</strong></article>`).join('')}</div><div class="calendar-status-summary">${Object.entries(statusNames).map(([key,label])=>`<span>${label} <b>${projects.filter(p=>p.status===key).length}</b></span>`).join('')}<span class="outcome-won">&#10003; Won <b>${won.length}</b></span><span class="outcome-lost">&#10007; Lost <b>${lost.length}</b></span><span>Result not recorded <b>${projects.length-won.length-lost.length}</b></span></div><p class="helper-text">Won estimate value: <strong>${monthMoney(won,'quoted')}</strong> &middot; Lost estimate value: <strong>${monthMoney(lost,'quoted')}</strong></p>`;
  renderCalendarAgenda(projects);
}
function renderCalendarAgenda(monthProjects) {
  const selected=workspaceState.calendarDay||'';
  const projects=selected?state.projects.filter(p=>p.submission_deadline===selected||(p.status==='in_review'&&p.review_deadline===selected)):monthProjects;
  const heading=selected?dateLabel(selected):workspaceState.month.toLocaleDateString('en-AU',{month:'long',year:'numeric'});
  const dateCell=p=>{
    const submission=!selected||p.submission_deadline===selected;
    const review=p.status==='in_review'&&p.review_deadline===(selected||p.submission_deadline);
    return `${dateLabel(selected||p.submission_deadline)}<small>${submission?(review?'Submission · Review due':'Submission deadline'):'Review deadline'}</small>`;
  };
  $('#calendar-agenda').innerHTML=`<div class="calendar-agenda-heading"><div><h3>${selected?'Day agenda':'Project details'} &mdash; ${escapeHtml(heading)}</h3><p class="helper-text">${projects.length} project${projects.length===1?'':'s'}${selected?' with submission or review deadlines':' with submission deadlines'}</p></div>${selected?'<button type="button" class="button secondary" data-calendar-month-agenda>Show full month</button>':''}</div>`+(projects.length?`<div class="table-scroll"><table class="mini-table calendar-project-table"><thead><tr><th>Deadline</th><th>Project / builders</th><th>Team / estimator</th><th>Progress</th><th>Result</th><th>Items</th><th>Labour hrs</th><th>Material cost</th><th>Labour price</th><th>Quoted estimate</th></tr></thead><tbody>${projects.map(p=>`<tr data-calendar-preview="${p.id}" data-calendar-date="${escapeHtml(selected||p.submission_deadline)}" data-event-kind="${selected&&p.submission_deadline!==selected?'review':'submission'}"><td>${dateCell(p)}</td><td><button type="button" class="text-button" data-project-brief="${p.id}">${escapeHtml(p.name)}</button><small>${escapeHtml(builderText(p, 'No builder assigned'))}</small></td><td>${escapeHtml(teamNames(p))}<small>${escapeHtml(p.owner_name||p.created_by_name||'Not recorded')}</small></td><td>${projectStatus(p)}</td><td>${projectOutcome(p)||'<span class="helper-text">Not recorded</span>'}</td><td>${p.line_count||0}</td><td>${fmtNumber(p.totals?.hours||0,2)}</td><td>${escapeHtml(p.currency)} ${fmtMoney(p.totals?.material||0,p.currency)}</td><td>${escapeHtml(p.currency)} ${fmtMoney(p.totals?.labor||0,p.currency)}</td><td><strong>${escapeHtml(p.currency)} ${fmtMoney(p.totals?.quoted||0,p.currency)}</strong></td></tr>`).join('')}</tbody>${selected?'':`<tfoot><tr><th colspan="7">Monthly totals (ex GST; Closed excluded)</th><td>${monthMoney(projects,'material')}</td><td>${monthMoney(projects,'labor')}</td><td>${monthMoney(projects,'quoted')}</td></tr></tfoot>`}</table></div>`:`<div class="calendar-agenda-empty"><strong>No deadlines ${selected?'on this date':'this month'}</strong><p class="helper-text">${selected?'Choose another date to see its submission and review agenda.':'Projects appear here when a submission deadline is added.'}</p></div>`);
}

async function deleteUserAccount() {
  const user=workspaceState.users.find(u=>u.id===workspaceState.userId);
  if(!user||user.id===state.user.id)return;
  const answer=prompt(`Permanently delete ${user.name}'s login?\n\nTheir projects, estimates, notes and history will stay. Owned projects will transfer to your account, with team access preserved. All their sessions will be revoked.\n\nType the exact username to confirm: ${user.username}`);
  if(answer===null)return;
  if(answer!==user.username){toast('Username did not match. Nothing was deleted.',true);return;}
  const button=$('#delete-user-button');button.disabled=true;
  try {
    const result=await api(`/api/users/${user.id}`,{method:'DELETE',body:{confirm_username:answer}});
    $('#user-dialog').close();await loadUsers();await loadDashboard(false);
    toast(`Account deleted. ${result.transferred_projects} owned project(s) transferred; history retained.`);
  } finally {button.disabled=false;}
}
document.addEventListener('DOMContentLoaded',()=>{
  $('#project-picker-button').addEventListener('click',()=>{
    const menu=$('#project-picker-menu');const opening=menu.classList.contains('hidden');
    if(!opening){closeProjectPicker();return;}
    $('#project-picker-search').value='';renderProjectPicker();
    menu.classList.remove('hidden');$('#project-picker-button').setAttribute('aria-expanded','true');
    $('#project-picker-options').scrollTop=0;$('#project-picker-search').focus({preventScroll:true});
  });
  $('#project-picker-search').addEventListener('input',()=>{renderProjectPicker();$('#project-picker-options').scrollTop=0;});
  $('#project-picker-options').addEventListener('click',async event=>{
    const button=event.target.closest('[data-project-pick]');if(!button)return;
    closeProjectPicker();$('#project-picker-button').disabled=true;
    try{await loadProject(Number(button.dataset.projectPick));}catch(error){toast(error.message,true);}
    finally{renderProjectPicker();$('#project-picker-button').focus({preventScroll:true});}
  });
  $('#project-picker-wrap').addEventListener('keydown',event=>{
    if(event.key==='Escape'){closeProjectPicker();$('#project-picker-button').focus();return;}
    if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key)||$('#project-picker-menu').classList.contains('hidden'))return;
    const options=$$('.project-picker-option'),current=options.indexOf(document.activeElement);if(!options.length)return;
    if(event.target===$('#project-picker-search')&&['Home','End'].includes(event.key))return;
    event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?options.length-1:event.key==='ArrowDown'?Math.min(current+1,options.length-1):Math.max(current-1,0);
    options[next].focus();
  });
  document.addEventListener('click',event=>{
    if(!event.target.closest('#project-picker-wrap'))closeProjectPicker();
    const result=event.target.closest('[data-award-status]');
    if(result&&!result.disabled){const field=$('#brief-award-status');field.value=field.value===result.dataset.awardStatus?'':result.dataset.awardStatus;syncProjectOutcome(true);}
  });
  $('#delete-user-button').addEventListener('click',()=>deleteUserAccount().catch(error=>toast(error.message,true)));
});

;
/* profile.js */
/* Account photos are staged locally and saved with the profile, never in a catalogue. */
const profilePhotoState={dataUrl:null,remove:false,reading:false,readId:0,dirty:false,busy:false};
function profileInitials(name){
  const words=String(name||'').trim().split(/\s+/).filter(Boolean);
  if(!words.length)return '?';
  return (Array.from(words[0])[0]+(words.length>1?Array.from(words.at(-1))[0]:'')).toLocaleUpperCase();
}
function profilePhotoURL(user){return `/api/auth/profile/photo?v=${Number(user.avatar_version||0)}`;}
function fillAvatar(element,user,source){
  if(!element)return;
  const initials=profileInitials(user?.name||user?.username);
  element.replaceChildren();
  const fallback=()=>{element.replaceChildren();const span=document.createElement('span');span.className='avatar-initials';span.textContent=initials;span.setAttribute('aria-hidden','true');element.append(span);};
  if(!source){fallback();return;}
  const image=document.createElement('img');image.alt='';image.src=source;
  image.addEventListener('error',fallback,{once:true});element.append(image);
}
function renderAccountAvatar(user){fillAvatar($('#account-avatar'),user,user.has_avatar?profilePhotoURL(user):null);}
function clearProfilePhoto(){
  profilePhotoState.readId++;
  Object.assign(profilePhotoState,{dataUrl:null,remove:false,reading:false,dirty:false,busy:false});
  const input=$('#profile-photo-file');if(input)input.value='';
  if($('#profile-photo-preview'))$('#profile-photo-preview').replaceChildren();
}
function resetProfilePhoto(user){
  clearProfilePhoto();
  renderProfilePhoto();
  $('#profile-photo-status').textContent='';
}
function renderProfilePhoto(){
  const user={...state.user,name:$('#profile-name').value||state.user?.name};
  const source=profilePhotoState.dataUrl||(!profilePhotoState.remove&&user.has_avatar?profilePhotoURL(user):null);
  fillAvatar($('#profile-photo-preview'),user,source);
  $('#profile-remove-photo').disabled=profilePhotoState.busy||(!source&&!profilePhotoState.reading);
}
function readProfilePhoto(file){
  const status=$('#profile-photo-status');if(profilePhotoState.busy||!file)return;
  if(!/^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type)){status.textContent='Choose a PNG, JPG, WebP, GIF or BMP image file.';return;}
  if(!file.size||file.size>8*1024*1024){status.textContent='Choose a non-empty image smaller than 8 MB.';return;}
  const request=++profilePhotoState.readId,userId=state.user?.id;
  profilePhotoState.reading=true;status.textContent='Preparing photo preview...';
  const reader=new FileReader();
  reader.onload=()=>{
    if(request!==profilePhotoState.readId||state.user?.id!==userId)return;
    const image=new Image();
    image.onload=()=>{
      if(request!==profilePhotoState.readId||state.user?.id!==userId)return;
      profilePhotoState.reading=false;
      if(image.naturalWidth*image.naturalHeight>20000000){status.textContent='Use an image with at most 20 megapixels.';return;}
      profilePhotoState.dataUrl=String(reader.result);profilePhotoState.remove=false;profilePhotoState.dirty=true;
      renderProfilePhoto();status.textContent='Photo ready. Select Save profile to apply it.';
    };
    image.onerror=()=>{if(request===profilePhotoState.readId){profilePhotoState.reading=false;status.textContent='The image could not be read. Choose another file.';}};
    image.src=String(reader.result);
  };
  reader.onerror=()=>{if(request===profilePhotoState.readId){profilePhotoState.reading=false;status.textContent='The photo could not be read. Try again.';}};
  reader.readAsDataURL(file);
}
document.addEventListener('DOMContentLoaded',()=>{
  const file=$('#profile-photo-file'),zone=$('#profile-photo-area');
  [$('#profile-photo-ring'),$('#profile-upload-photo')].forEach(button=>button.addEventListener('click',()=>{if(!profilePhotoState.busy)file.click();}));
  file.addEventListener('change',()=>{readProfilePhoto(file.files[0]);file.value='';});
  $('#profile-name').addEventListener('input',renderProfilePhoto);
  $('#profile-remove-photo').addEventListener('click',()=>{
    if(profilePhotoState.busy)return;
    profilePhotoState.readId++;profilePhotoState.reading=false;profilePhotoState.dataUrl=null;profilePhotoState.remove=true;profilePhotoState.dirty=true;
    renderProfilePhoto();$('#profile-photo-status').textContent='Initials will replace your photo when you save your profile.';
  });
  let depth=0;
  zone.addEventListener('dragenter',event=>{event.preventDefault();depth++;if(!profilePhotoState.busy)zone.classList.add('photo-drop-active');});
  zone.addEventListener('dragover',event=>{event.preventDefault();event.dataTransfer.dropEffect=profilePhotoState.busy?'none':'copy';});
  zone.addEventListener('dragleave',()=>{if(--depth<=0){depth=0;zone.classList.remove('photo-drop-active');}});
  zone.addEventListener('drop',event=>{
    event.preventDefault();depth=0;zone.classList.remove('photo-drop-active');
    if(profilePhotoState.busy)return;
    if(event.dataTransfer.files.length!==1){$('#profile-photo-status').textContent='Drop one image file at a time.';return;}
    readProfilePhoto(event.dataTransfer.files[0]);
  });
  document.addEventListener('click',event=>{
    if(event.target.closest('.nav-button,.brand-home,.profile-admin-links a')&&state.view==='profile'&&(profilePhotoState.dirty||profilePhotoState.reading)&&!event.ctrlKey&&!event.metaKey){
      if(profilePhotoState.busy||!confirm('Leave without saving your profile photo change?')){event.preventDefault();event.stopImmediatePropagation();}
      else clearProfilePhoto();
    }
  },true);
});
window.addEventListener('beforeunload',event=>{if(profilePhotoState.dirty||profilePhotoState.reading){event.preventDefault();event.returnValue='';}});

;
/* quotation_import.js */
/* Check -> review matching records -> import selected. No silent replacement. */
const quoteImportState={preview:null,busy:false,request:0};
function resetQuoteReview(cancelServer=false){
  const token=quoteImportState.preview?.preview_id;
  quoteImportState.preview=null;quoteImportState.request++;
  const review=$('#light-import-review');if(review){review.classList.add('hidden');review.replaceChildren();}
  if(cancelServer&&token&&state.user)api(`/api/light-prices/previews/${token}`,{method:'DELETE'}).catch(()=>{});
}
function selectedQuoteKeys(){return $$('#light-import-review [data-quote-check]:checked').map(el=>el.value);}
function updateQuoteSelection(){
  const count=selectedQuoteKeys().length,button=$('#light-import-confirm');
  if(button){button.disabled=quoteImportState.busy||!count;button.textContent=`Import selected (${count})`;}
}
function quotePreviewTable(quote){
  return `<details class="quote-row-preview"><summary>Review ${quote.line_count} extracted price rows</summary><div class="table-scroll"><table class="mini-table"><thead><tr><th>Item</th><th>Description / supplier / catalogue</th><th>Qty</th><th>Unit ex GST</th><th>Row total ex GST</th></tr></thead><tbody>${quote.lines.map(row=>`<tr><td>${escapeHtml(row.item_no||'')}</td><td><strong>${escapeHtml(row.description||'')}</strong><small>${escapeHtml(row.supplier||'')} &middot; ${escapeHtml(row.cat_no||'')}</small></td><td>${lightQty(row.quantity)}</td><td>${lightRate(row.unit_ex)}</td><td>${lightMoney(row.total_ex)}</td></tr>`).join('')}</tbody></table></div></details>`;
}
function renderQuoteReview(data){
  const box=$('#light-import-review'),names={new:'New quotation',identical:'Already in library',revised:'Existing reference - changed data / date',matching_data:'Matching data under another reference'};
  box.innerHTML=`<div class="quote-review-heading"><div><p class="eyebrow">Check before saving</p><h3>Review quotation import</h3></div><span class="quote-review-file">${escapeHtml(data.filename)}</span></div><p class="helper-text">The file has been transferred for checking. <strong>No supplier prices have been saved yet.</strong> Exact duplicates cannot be selected. Changed quotations are saved separately, without replacing your existing prices, edits or photos.</p><div class="quote-review-summary"><span>${data.summary.new} new</span><span>${data.summary.identical} identical</span><span>${data.summary.revised+data.summary.matching_data} to review</span></div>${data.notes_excluded?`<p class="quote-review-warning">${data.notes_excluded} notes or unsupported non-price rows were excluded. Review the extracted rows below.</p>`:''}<div class="quote-review-list">${data.quotes.map(quote=>{
    const difference=quote.quoted_total_ex!==null&&Math.abs(quote.quoted_total_ex-quote.parsed_total_ex)>.009;
    return `<article class="quote-review-card is-${quote.status}"><div class="quote-review-top"><label class="quote-select"><input type="checkbox" data-quote-check value="${quote.key}" ${quote.selected?'checked':''} ${quote.can_import?'':'disabled'}><span><strong>${escapeHtml(quote.reference)}</strong><small>${escapeHtml(quote.project||'No project')} &middot; ${escapeHtml(quote.quote_date||'No quote date')}</small></span></label><span class="quote-status">${names[quote.status]}</span></div><p class="quote-selection-help">${quote.status==='identical'?'Identical quotation found. It will be skipped, keeping the existing record.':quote.status==='new'?'Selected for import. Untick this quotation to leave it out.':'Tick to import this quotation as a separate record. Existing quotations will not be changed.'}</p><p class="quote-price-summary">${quote.group_count} packages &middot; ${quote.line_count} rows &middot; Priced-row subtotal: <strong>${lightMoney(quote.parsed_total_ex)}</strong> ex GST${quote.quoted_total_ex!==null?` &middot; Supplier quote total: ${lightMoney(quote.quoted_total_ex)} ex GST`:''}</p>${difference?'<p class="quote-review-warning">The parsed subtotal differs from the supplier quote total. Review all rows and excluded notes before selecting this quotation.</p>':''}${quote.unpriced_rows?`<p class="quote-review-warning">${quote.unpriced_rows} row(s) are not priced. Blank prices remain unpriced, not zero.</p>`:''}${quote.matching_product_rows&&quote.status==='new'?`<p class="helper-text">${quote.matching_product_rows} supplier/catalogue row(s) already appear in your library. A new quote preserves its own pricing history rather than updating those rows.</p>`:''}${quote.matches.length?`<div class="quote-existing"><strong>Existing match${quote.match_count>1?'es':''}</strong>${quote.matches.map(match=>`<p>${escapeHtml(match.reference)} &middot; ${escapeHtml(match.quote_date||'No date')} &middot; ${escapeHtml(match.project||'No project')}<small>${escapeHtml(match.source||'Source not recorded')}</small></p>`).join('')}${quote.match_count>quote.matches.length?`<small>Plus ${quote.match_count-quote.matches.length} more existing matches.</small>`:''}</div>`:''}${quotePreviewTable(quote)}</article>`;
  }).join('')}</div><p class="helper-text">Review expires after 30 minutes. Selected quotations are saved together only after you confirm.</p><div class="quote-review-actions"><button id="light-import-cancel" type="button" class="button secondary">Cancel review</button><button id="light-import-confirm" type="button" class="button primary">Import selected</button></div><p id="light-import-review-status" class="helper-text" role="status"></p>`;
  box.classList.remove('hidden');updateQuoteSelection();
}
function setQuoteBusy(busy){
  quoteImportState.busy=busy;
  $('#light-price-check-button').disabled=busy;$('#light-price-file').disabled=busy;
  $$('#light-import-review button').forEach(el=>el.disabled=busy);
  $$('#light-import-review [data-quote-check]').forEach(el=>el.disabled=busy||quoteImportState.preview?.quotes.find(q=>q.key===el.value)?.status==='identical');
  updateQuoteSelection();
}
async function checkQuotation(event){
  event.preventDefault();
  const file=$('#light-price-file').files[0];if(!file||quoteImportState.busy||lightPriceState.busy||!confirmLightDiscard())return;
  if(file.size>30*1024*1024){$('#light-price-import-status').textContent='Choose a file smaller than 30 MB.';return;}
  if(lightPriceState.dirty){lightPriceState.dirty=false;closeLightPrice(false);}
  resetQuoteReview(true);const request=++quoteImportState.request;setQuoteBusy(true);
  $('#light-price-import-status').textContent='Checking quotation contents and existing library records...';
  try{
    const body=new FormData();body.append('file',file);
    const data=await api('/api/light-prices/preview',{method:'POST',body});
    if(request!==quoteImportState.request)return;
    quoteImportState.preview=data;renderQuoteReview(data);
    $('#light-price-import-status').textContent='Check complete. Review the checkboxes below, then confirm the import.';
  }catch(error){if(request===quoteImportState.request)$('#light-price-import-status').textContent=error.message;}
  finally{setQuoteBusy(false);}
}
async function confirmQuotationImport(){
  if(quoteImportState.busy||!quoteImportState.preview)return;
  const selected=selectedQuoteKeys();if(!selected.length)return;
  const token=quoteImportState.preview.preview_id;
  setQuoteBusy(true);$('#light-import-review-status').textContent='Saving selected quotations...';
  try{
    const result=await api('/api/light-prices/import',{method:'POST',body:{preview_id:token,selected}});
    const message=`Added ${result.quotes_added} quotations, ${result.groups_added} packages and ${result.lines_added} rows. ${result.quotes_skipped} identical quotation(s) skipped; ${result.quotes_not_selected} not selected. Existing quotations were not overwritten.`;
    resetQuoteReview();$('#light-price-import-form').reset();$('#light-price-import-status').textContent=message;toast('Selected supplier prices imported.');
    await loadLightPrices();
  }catch(error){const target=$('#light-import-review-status')||$('#light-price-import-status');target.textContent=error.message;}
  finally{setQuoteBusy(false);}
}
document.addEventListener('DOMContentLoaded',()=>{
  $('#light-price-import-form').addEventListener('submit',checkQuotation);
  $('#light-price-file').addEventListener('change',()=>{resetQuoteReview(true);$('#light-price-import-status').textContent='File selected. Click Check quotation before importing.';});
  $('#light-import-review').addEventListener('change',event=>{if(event.target.matches('[data-quote-check]'))updateQuoteSelection();});
  $('#light-import-review').addEventListener('click',event=>{
    if(event.target.closest('#light-import-confirm'))confirmQuotationImport();
    if(event.target.closest('#light-import-cancel')&&!quoteImportState.busy){resetQuoteReview(true);$('#light-price-import-form').reset();$('#light-price-import-status').textContent='Review cancelled. No prices were imported.';}
  });
});

;
/* import_history.js */
/* Upload history is requested only when the info dialog is opened. */
const uploadHistoryState={request:0,offset:0,limit:20,total:0,hasMore:false,timer:null};
function resetUploadHistory(){
  uploadHistoryState.request++;clearTimeout(uploadHistoryState.timer);
  Object.assign(uploadHistoryState,{offset:0,total:0,hasMore:false});
  $('#import-history-search-form')?.reset();
  if($('#import-history-results'))$('#import-history-results').replaceChildren();
  if($('#import-history-status'))$('#import-history-status').textContent='';
  if($('#import-history-page'))$('#import-history-page').textContent='';
}
function uploadHistoryDate(value){
  const d=new Date(value);
  return Number.isNaN(d.getTime())?String(value||'Date not recorded'):d.toLocaleString('en-AU',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
}
function renderUploadHistory(data){
  const target=$('#import-history-results');
  target.innerHTML=data.uploads.length?data.uploads.map(row=>{
    const library=row.kind==='catalog'?'Catalogue':'Light prices';
    const counts=row.kind==='catalog'?`${row.sheets} sheet${row.sheets===1?'':'s'} \u00b7 ${row.items} assemblies \u00b7 ${row.components} components`:`${row.quotes} quotation${row.quotes===1?'':'s'} \u00b7 ${row.items} packages \u00b7 ${row.components} price rows`;
    return `<article class="upload-history-entry"><div class="upload-history-heading"><span class="upload-library kind-${row.kind}">${library}</span><time>${escapeHtml(uploadHistoryDate(row.imported_at))}</time></div><h3>${escapeHtml(row.filename)}</h3><p class="upload-history-counts">${counts}${row.skipped?` \u00b7 ${row.skipped} duplicates skipped`:''}</p><p class="helper-text">Uploaded by: <strong>${escapeHtml(row.uploader_name)}</strong>${row.is_mine?' (you)':''}${row.legacy?' \u00b7 Legacy source record':''}</p>${row.references_text||row.projects_text?`<details><summary>Source details</summary>${row.references_text?`<p><strong>${row.kind==='catalog'?'Sheets':'Quotation references'}:</strong> ${escapeHtml(row.references_text)}</p>`:''}${row.projects_text?`<p><strong>Projects:</strong> ${escapeHtml(row.projects_text)}</p>`:''}</details>`:''}</article>`;
  }).join(''):'<div class="history-empty"><h3>No matching uploads</h3><p>Try another search or choose All uploads. Older records without an uploader are not included in My uploads.</p></div>';
  $('#import-history-status').textContent=`${data.total} matching file record${data.total===1?'':'s'}`;
  $('#import-history-page').textContent=data.total?`${data.offset+1}-${data.offset+data.uploads.length} of ${data.total}`:'0 results';
  $('#import-history-prev').disabled=data.offset===0;
  $('#import-history-next').disabled=!data.has_more;
}
async function refreshUploadHistory(offset=uploadHistoryState.offset){
  if(!state.user||!$('#import-history-dialog').open)return;
  const request=++uploadHistoryState.request,owner=state.user.id;
  const query=new URLSearchParams({q:$('#import-history-search').value.trim(),kind:$('#import-history-kind').value,who:$('#import-history-who').value,limit:uploadHistoryState.limit,offset});
  $('#import-history-status').textContent='Loading uploaded files...';
  $('#import-history-results').setAttribute('aria-busy','true');
  $('#import-history-prev').disabled=true;$('#import-history-next').disabled=true;
  try{
    const data=await api(`/api/import-history?${query}`);
    if(request!==uploadHistoryState.request||state.user?.id!==owner||!$('#import-history-dialog').open)return;
    Object.assign(uploadHistoryState,{offset:data.offset,total:data.total,hasMore:data.has_more});
    renderUploadHistory(data);
  }catch(error){
    if(request===uploadHistoryState.request&&state.user?.id===owner){$('#import-history-status').textContent=error.message;$('#import-history-results').replaceChildren();$('#import-history-page').textContent='';}
  }finally{if(request===uploadHistoryState.request)$('#import-history-results').removeAttribute('aria-busy');}
}
function searchUploadHistory(){clearTimeout(uploadHistoryState.timer);refreshUploadHistory(0);}
document.addEventListener('DOMContentLoaded',()=>{
  $('#import-history-button').addEventListener('click',()=>{
    $('#import-history-dialog').showModal();refreshUploadHistory(0);$('#import-history-search').focus({preventScroll:true});
  });
  $('#import-history-dialog').addEventListener('close',()=>{uploadHistoryState.request++;clearTimeout(uploadHistoryState.timer);});
  $('#import-history-search-form').addEventListener('submit',event=>{event.preventDefault();searchUploadHistory();});
  $('#import-history-search').addEventListener('input',()=>{
    clearTimeout(uploadHistoryState.timer);uploadHistoryState.request++;
    $('#import-history-prev').disabled=true;$('#import-history-next').disabled=true;
    uploadHistoryState.timer=setTimeout(searchUploadHistory,250);
  });
  [$('#import-history-kind'),$('#import-history-who')].forEach(el=>el.addEventListener('change',searchUploadHistory));
  $('#import-history-prev').addEventListener('click',()=>refreshUploadHistory(Math.max(0,uploadHistoryState.offset-uploadHistoryState.limit)));
  $('#import-history-next').addEventListener('click',()=>{if(uploadHistoryState.hasMore)refreshUploadHistory(uploadHistoryState.offset+uploadHistoryState.limit);});
});

;
/* project_transfer.js */
/* Portable projects and an account-scoped component clipboard. */
let projectJSONDraft=null,componentClipboard=null,projectJSONBusy=false;
function sydneyMonth(now=new Date()){
 const parts=new Intl.DateTimeFormat('en-AU',{timeZone:'Australia/Sydney',year:'numeric',month:'2-digit'}).formatToParts(now);
 return parts.find(p=>p.type==='year').value+'-'+parts.find(p=>p.type==='month').value;
}
function downloadProjectJSON(data,name){
 const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)+'\n'],{type:'application/json'}));
 const a=document.createElement('a');a.href=url;a.download=name.replace(/[^a-zA-Z0-9_.-]/g,'_')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
let clipboardLoad=0;
const componentChannel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('tec-component-clipboard'):null;
async function refreshComponentClipboard(){
 const owner=state.user?.id,request=++clipboardLoad;if(!owner){componentClipboard=null;syncComponentPaste();return;}
 try{const value=await api('/api/clipboard?t='+Date.now());if(state.user?.id!==owner||request!==clipboardLoad)return;componentClipboard=value.component?value:null;syncComponentPaste();return true;}catch(error){toast(error.message,true);return false;}
}
async function saveComponentClipboard(component){
 const owner=state.user?.id;if(!owner)return;const request=++clipboardLoad;
 const value=await api('/api/clipboard',{method:'POST',body:{component}});
 if(owner!==state.user?.id||request!==clipboardLoad)return;
 componentClipboard=value.component?value:null;syncComponentPaste();
 componentChannel?.postMessage({userId:owner});
 try{localStorage.setItem('tec-clipboard-update',JSON.stringify({userId:owner,at:Date.now()}));}catch(_){}
}
componentChannel?.addEventListener('message',e=>{if(e.data.userId===state.user?.id)refreshComponentClipboard();});
window.addEventListener('storage',e=>{if(e.key==='tec-clipboard-update')refreshComponentClipboard();});
window.addEventListener('focus',()=>{if(document.querySelector('#manual-dialog')?.open)refreshComponentClipboard();});
function syncComponentPaste(){
 const available=Boolean(state.user&&componentClipboard?.userId===state.user.id);
 $('#paste-component-button').disabled=!available;
 $('#paste-component-button').title=available?'Paste '+componentClipboard.component.description:'Copy a component row first';
 $('#component-clipboard-bar').classList.toggle('hidden',!available);
 $('#component-clipboard-label').textContent=available?'Copied: '+componentClipboard.component.description:'';
}

async function openProjectJSON(){
 const select=$('#project-json-select');select.innerHTML=state.projects.map(p=>`<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('');
 if(state.projects.some(p=>p.id===state.projectId))select.value=String(state.projectId);
 $('#project-json-export').disabled=!state.projects.length;
 $('#project-json-status').textContent='';$('#project-json-dialog').showModal();
}
async function projectJSONAction(action){
 if(projectJSONBusy)return;projectJSONBusy=true;const dialog=$('#project-json-dialog');dialog.setAttribute('aria-busy','true');
 const controls=[...dialog.querySelectorAll('button,input,select')];const disabled=controls.map(e=>e.disabled);controls.forEach(e=>e.disabled=true);
 try{await action();}catch(e){$('#project-json-status').textContent=e.message;toast(e.message,true);}
 finally{projectJSONBusy=false;dialog.removeAttribute('aria-busy');controls.forEach((e,i)=>e.disabled=disabled[i]);$('#project-json-import').disabled=!projectJSONDraft;}
}
document.addEventListener('DOMContentLoaded',()=>{
 $('#project-json-open').addEventListener('click',openProjectJSON);
 $('#project-json-dialog').addEventListener('cancel',e=>{if(projectJSONBusy)e.preventDefault();});
 $('#project-json-export').addEventListener('click',()=>projectJSONAction(async()=>{
  const data=await api('/api/projects/'+Number($('#project-json-select').value)+'/json');downloadProjectJSON(data,data.project.name);$('#project-json-status').textContent='Project JSON downloaded.';
 }));
 $('#project-json-example').addEventListener('click',()=>projectJSONAction(async()=>{const response=await fetch('/assets/example_project.json');if(!response.ok)throw new Error('Could not load example');downloadProjectJSON(await response.json(),'TEC_Flow_example_project');}));
 $('#project-json-file').addEventListener('change',async e=>{
  projectJSONDraft=null;$('#project-json-import').disabled=true;$('#project-json-preview').textContent='';$('#project-json-status').textContent='';const file=e.target.files[0];if(!file)return;
  try{
   if(file.size>10*1024*1024)throw new Error('Choose a JSON file smaller than 10 MB.');
   const data=JSON.parse(await file.text());if(data?.format!=='tec-conest-project'||data.version!==1||!data.project?.name||!Array.isArray(data.lines))throw new Error('Choose a TEC Flow project JSON file. Download the example for its format.');
   if(e.target.files[0]!==file)return;
   projectJSONDraft=data;$('#project-json-preview').textContent=`${data.project.name} · ${data.lines.length} estimate items. A new project will be created.`;$('#project-json-import').disabled=false;
  }catch(error){$('#project-json-status').textContent=error.message;}
 });
 $('#project-json-import').addEventListener('click',()=>projectJSONAction(async()=>{
  if(!projectJSONDraft)return;const result=await api('/api/project-json/import',{method:'POST',body:projectJSONDraft});projectJSONDraft=null;$('#project-json-file').value='';$('#project-json-preview').textContent='';await loadDashboard();$('#project-json-dialog').close();location.hash='#/estimate/'+result.id;toast('Project imported');
 }));
 $('#manual-components').addEventListener('click',async e=>{
  const button=e.target.closest('.clipboard-component');if(!button)return;
  try {
   const row=button.closest('.manual-component');
   componentClipboard=null;
   const component=readManualComponents(row)[0];
   if(!component)throw new Error('Choose a component row to copy.');
   await saveComponentClipboard(structuredClone(component));
   $$('#manual-components .clipboard-component').forEach(b=>b.classList.remove('is-copied'));
   button.classList.add('is-copied');syncComponentPaste();toast('Copied: '+component.description);
  }catch(error){componentClipboard=null;syncComponentPaste();toast(error.message,true);}

 });
 $('#clear-component-clipboard').addEventListener('click',()=>saveComponentClipboard(null).catch(e=>toast(e.message,true)));
 $('#refresh-component-clipboard').addEventListener('click',refreshComponentClipboard);
 $('#paste-component-button').addEventListener('click',async()=>{
  if(!await refreshComponentClipboard())return;
  if(componentClipboard?.userId!==state.user?.id)return;
  const c=structuredClone(componentClipboard.component);delete c.id;delete c.project_line_id;delete c.catalog_item_id;c.is_parent=0;c.is_supply_copy=0;
  $('#manual-components').insertAdjacentHTML('beforeend',componentRow(c));refreshManualPricing();toast('Component pasted. Save the item to keep it.');
 });
 new MutationObserver(()=>{if($('#manual-dialog').open)refreshComponentClipboard();else syncComponentPaste();}).observe($('#manual-dialog'),{attributes:true,attributeFilter:['open']});
});

;
/* performance.js */
/* v3.5: on-demand administrator contributions across all three workflows. */
let performanceRequest=0;
function performanceDialog(){
  let dialog=$('#performance-dialog');
  if(dialog)return dialog;
  dialog=document.createElement('dialog');dialog.id='performance-dialog';
  dialog.innerHTML=`<div class="dialog-card"><div class="dialog-heading"><div><span class="eyebrow">CONTRIBUTIONS</span><h2 id="performance-title">View Contribution</h2></div><button type="button" class="icon-button" aria-label="Close performance">×</button></div><div class="performance-toolbar"><label>Period <select id="performance-period"><option value="all">All Time</option><option value="month">Specific month</option><option value="year">Specific year</option><option value="custom">Custom dates</option></select></label><div id="contribution-dates"></div><span class="helper-text">Recorded work across Estimator, Tenders and Opportunities</span></div><div id="performance-body" aria-live="polite"></div></div>`;
  document.body.append(dialog);dialog.setAttribute('aria-labelledby','performance-title');
  dialog.querySelector('[aria-label="Close performance"]').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>performanceRequest++);
  $('#performance-period').onchange=()=>{contributionDates();loadPerformance(dialog.dataset.userId);};
  return dialog;
}
function openPerformance(id){
  const dialog=performanceDialog();dialog.dataset.userId=id;$('#performance-period').value='all';contributionDates();
  if(!dialog.open)dialog.showModal();loadPerformance(id);
}
async function loadPerformance(id){
  const request=++performanceRequest,dialog=performanceDialog(),body=$('#performance-body');
  body.innerHTML='<p class="helper-text">Loading contributions…</p>';
  const {since,until}=contributionRange();
  try{
    const result=await api(`/api/users/${Number(id)}/performance?since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}`);
    if(request!==performanceRequest||!dialog.open)return;
    $('#performance-title').textContent=result.person.name;
    const bars=rows=>rows.length?rows.map(r=>`<div class="performance-bar"><div><span>${escapeHtml(r.action)}</span><b>${r.count}</b></div><meter min="0" max="${Math.max(...rows.map(x=>x.count),1)}" value="${r.count}" aria-label="${escapeHtml(r.action)}: ${r.count}"></meter></div>`).join(''):'<p class="helper-text">No recorded activity for this period.</p>';
    const e=result.estimator,t=result.tenders,h=result.historical,u=result.uploads,o=result.opportunities||{projects:0,total:0,actions:[],rowsAdded:0,rowsUpdated:0};
    const recent=(result.recent||[]).map(row=>{
      const at=new Date(row.created_at),label=Number.isNaN(at.getTime())?row.created_at:at.toLocaleString('en-AU',{timeZone:'Australia/Sydney',dateStyle:'medium',timeStyle:'short'});
      return `<article><span class="performance-app">${escapeHtml(row.app)}</span><div><b>${escapeHtml(row.action)}</b>${row.project?`<p>${escapeHtml(row.project)}</p>`:''}</div><time datetime="${escapeHtml(row.created_at)}">${escapeHtml(label)}</time></article>`;
    }).join('');
    body.innerHTML=`<div class="performance-kpis"><article><span>Estimator projects contributed to</span><strong>${e.projects}</strong><small>${e.total} recorded actions</small></article><article><span>Tender submissions worked on</span><strong>${t.submissions}</strong><small>${t.total} website actions · ${h.periodChaseUps||0} historical chase-ups in range</small></article><article><span>Opportunities contributed to</span><strong>${o.projects}</strong><small>${o.total} recorded actions, including retained deletion history</small></article><article><span>Documents uploaded</span><strong>${u.total}</strong><small>${u.byType.map(x=>escapeHtml(x.kind)+": "+x.count).join(" · ")||"No dated upload records in this period"}</small></article></div><div class="performance-columns performance-workflows"><section><h3>Estimator activity</h3>${bars(e.actions)}</section><section><h3>Tender activity</h3>${bars(t.actions)}${t.rowsAdded||t.rowsUpdated?`<p class="helper-text">Excel imports: ${t.rowsAdded} new submissions and ${t.rowsUpdated} updates.</p>`:''}</section><section><h3>Opportunity activity</h3>${bars(o.actions)}${o.rowsAdded||o.rowsUpdated?`<p class="helper-text">Excel imports: ${o.rowsAdded} new opportunities and ${o.rowsUpdated} updates.</p>`:''}</section></div>${recent?`<section class="performance-recent"><h3>Recent activity</h3><p class="helper-text">Latest 30 recorded actions in the selected period. Times shown in Sydney time.</p>${recent}</section>`:''}`;
  }catch(error){if(request===performanceRequest&&dialog.open)body.innerHTML=`<p role="alert">${escapeHtml(error.message)}</p><button type="button" class="button secondary" id="performance-retry">Retry</button>`;const retry=$('#performance-retry');if(retry)retry.onclick=()=>loadPerformance(id);}
}

function contributionDates(){
 const kind=$('#performance-period').value,month=sydneyMonth(),year=month.slice(0,4),box=$('#contribution-dates');
 box.innerHTML=kind==='month'?`<label>Month <input id="contribution-month" type="month" value="${month}"></label>`:kind==='year'?`<label>Year <input id="contribution-year" type="number" min="1900" max="9998" value="${year}"></label>`:kind==='custom'?`<label>From <input id="contribution-from" type="date" value="${month}-01"></label><label>To <input id="contribution-to" type="date" value="${month}-${String(new Date(Number(year),Number(month.slice(5)),0).getDate()).padStart(2,'0')}"></label>`:'';
 box.querySelectorAll('input').forEach(i=>i.onchange=()=>loadPerformance($('#performance-dialog').dataset.userId));
}
function contributionRange(){
 const kind=$('#performance-period').value;
 if(kind==='month'){const m=$('#contribution-month').value;if(!m)return {since:'',until:''};const [y,n]=m.split('-').map(Number);return {since:m+'-01',until:m+'-'+new Date(y,n,0).getDate()};}
 if(kind==='year'){const y=$('#contribution-year').value;return {since:y+'-01-01',until:y+'-12-31'};}
 if(kind==='custom')return {since:$('#contribution-from').value,until:$('#contribution-to').value};
 return {since:'',until:''};
}

;
/* estimator_ux.js */
/* v3.7.18 Estimator usability. No duplicate project state or database writes. */
function setEstimateSaveState(status){
  const el=document.getElementById('estimate-save-state');
  if(!el)return;
  const states={idle:'Choose a project to begin',saved:'Saved',saving:'Saving...',dirty:'Unsaved changes',error:'Save failed - check the form'};
  const mode=Object.hasOwn(states,status)?status:'idle';
  el.dataset.status=mode;
  el.querySelector('.save-text').textContent=states[mode];
  el.title=mode==='error'?'Some changes were not saved. Check the form below, resolve the error and save again.':states[mode];
}

// A project can be the estimate for more than one opportunity. Keep the lookup
// separate from pricing so editing a quantity never needs to read the Tender store.
let estimateOpportunityLookup = null;

function updateOpportunityButton(lookup) {
  const button = document.getElementById('estimate-opportunities-button');
  button.disabled = !lookup.items.length || lookup.loading;
  button.title = lookup.message;
  if (lookup.items.length > 1) {
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-controls', 'estimate-opportunities-dialog');
  } else {
    button.removeAttribute('aria-haspopup');
    button.removeAttribute('aria-controls');
  }
}

async function renderEstimateOpportunities(projectId, refresh = false) {
  const userId = state.user?.id;
  const current = estimateOpportunityLookup;
  if (current && current.projectId === projectId && current.userId === userId && !refresh) {
    updateOpportunityButton(current);
    return current;
  }

  const lookup = {projectId, userId, items: [], loading: Boolean(projectId && userId),
    message: projectId ? 'Checking linked opportunities…' : 'Select an estimate to view its linked opportunities.'};
  estimateOpportunityLookup = lookup;
  updateOpportunityButton(lookup);
  if (!lookup.loading) return lookup;
  try {
    const result = await api(`/api/projects/${projectId}/opportunities`);
    if (!Array.isArray(result.items)) throw new Error('Missing opportunity links');
    lookup.items = result.items;
    lookup.message = lookup.items.length > 1 ? 'Choose a linked Tender opportunity.' :
      lookup.items.length ? 'Open the linked Tender opportunity.' : 'No opportunity is linked to this estimate.';
  } catch {
    lookup.message = 'Could not check linked opportunities. Reopen the estimate to try again.';
  } finally {
    lookup.loading = false;
    if (estimateOpportunityLookup === lookup) updateOpportunityButton(lookup);
  }
  return lookup;
}

async function openEstimateOpportunity(chosenId) {
  // Verify the current relationship before leaving, including after another user unlinks it.
  const selection = state.projectLoadRequest;
  const lookup = await renderEstimateOpportunities(state.projectId, true);
  if (selection !== state.projectLoadRequest || lookup !== estimateOpportunityLookup || lookup.projectId !== state.projectId ||
      lookup.userId !== state.user?.id || state.view !== 'estimate') return;
  const dialog = document.getElementById('estimate-opportunities-dialog');
  const target = chosenId ? lookup.items.find(item => item.id === chosenId) :
    lookup.items.length === 1 ? lookup.items[0] : null;
  if (target) {
    if (canLeaveEstimate()) location.assign('/tenders/opportunities?' + new URLSearchParams({opportunity: target.id}));
    return;
  }
  if (!lookup.items.length) {
    if (dialog.open) dialog.close();
    toast(lookup.message);
    return;
  }
  const list = document.getElementById('estimate-opportunities-list');
  list.replaceChildren(...lookup.items.map(item => {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button secondary';
    const name = document.createElement('strong');
    name.textContent = item.name;
    const context = document.createElement('small');
    context.textContent = [item.region, item.due && dateLabel(item.due)].filter(Boolean).join(' · ');
    button.append(name, context);
    button.addEventListener('click', () => openEstimateOpportunity(item.id));
    row.append(button);
    return row;
  }));
  if (!dialog.open) dialog.showModal();
}

document.getElementById('estimate-opportunities-button').addEventListener('click', () => openEstimateOpportunity());
function refreshVisibleEstimateOpportunities() {
  if (state.view === 'estimate' && state.projectId && !document.hidden && !estimateOpportunityLookup?.loading) {
    renderEstimateOpportunities(state.projectId, true);
  }
}
window.addEventListener('focus', refreshVisibleEstimateOpportunities);
window.addEventListener('online', refreshVisibleEstimateOpportunities);
window.addEventListener('pageshow', event => { if (event.persisted) refreshVisibleEstimateOpportunities(); });
