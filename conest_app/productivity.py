"""Tender snapshots, attributable prices, presence, checks and deadline reminders."""
import json
import time
from datetime import date, timedelta
from .utils import utc_now, stable_hash, normalize_text
from .workspace import require_project, record_activity, check_revision, visible_projects
from .projects import calculate_project
from .accounts import AccessError


def initialize_productivity(conn):
    conn.executescript('''
    CREATE TABLE IF NOT EXISTS tender_revisions(id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      label TEXT NOT NULL, snapshot_json TEXT NOT NULL, created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL, UNIQUE(project_id,label));
    CREATE TABLE IF NOT EXISTS project_presence(project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, tab_id TEXT NOT NULL,
      last_seen REAL NOT NULL, PRIMARY KEY(project_id,user_id,tab_id));
    CREATE TABLE IF NOT EXISTS check_acknowledgements(project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
      issue_key TEXT NOT NULL, reason TEXT NOT NULL, user_id INTEGER REFERENCES users(id), created_at TEXT NOT NULL,
      PRIMARY KEY(project_id,issue_key));
    CREATE TABLE IF NOT EXISTS deadline_reads(user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      reminder_key TEXT NOT NULL, read_at TEXT NOT NULL, PRIMARY KEY(user_id,reminder_key));
    CREATE TABLE IF NOT EXISTS catalog_price_history(id INTEGER PRIMARY KEY AUTOINCREMENT,
      catalog_item_id INTEGER REFERENCES catalog_items(id) ON DELETE CASCADE,
      related_item_id INTEGER REFERENCES catalog_items(id) ON DELETE SET NULL,
      supplier TEXT NOT NULL DEFAULT '', quote_date TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '',
      snapshot_json TEXT NOT NULL, created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_price_history ON catalog_price_history(catalog_item_id,id DESC);
    ''')


def save_revision(conn,pid,user,payload):
    project=require_project(conn,pid,user)
    check_revision(project,payload)
    label=payload.get('label','').strip()
    if not label or len(label)>100: raise ValueError('Enter a revision name of up to 100 characters')
    if conn.execute('SELECT 1 FROM tender_revisions WHERE project_id=? AND label=?',(pid,label)).fetchone():raise ValueError('A revision with this name already exists. Choose another name.')
    snapshot=calculate_project(conn,pid)
    cursor=conn.execute('INSERT INTO tender_revisions(project_id,label,snapshot_json,created_by,created_at) VALUES(?,?,?,?,?)',
        (pid,label,json.dumps(snapshot),user['id'],utc_now()))
    record_activity(conn,pid,user,'Saved tender revision',label,touch=False)
    return cursor.lastrowid


def revisions(conn,pid,user):
    project = require_project(conn,pid,user,'view')
    from .workspace import permissions
    access = permissions(conn,project,user)
    rows = conn.execute("""SELECT r.id,r.label,r.created_at,r.created_by,r.working_project_id,
      COALESCE(u.name,r.author_name_snapshot) AS author,
      json_extract(r.snapshot_json,'$.totals.quoted') AS quoted,
      json_extract(r.snapshot_json,'$.project.currency') AS currency
      FROM tender_revisions r LEFT JOIN users u ON u.id=r.created_by WHERE r.project_id=? ORDER BY r.id DESC""",(pid,))
    result = []
    for row in rows:
        working_id = row['working_project_id']
        can_open = access['can_edit']
        if working_id and can_open:
            from .workspace import get_project
            can_open = permissions(conn,get_project(conn,working_id),user)['can_edit']
        result.append({**dict(row),'can_open':can_open,'can_redeploy':access['can_edit'],
                       'can_delete':access['can_edit'] and (access['can_manage'] or row['created_by']==user['id'])})
    return result


def delete_revision(conn,pid,rid,user):
    project=require_project(conn,pid,user,'edit')
    from .workspace import permissions
    row=conn.execute('SELECT created_by,label FROM tender_revisions WHERE project_id=? AND id=?',(pid,rid)).fetchone()
    if not row:raise LookupError('Tender revision not found')
    if not permissions(conn,project,user)['can_manage'] and row['created_by']!=user['id']:
        raise AccessError(403,'Only the project owner, revision creator or an administrator can delete it')
    conn.execute('DELETE FROM tender_revisions WHERE project_id=? AND id=?',(pid,rid))
    record_activity(conn,pid,user,'Deleted tender revision',row['label'],touch=False)


def revision_snapshot(conn,pid,rid,user):
    require_project(conn,pid,user,'view')
    row=conn.execute('SELECT * FROM tender_revisions WHERE project_id=? AND id=?',(pid,rid)).fetchone()
    if not row: raise LookupError('Tender revision not found')
    return json.loads(row['snapshot_json'])


def redeploy_revision(conn, pid, rid, user, payload):
    """Restore estimate contents atomically, preserving access and workflow history."""
    project = require_project(conn, pid, user, 'edit')
    if 'expected_revision' not in payload:
        raise ValueError('Refresh the estimate before redeploying a revision')
    check_revision(project, payload)
    snapshot = revision_snapshot(conn, pid, rid, user)
    label = conn.execute('SELECT label FROM tender_revisions WHERE id=? AND project_id=?', (rid, pid)).fetchone()[0]
    from uuid import uuid4
    safety = save_revision(conn, pid, user, {'label': 'Before redeploy · ' + utc_now() + ' · ' + uuid4().hex[:8]})
    fields = ('name', 'client', 'currency', 'material_markup', 'labor_rate',
              'overhead_markup', 'labor_hours_markup', 'hours_per_day', 'crew_size', 'notes', 'scope_order')
    values = {k: snapshot['project'][k] for k in fields if k in snapshot['project']}
    values['dc_factor'] = snapshot['project'].get('dc_factor', 0)
    from .estimate_sections import excluded_categories, encode_exclusions
    values['excluded_categories'] = encode_exclusions(excluded_categories(snapshot['project'].get('excluded_categories')))
    conn.execute('UPDATE projects SET ' + ','.join(k+'=?' for k in values) + ' WHERE id=?', (*values.values(), pid))
    conn.execute('DELETE FROM project_lines WHERE project_id=?', (pid,))
    _insert_revision_contents(conn, pid, snapshot, fresh_ids=False)
    conn.execute('DELETE FROM check_acknowledgements WHERE project_id=?', (pid,))
    record_activity(conn, pid, user, 'Redeployed tender revision', label)
    return {'safety_revision_id': safety, 'revisions': revisions(conn, pid, user)}


def _insert_revision_contents(conn, pid, snapshot, *, fresh_ids):
    """Rebuild the saved estimate rows and area names on the target project."""
    created_at = utc_now()
    columns = {table: {r[1] for r in conn.execute('PRAGMA table_info('+table+')')}
               for table in ('project_lines','project_line_components')}
    def insert(table, row):
        data = {k: v for k, v in row.items() if k in columns[table]}
        if table == 'project_lines' and 'alternative_supply_costs' in data:
            from .lighting_alternatives import encode_prices
            data['alternative_supply_costs'] = encode_prices(data['alternative_supply_costs'])
        # Archived IDs preserve useful revision comparisons; never overwrite another row.
        if fresh_ids:
            data.pop('id',None)
            if table=='project_lines':
                data.update(revision=0,created_at=created_at,updated_at=created_at)
        elif data.get('id') and conn.execute('SELECT 1 FROM '+table+' WHERE id=?', (data['id'],)).fetchone():
            data.pop('id')
        return conn.execute('INSERT INTO '+table+' ('+','.join(data)+') VALUES ('+','.join('?' for _ in data)+')', tuple(data.values())).lastrowid
    for line in snapshot['lines']:
        row = {**line, 'project_id': pid}
        if row.get('catalog_item_id') and not conn.execute('SELECT 1 FROM catalog_items WHERE id=?', (row['catalog_item_id'],)).fetchone():
            row['catalog_item_id'] = None
        line_id = insert('project_lines', row)
        for component in line.get('components', []):
            insert('project_line_components', {**component, 'project_line_id': line_id})
    from .estimate_areas import checked_names
    names=checked_names(snapshot.get('area_names',[]))
    conn.execute('DELETE FROM project_breakdown_areas WHERE project_id=?',(pid,))
    conn.executemany('INSERT INTO project_breakdown_areas(project_id,area,sort_order) VALUES(?,?,?)',
        ((pid,name,i) for i,name in enumerate(names)))


def open_revision(conn, pid, rid, user):
    """Open the revision's editable project. The enclosing write transaction serializes first opens."""
    source = require_project(conn,pid,user,'edit')
    row = conn.execute('SELECT label,working_project_id FROM tender_revisions WHERE project_id=? AND id=?',
                       (pid,rid)).fetchone()
    if row is None:
        raise LookupError('Tender revision not found')
    if row['working_project_id'] is not None:
        require_project(conn,row['working_project_id'],user,'edit')
        return row['working_project_id']

    snapshot = revision_snapshot(conn,pid,rid,user)
    saved = snapshot['project']
    suffix = ' — ' + row['label']
    name = saved['name'][:500-len(suffix)].rstrip() + suffix
    # The saved estimate supplies the prices, scope and quantities. Access comes
    # from the source's current owner and assignments at the moment of creation.
    from .projects import create_project
    from .estimate_sections import excluded_categories, encode_exclusions
    new_id = create_project(conn,{**saved,'name':name,'submission_deadline':None,
                                  'dc_factor':saved.get('dc_factor',0),
                                  'labor_hours_markup':saved.get('labor_hours_markup',0)})['project']['id']
    conn.execute("""UPDATE projects SET owner_id=?,created_by=?,needs_admin_review=?,scope_of_work=?,
                    scope_order=?,excluded_categories=?,submission_deadline=? WHERE id=?""",
                 (source['owner_id'],user['id'],int(user['role']=='user'),saved.get('scope_of_work',''),
                  saved.get('scope_order','[]'),encode_exclusions(excluded_categories(saved.get('excluded_categories'))),
                  saved.get('submission_deadline'),new_id))
    now = utc_now()
    conn.execute("""INSERT INTO project_teams(project_id,team_id,assigned_by,assigned_at)
                    SELECT ?,team_id,?,? FROM project_teams WHERE project_id=?""",(new_id,user['id'],now,pid))
    conn.execute("""INSERT INTO project_user_access(project_id,user_id,granted_by,granted_at)
                    SELECT ?,user_id,?,? FROM project_user_access WHERE project_id=?""",(new_id,user['id'],now,pid))
    _insert_revision_contents(conn,new_id,snapshot,fresh_ids=True)
    if saved.get('breakdown_enabled'):
        conn.execute('INSERT INTO project_breakdown_preferences(project_id,enabled,updated_at) VALUES(?,1,?)',(new_id,now))
    from .takeoffs import context
    context(conn,user,'project',new_id,create=True)
    conn.execute('UPDATE tender_revisions SET working_project_id=? WHERE id=?',(new_id,rid))
    record_activity(conn,new_id,user,'Created estimate from revision',source['name']+' — '+row['label'])
    return new_id


def compare_snapshots(before,after):
    fields=('area_allocations','exclude_material_markup','exclude_hours_markup','exclude_final_markup','reference_name','name_snapshot','size_snapshot','sort_order','category_snapshot','quantity','uom','work_type_snapshot','notes','quoted_total','alternative_supply_costs','supply_quantity_override','supply_unit_cost_override')
    component_fields=('description','size','is_supply_copy','fixed_quantity','source_quantity','quantity_per_unit','uom','unit_material','material_factor','unit_hours','labor_factor','labor_pricing','unit_labor_price')
    old={r['id']:r for r in before['lines']};new={r['id']:r for r in after['lines']}
    changes=[]
    for key in sorted(old.keys()|new.keys()):
        a,b=old.get(key),new.get(key)
        kind='Added' if not a else 'Removed' if not b else 'Changed'
        def field_value(row, field):
            if not row:
                return None
            if field == 'alternative_supply_costs':
                return row.get(field, {})
            return row.get(field, 0 if field.startswith('exclude_') else None)
        delta={f:{'before':field_value(a,f),'after':field_value(b,f)} for f in fields if not a or not b or field_value(a,f)!=field_value(b,f)}
        def parts(line):return [{f:c.get(f) for f in component_fields} for c in line.get('components',[])] if line else []
        if a and b and parts(a)!=parts(b):delta['components']={'before':parts(a),'after':parts(b)}
        if delta:changes.append({'line_id':key,'name':(b or a)['name_snapshot'],'kind':kind,'fields':delta})
    settings={f:{'before':before['project'].get(f),'after':after['project'].get(f)} for f in
        ('name','client','currency','material_markup','labor_rate','labor_hours_markup','overhead_markup','notes','scope_of_work','submission_deadline')
        if before['project'].get(f)!=after['project'].get(f)}
    old_dc, new_dc = (snapshot['project'].get('dc_factor', 0) for snapshot in (before,after))
    if old_dc != new_dc:
        settings['dc_factor'] = {'before': old_dc, 'after': new_dc}
    from .estimate_sections import excluded_categories
    if before.get('area_names',[])!=after.get('area_names',[]):
        settings['area_names']={'before':before.get('area_names',[]),'after':after.get('area_names',[])}
    old_sections=excluded_categories(before['project'].get('excluded_categories'))
    new_sections=excluded_categories(after['project'].get('excluded_categories'))
    if old_sections != new_sections:
        settings['excluded_categories']={'before':sorted(old_sections),'after':sorted(new_sections)}
    return {'changes':changes,'settings':settings,'before_totals':before['totals'],'after_totals':after['totals'],
      'before_currency':before['project']['currency'],'after_currency':after['project']['currency']}


def heartbeat(conn,pid,user,payload):
    from .workspace import permissions
    project=require_project(conn,pid,user,'view')
    tab=payload.get('tab_id','')
    if not isinstance(tab,str) or not 1<=len(tab)<=100:raise ValueError('Invalid browser tab identifier')
    conn.execute('DELETE FROM project_presence WHERE last_seen<?',(time.time()-90,))
    if payload.get('leave'):
        conn.execute('DELETE FROM project_presence WHERE project_id=? AND user_id=? AND tab_id=?',(pid,user['id'],tab))
    else:
        conn.execute('INSERT OR REPLACE INTO project_presence VALUES(?,?,?,?)',(pid,user['id'],tab,time.time()))
    people=[]
    for row in conn.execute('''SELECT DISTINCT u.id,u.name,u.role,t.name AS team FROM project_presence p
      JOIN users u ON u.id=p.user_id LEFT JOIN teams t ON t.id=u.team_id WHERE p.project_id=? AND u.is_active=1''',(pid,)):
        actor=dict(row)
        try:require_project(conn,pid,actor,'view')
        except AccessError:continue
        people.append(actor)
    editor=conn.execute('SELECT name FROM users WHERE id=?',(project['updated_by'],)).fetchone()
    return {'people':people,'revision':project['revision'],'updated_by':editor[0] if editor else None,'updated_at':project['updated_at'],
            'can_edit': permissions(conn,project,user)['can_edit']}


def reminders(conn,user):
    today=date.today();result=[]
    read_keys = {r[0] for r in conn.execute('SELECT reminder_key FROM deadline_reads WHERE user_id=?', (user['id'],))}
    for p in visible_projects(conn,user,include_totals=False):
        review = p['status'] == 'in_review'
        deadline = p['review_deadline'] if review else p['submission_deadline']
        # Reviews are shared with all active viewers, including other teams.
        if not deadline or p['status'] in ('submitted','closed') or (not review and not p['can_edit']):continue
        days=(date.fromisoformat(deadline)-today).days
        if not review and days>7:continue
        stage='overdue' if days<0 else 'today' if days==0 else 'soon'
        key=(f"review:{p['id']}:{p['review_cycle']}:{deadline}:{stage}" if review
             else f"{p['id']}:{deadline}:{stage}")
        result.append({'key':key,'project_id':p['id'],'name':p['name'],'deadline':deadline,
                       'kind':'review' if review else 'submission','days':days,'stage':stage,'read':key in read_keys})
    return sorted(result,key=lambda r:(r['deadline'],r['project_id']))


def price_metadata(payload):
    result={k:payload.get(k,'') for k in ('supplier','quote_date','source')}
    for k,v in result.items():
        if not isinstance(v,str) or len(v)>1000:raise ValueError('Price source fields must be text of up to 1,000 characters')
        result[k]=v.strip()
    if result['quote_date']:
        if len(result['quote_date'])!=10:raise ValueError('Quote date must be YYYY-MM-DD')
        date.fromisoformat(result['quote_date'])
    return result


def capture_price(conn,item_id,user_id=None,metadata=None,related=None):
    from .catalog import get_catalog_item
    item=get_catalog_item(conn,item_id)
    if not item:raise LookupError('Catalog item not found')
    if related is not None:
        if type(related) is not int or not conn.execute('SELECT 1 FROM catalog_items WHERE id=?',(related,)).fetchone():raise ValueError('Source catalog item not found')
        if related!=item_id and not conn.execute('SELECT 1 FROM catalog_price_history WHERE catalog_item_id=?',(related,)).fetchone():
            capture_price(conn,related,user_id,{'source':'Existing price before a linked version was saved'})
    meta=price_metadata(metadata or {})
    snapshot={k:item.get(k) for k in ('name','base_uom','work_type','unit_material','unit_hours','unit_labor_price','components')}
    conn.execute('''INSERT INTO catalog_price_history(catalog_item_id,related_item_id,supplier,quote_date,source,snapshot_json,created_by,created_at)
      VALUES(?,?,?,?,?,?,?,?)''',(item_id,related,meta['supplier'],meta['quote_date'],meta['source'],json.dumps(snapshot),user_id,utc_now()))


def price_history(conn,item_id):
    from .catalog import get_catalog_item
    item=get_catalog_item(conn,item_id)
    if not item:raise LookupError('Catalog item not found')
    # Linked versions form a family; no matching by name alone across different products.
    ids={item_id}
    while True:
        old=len(ids)
        for r in conn.execute('SELECT catalog_item_id,related_item_id FROM catalog_price_history WHERE related_item_id IS NOT NULL'):
            if r[0] in ids or r[1] in ids:ids.update(r)
        if old==len(ids):break
    marks=','.join('?' for _ in ids)
    history=[]
    for r in conn.execute(f'''SELECT h.*,COALESCE(u.name,h.author_name_snapshot) AS author FROM catalog_price_history h LEFT JOIN users u ON u.id=h.created_by
      WHERE h.catalog_item_id IN ({marks}) ORDER BY h.id DESC''',tuple(ids)):
        row=dict(r);row['snapshot']=json.loads(row.pop('snapshot_json'));history.append(row)
    sources=[dict(r) for r in conn.execute(f'''SELECT DISTINCT s.file_name,s.sheet_name,s.imported_at FROM source_occurrences o
       JOIN sources s ON s.id=o.source_id WHERE o.catalog_item_id IN ({marks})''',tuple(ids))]
    return {'history':history,'sources':sources}
