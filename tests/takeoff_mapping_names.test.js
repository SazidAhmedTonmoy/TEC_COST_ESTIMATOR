const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const ctx = vm.createContext({document:{addEventListener(){}}, escapeHtml:value=>String(value??'')});
vm.runInContext(readFileSync(join(__dirname,'../assets/takeoff.js'),'utf8'),ctx);

const item={id:100,name:'Cable A',description:'Shielded cable'};
const a={id:18,revision:5,catalog:null,target:'Cable A',resolved_item:item,mode:'route',scope:'submains',
  keywords:['Main run','DB feed'],enabled:false,allow_unit:true,note:'Check length'};
const b={...a,id:19,catalog:100,scope:'any',keywords:['Riser']};
const unresolved={...b,id:20,resolved_item:null,resolve_issue:'Choose a catalog ID',catalog:null};

test('groups by resolved item, keeps unresolved mappings separate and searches aliases or catalog details',()=>{
  const rules=[a,b,unresolved];
  const grouped=ctx.groupedMappings(rules);
  assert.equal(grouped.length,2);
  assert.equal(grouped[0].rules.length,2);
  assert.equal(grouped[1].issue,unresolved.resolve_issue);
  assert.equal(ctx.groupedMappings(rules,'CAT-000100')[0].rules.length,2);
  assert.equal(ctx.groupedMappings(rules,'shielded').length,1);
  const [matched]=ctx.groupedMappings(rules,'db FEED');
  assert.equal(matched.rules.length,1);
  assert.equal(matched.rules[0].names[0].index,1);
  assert.equal(matched.rules[0].names[0].name,'DB feed');
});

const fields=(keyword,source)=>new Map([['keyword',keyword],['source',source]]);
test('single name edits preserve rule settings, revision check and siblings',()=>{
  const dialog={rule:a,index:0,space:13};
  let result=ctx.keywordChange(dialog,fields('Main cable'));
  assert.deepEqual([...result.body.keywords],['Main cable','DB feed']);
  for(const field of ['scope','mode','enabled','allow_unit','catalog','target','note'])
    assert.equal(result.body[field],a[field]);
  assert.equal(result.body.expected_revision,a.revision);
  assert.throws(()=>ctx.keywordChange(dialog,fields('DB feed')),/already includes/);
  result=ctx.keywordChange({...dialog,remove:true},fields(''));
  assert.deepEqual([...result.body.keywords],['DB feed']);
  assert.equal(result.method,'POST');
  result=ctx.keywordChange({...dialog,rule:b,remove:true},fields(''));
  assert.equal(result.method,'DELETE');
  assert.equal(result.suffix,'/19');
  assert.equal(result.body.expected_revision,b.revision);
});

test('adds names with the selected settings, including when only allowances exist',()=>{
  const dialog={add:true,space:13,item,options:[a,b]};
  const existing=ctx.keywordChange(dialog,fields('New riser','19')).body;
  assert.equal(existing.id,b.id);
  assert.deepEqual([...existing.keywords],['Riser','New riser']);
  const fresh=ctx.keywordChange({...dialog,options:[]},fields('First name')).body;
  assert.equal(fresh.catalog,item.id);
  assert.equal(fresh.target,item.name);
  assert.equal(fresh.mode,'item');
  assert.deepEqual([...fresh.keywords],['First name']);
});

test('read-only users can inspect rules and see names without mutation controls',()=>{
  ctx.rules=[a,b];
  vm.runInContext('takeoffUI.data={rules,can_edit:false}',ctx);
  const html=ctx.ruleList();
  assert.match(html,/View rule/);
  assert.match(html,/DB feed/);
  assert.doesNotMatch(html,/data-to="(?:add-keyword|rename-keyword|remove-keyword)"/);
});
