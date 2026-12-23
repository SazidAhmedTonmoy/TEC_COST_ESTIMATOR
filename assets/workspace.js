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
