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
