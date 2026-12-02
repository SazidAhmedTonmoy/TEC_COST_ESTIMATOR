import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const tender=readFileSync('tenders_frontend/src/components/tender-app.tsx','utf8');
const profile=readFileSync('tenders_frontend/src/components/tender-profile.tsx','utf8');
const layout=readFileSync('assets/workspace-layout.css','utf8');
const estimator=readFileSync('assets/index.html','utf8');
const tenderEntry=readFileSync('tenders_frontend/src/main.tsx','utf8');
const workspaceSwitch=readFileSync('assets/workspace_switch.js','utf8');
const opportunities=readFileSync('tenders_frontend/src/components/opportunities.tsx','utf8');
const analytics=readFileSync('conest_app/opportunity_analytics.py','utf8');

test('Tender Profile stays within the Tender workspace and preserves Opportunities navigation',()=>{
 assert.match(tender,/import TenderProfile from '\.\/tender-profile'/);
 assert.match(tender,/onClick=\{\(\)=>go\('profile'\)\}/);
 assert.match(tender,/<TenderProfile user=\{session\.user\}/);
 const nav=tender.split('const nav=[')[1].split('] as const;')[0];
 assert.deepEqual([...nav.matchAll(/\['[^']+','([^']+)',/g)].map(match=>match[1]),
  ['Dashboard','Opportunities','Open-Awarded','Project Chase-up','Tender Calendar','Projects','Builders','Reminders']);
 assert.doesNotMatch(tender,/href="\/\?workspace=tenders#\/profile"/);
 assert.match(tender,/className="workspace-tab is-active" href="\/tenders\/"/);
 assert.match(profile,/href="\/\?workspace=tenders#\/users"/);
 assert.match(profile,/href="\/\?workspace=tenders#\/settings"/);
 assert.match(workspaceSwitch,/link.href='\/tenders\/profile'/);
});

test('both profiles use the shared responsive layout and the account identity opens the profile',()=>{
 assert.match(estimator,/href="\/assets\/workspace-layout\.css[?"]/);
 assert.match(tenderEntry,/import '..\/..\/assets\/workspace-layout\.css'/);
 assert.match(layout,/\[data-workspace="tenders"\][^{]*\{[^}]*--flow-accent: #f4cf38/);
 assert.match(layout,/@container \(max-width: 37rem\)/);
 assert.match(estimator,/<a class="account-person account-name-link" href="#\/profile"[^>]*><span id="account-avatar"/);
 assert.match(tender,/aria-label="My Profile" className="account-person"/);
 assert.doesNotMatch(estimator+tender,/class(?:Name)?="profile-shortcut"/);
});

test('both account forms keep the photo and its actions above the account fields',()=>{
 for(const template of [estimator,profile]){
  const photo=template.slice(template.indexOf('class="profile-photo-area')>=0?template.indexOf('class="profile-photo-area'):template.indexOf('className="profile-photo-area'));
  assert.ok(photo.indexOf('profile-photo-ring')<photo.indexOf('profile-photo-actions'));
  assert.ok(photo.indexOf('>Change Photo</button>')<photo.indexOf('>Use initials</button>'));
  assert.ok(photo.indexOf('>Use initials</button>')<photo.indexOf('profile-fields'));
  assert.doesNotMatch(photo,/<strong>Profile photo<\/strong>/i);
 }
});

test('Tender-native profile saves against the same account endpoint and rotates CSRF correctly',()=>{
 assert.match(profile,/request\('\/api\/auth\/profile'/);
 assert.match(profile,/method:'PATCH'/);
 assert.match(profile,/session\.csrf=result\.csrf_token/);
 assert.match(profile,/profile photo/i);
 assert.match(profile,/My homepage/);
 assert.match(profile,/Discard unsaved profile changes|beforeunload/);
});

test('Opportunity analytics is visible and readable to any active signed-in account',()=>{
 assert.match(opportunities,/<button aria-pressed=\{analyticsView\} onClick=\{\(\)=>setAnalyticsView\(true\)\}/);
 assert.match(opportunities,/\{analyticsView&&<OpportunityAnalytics\/>\}/);
 assert.doesNotMatch(opportunities,/session\.user\.role==='admin'&&<OpportunityAnalytics/);
 assert.match(analytics,/op\._actor\(user, users\)/);
 assert.doesNotMatch(analytics,/if actor\['role'\] != 'admin'/);
});
