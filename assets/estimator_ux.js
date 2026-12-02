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
