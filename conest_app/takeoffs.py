"""Takeoff workspaces, workbook revisions and reviewed, repeatable estimate generation."""
import json
import re

from . import takeoff_revisions as revisions
from . import takeoff_rules as mapping
from .accounts import AccessError
from .estimate_options import LIGHTING_CATEGORIES
from .projects import create_project, insert_catalog_line
from .read_cache import catalog_read_cache
from .takeoff_import import number, words
from .utils import clean_text, json_dumps, multiline_text, stable_hash, utc_now
from .workspace import check_revision, permissions, register_project, require_project


def initialize(conn):
    stmts = (
        """CREATE TABLE IF NOT EXISTS takeoff_spaces(
             id INTEGER PRIMARY KEY, project_id INTEGER UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
             owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL, name TEXT NOT NULL)""",
        """CREATE TABLE IF NOT EXISTS takeoff_files(
             id INTEGER PRIMARY KEY, space_id INTEGER NOT NULL REFERENCES takeoff_spaces(id) ON DELETE CASCADE,
             source_name TEXT NOT NULL, filename TEXT NOT NULL, label TEXT NOT NULL,
             checksum TEXT NOT NULL, overlaps INTEGER NOT NULL, UNIQUE(space_id,source_name), UNIQUE(space_id,checksum))""",
        """CREATE TABLE IF NOT EXISTS takeoff_rows(
             id INTEGER PRIMARY KEY, file_id INTEGER NOT NULL REFERENCES takeoff_files(id) ON DELETE CASCADE,
             source_key TEXT NOT NULL, source TEXT NOT NULL, overrides TEXT NOT NULL DEFAULT '{}', active INTEGER NOT NULL DEFAULT 1,
             line_id INTEGER REFERENCES project_lines(id) ON DELETE SET NULL, generated_digest TEXT,
             group_rule INTEGER, triggers TEXT NOT NULL DEFAULT '[]', UNIQUE(file_id,source_key))""",
        """CREATE INDEX IF NOT EXISTS takeoff_group ON takeoff_rows(group_rule,line_id)""",
        """CREATE TABLE IF NOT EXISTS takeoff_rules(id INTEGER PRIMARY KEY, body TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1)""",
        """CREATE TABLE IF NOT EXISTS takeoff_allowances(
             space_id INTEGER NOT NULL REFERENCES takeoff_spaces(id) ON DELETE CASCADE, rule_id INTEGER NOT NULL REFERENCES takeoff_rules(id),
             line_id INTEGER NOT NULL REFERENCES project_lines(id) ON DELETE CASCADE, PRIMARY KEY(space_id,rule_id))""",
    )
    for sql in stmts:
        conn.execute(sql)
    first_generation_snapshot = 'generation' not in {r[1] for r in conn.execute('PRAGMA table_info(takeoff_rows)')}
    for table, columns in (
        ('takeoff_rows', {'selected_rule':'INTEGER', 'generation':"TEXT NOT NULL DEFAULT '{}'", 'sync_issue':"TEXT NOT NULL DEFAULT ''",
                          'description_override':'TEXT'}),
        ('takeoff_rules', {'deleted':'INTEGER NOT NULL DEFAULT 0'}),
    ):
        existing = {r[1] for r in conn.execute(f'PRAGMA table_info({table})')}
        for column, definition in columns.items():
            if column not in existing:
                conn.execute(f'ALTER TABLE {table} ADD COLUMN {column} {definition}')
    conn.executemany('INSERT OR IGNORE INTO takeoff_rules(id,body) VALUES(?,?)',
                     [(i,json_dumps(r)) for i,r in enumerate(mapping.initial_rules(),1)])
    if first_generation_snapshot and conn.execute('SELECT 1 FROM takeoff_rows WHERE line_id IS NOT NULL LIMIT 1').fetchone():
        rulebook = rules(conn)
        index = mapping.catalog_index(conn)
        targets = {r['id']:mapping.resolve_target(r,index) for r in rulebook}
        revisions.capture_existing(conn,rulebook,targets)


def draft_list(conn, user):
    return [dict(r) for r in conn.execute('SELECT id,name FROM takeoff_spaces WHERE project_id IS NULL AND owner_id=? ORDER BY id DESC',(user['id'],))]


def directory(conn, user):
    """Only a saved space is a takeoff. Opening an estimate never creates one."""
    spaces = conn.execute("""
        SELECT s.id AS space, s.project_id, COALESCE(p.name,s.name) AS name, p.owner_id
        FROM takeoff_spaces s LEFT JOIN projects p ON p.id=s.project_id
        JOIN users actor ON actor.id=? AND actor.is_active=1
        WHERE s.project_id IS NOT NULL OR s.owner_id=actor.id
    """, (user['id'],))
    cards = {}
    versions = {}
    for s in spaces:
        key = s['project_id'] or f"draft-{s['space']}"
        editable = True
        if s['project_id']:
            access = permissions(conn, dict(id=s['project_id'], owner_id=s['owner_id']), user)
            if not access['can_view']:
                continue
            editable = access['can_edit']
        cards[s['space']] = dict(key=key, space=s['space'], name=s['name'], can_edit=editable, files=[])
        versions[s['space']] = []
    files = conn.execute("""
        SELECT s.id AS space, f.id AS file_id, f.label, f.filename, f.source_name, f.checksum,
               COUNT(r.id) AS item_count, COUNT(r.line_id) AS in_estimate
        FROM takeoff_spaces s JOIN takeoff_files f ON f.space_id=s.id
        LEFT JOIN takeoff_rows r ON r.file_id=f.id AND (r.active=1 OR r.line_id IS NOT NULL)
        WHERE s.project_id IS NOT NULL OR s.owner_id=?
        GROUP BY f.id ORDER BY f.id
    """, (user['id'],))
    for f in files:
        if f['space'] in cards:
            cards[f['space']]['files'].append({k:f[k] for k in ('label','filename','item_count','in_estimate')})
            versions[f['space']].append((f['source_name'],f['checksum'],f['file_id']))
    for space, card in cards.items():
        card['file_version'] = stable_hash(sorted(versions[space]))
    return list(cards.values())


def _next_id(conn, kind, advance=0):
    table = {'space':'takeoff_spaces', 'file':'takeoff_files'}[kind]
    key = f'takeoff_last_{kind}_id'
    current = conn.execute(f"""SELECT MAX(COALESCE((SELECT MAX(id) FROM {table}),0),
                        COALESCE((SELECT CAST(value AS INTEGER) FROM settings WHERE key=?),0))""",(key,)).fetchone()[0]
    number = current + advance
    conn.execute("""INSERT INTO settings(key,value,updated_at) VALUES(?,?,?)
        ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at""",(key,str(number),utc_now()))
    return number


def new_draft(conn,user,name):
    name = clean_text(name)
    if not 1<=len(name)<=180:
        raise ValueError('Enter a takeoff name of up to 180 characters.')
    return conn.execute('INSERT INTO takeoff_spaces(id,owner_id,name) VALUES(?,?,?)',
                        (_next_id(conn,'space',1),user['id'],name)).lastrowid


def context(conn, user, kind, key, *, edit=False, create=False, allow_missing=False):
    if kind=='draft':
        row = conn.execute('SELECT * FROM takeoff_spaces WHERE id=? AND owner_id=? AND project_id IS NULL',(key,user['id'])).fetchone()
        if not row:
            raise LookupError('Standalone takeoff not found. It may already be linked to an estimate.')
        return dict(space=row['id'], project_id=None, name=row['name'], can_edit=True)
    project = require_project(conn,key,user,'edit' if edit or create else 'view')
    row = conn.execute('SELECT id FROM takeoff_spaces WHERE project_id=?',(key,)).fetchone()
    space = row[0] if row else None
    if space is None and create:
        space = _next_id(conn,'space',1)
        conn.execute('INSERT INTO takeoff_spaces(id,project_id,owner_id,name) VALUES(?,?,?,?)',(space,key,user['id'],project['name']))
    if space is None and not allow_missing:
        raise LookupError('This estimate has no saved takeoff. Choose New takeoff to create one.')
    return dict(space=space,project_id=key,name=project['name'],can_edit=permissions(conn,project,user)['can_edit'])


def check_space(ctx, expected):
    if str(expected) != str(ctx['space']):
        raise AccessError(409,'This takeoff has changed. Reopen it before continuing.')


def delete_takeoff(conn,ctx,payload):
    if not ctx['can_edit']:
        raise AccessError(403,'You need edit access to delete this takeoff.')
    check_space(ctx,payload.get('space'))
    if payload.get('file_version') != file_version(conn,ctx['space']):
        raise AccessError(409,'The workbook list has changed. Refresh the takeoff before deleting it.')
    _next_id(conn,'space')
    _next_id(conn,'file')
    # Children reference estimate lines, never the reverse. Only takeoff-owned
    # workbooks, rows and allowance links cascade from this delete.
    conn.execute('DELETE FROM takeoff_spaces WHERE id=?',(ctx['space'],))


def attach(conn, user, draft, payload):
    ctx = context(conn,user,'draft',draft,edit=True)
    pid = payload.get('project_id')
    if pid is None:
        name = clean_text(payload.get('new_name'))
        if not 1<=len(name)<=180:
            raise ValueError('Enter a name for the new estimate.')
        pid = create_project(conn,{'name':name})['project']['id']
        conn.execute('UPDATE takeoff_spaces SET project_id=? WHERE id=?',(pid,ctx['space']))
        register_project(conn,pid,user)
        return pid
    if type(pid) is not int or pid<1:
        raise ValueError('Choose an estimate.')
    dst = context(conn,user,'project',pid,edit=True,allow_missing=True)
    if dst['space'] is None:
        conn.execute('UPDATE takeoff_spaces SET project_id=? WHERE id=?',(pid,ctx['space']))
    else:
        for f in conn.execute('SELECT * FROM takeoff_files WHERE space_id=?',(draft,)).fetchall():
            existing = conn.execute('SELECT * FROM takeoff_files WHERE space_id=? AND (source_name=? OR checksum=?)',
                                    (dst['space'],f['source_name'],f['checksum'])).fetchone()
            if existing:
                raise ValueError(f"The estimate already contains {existing['filename']}. Choose another estimate or import the revision in the linked takeoff.")
            conn.execute('UPDATE takeoff_files SET space_id=? WHERE id=?',(dst['space'],f['id']))
        _next_id(conn,'space')
        conn.execute('DELETE FROM takeoff_spaces WHERE id=?',(draft,))
    return pid


def file_version(conn, space):
    return stable_hash([tuple(row) for row in conn.execute(
        'SELECT source_name,checksum,id FROM takeoff_files WHERE space_id=? ORDER BY source_name',(space,))])


def _workbook(conn,ctx,fid):
    record = conn.execute('SELECT * FROM takeoff_files WHERE space_id=? AND id=?',(ctx['space'],fid)).fetchone()
    if not record:
        raise LookupError('This workbook is no longer in this takeoff.')
    return record


def _check_files(conn,ctx,expected):
    if expected != file_version(conn,ctx['space']):
        raise AccessError(409,'The workbook list changed. Refresh the takeoff and try again.')


def delete_workbook(conn,ctx,fid,payload):
    check_space(ctx,payload.get('space'))
    _check_files(conn,ctx,payload.get('file_version'))
    _workbook(conn,ctx,fid)
    _next_id(conn,'file')
    conn.execute('DELETE FROM takeoff_files WHERE id=?',(fid,))


def import_files(conn,ctx,books,expected_version=None,replace_id=None):
    if expected_version is not None or replace_id is not None:
        _check_files(conn,ctx,expected_version)
    chosen = _workbook(conn,ctx,replace_id) if replace_id is not None else None
    if chosen and len(books)!=1:
        raise ValueError('Select one workbook to replace this file.')
    imported, unchanged, review = 0,0,0
    updated = set()
    rulebook, targets = None, None
    for book in books:
        key = words(book['label'])
        duplicate = conn.execute('SELECT * FROM takeoff_files WHERE space_id=? AND checksum=?',
                                 (ctx['space'],book['checksum'])).fetchone()
        named = conn.execute('SELECT * FROM takeoff_files WHERE space_id=? AND source_name=?',(ctx['space'],key)).fetchone()
        if chosen and any(f and f['id']!=replace_id for f in (duplicate,named)):
            raise ValueError('Another workbook in this takeoff already has this name or content.')
        if duplicate and (not chosen or chosen['filename']==book['filename']):
            retry = chosen and conn.execute(
                "SELECT 1 FROM takeoff_rows WHERE file_id=? AND active=1 AND line_id IS NOT NULL AND sync_issue!='' LIMIT 1",
                (replace_id,)).fetchone()
            if not retry:
                unchanged += 1
                continue
        existing = chosen or named
        meta = (key,book['filename'],book['label'],book['checksum'],book['overlaps'])
        if existing:
            fid = existing['id']
            conn.execute('UPDATE takeoff_files SET source_name=?,filename=?,label=?,checksum=?,overlaps=? WHERE id=?',(*meta,fid))
            if rulebook is None:
                rulebook = rules(conn)
                index = mapping.catalog_index(conn)
                targets = {r['id']:mapping.resolve_target(r,index) for r in rulebook}
            touched, issues = revisions.replace_rows(conn,fid,book['rows'],rulebook,targets)
            updated.update(touched)
            review += issues
        else:
            fid = _next_id(conn,'file',1)
            conn.execute('INSERT INTO takeoff_files(id,space_id,source_name,filename,label,checksum,overlaps) VALUES(?,?,?,?,?,?,?)',
                         (fid,ctx['space'],*meta))
            conn.executemany('INSERT INTO takeoff_rows(file_id,source_key,source) VALUES(?,?,?)',
                             [(fid,r['key'],json_dumps(r)) for r in book['rows']])
        imported += 1
    return dict(imported=imported,unchanged=unchanged,updated_lines=len(updated),review=review)


def rules(conn):
    return [dict(id=x['id'],revision=x['revision'],**json.loads(x['body'])) for x in conn.execute('SELECT * FROM takeoff_rules WHERE deleted=0 ORDER BY id')]


def mapped_catalog_ids(conn):
    """Keep mapping status independent of cached catalog search pages."""
    versions = tuple((row['id'], row['revision']) for row in conn.execute(
        'SELECT id,revision FROM takeoff_rules WHERE deleted=0 ORDER BY id'))
    return _mapped_ids_for_versions(conn, versions)


@catalog_read_cache
def _mapped_ids_for_versions(conn, versions):
    # Rule changes and catalog changes both affect exact-name resolution.
    if not versions:
        return set()
    index = mapping.catalog_index(conn)
    resolved = (mapping.resolve_target(rule, index)[0] for rule in rules(conn))
    return {item['id'] for item in resolved if item}


def mark_catalog_items(conn, items):
    if not items:
        return
    mapped = mapped_catalog_ids(conn)
    for item in items:
        item['has_takeoff_mapping'] = item['id'] in mapped
        for variant in item.get('variants', []):
            variant['has_takeoff_mapping'] = variant['id'] in mapped


def _display_rules(conn, rulebook, targets):
    """Attach catalog details only to the mapping list, outside generation tokens."""
    ids = {item['id'] for item, _ in targets.values() if item}
    descriptions = {row['id']: row['description'] for row in conn.execute(
        'SELECT id,description FROM catalog_items WHERE id IN (SELECT value FROM json_each(?))',
        (json_dumps(sorted(ids)),))}
    result = []
    for rule in rulebook:
        item, issue = targets[rule['id']]
        resolved = None
        if item:
            resolved = dict(id=item['id'], name=item['name'], description=descriptions[item['id']] or '')
        result.append(dict(rule, resolved_item=resolved, resolve_issue=issue))
    return result


def save_rule(conn, payload):
    rule = mapping.validate(payload)
    rid = payload.get('id')
    if rid is None:
        return conn.execute('INSERT INTO takeoff_rules(body) VALUES(?)',(json_dumps(rule),)).lastrowid
    current = conn.execute('SELECT * FROM takeoff_rules WHERE id=? AND deleted=0',(rid,)).fetchone()
    if not current:
        raise LookupError('Mapping not found.')
    if 'expected_revision' not in payload:
        raise ValueError('Reopen the mapping before saving.')
    check_revision(current,payload)
    conn.execute('UPDATE takeoff_rules SET body=?,revision=revision+1 WHERE id=?',(json_dumps(rule),rid))
    return rid


def delete_rule(conn,rid,payload):
    current = conn.execute('SELECT revision FROM takeoff_rules WHERE id=? AND deleted=0',(rid,)).fetchone()
    if not current:
        raise LookupError('Mapping not found.')
    if 'expected_revision' not in payload:
        raise ValueError('Reopen the mapping before deleting it.')
    check_revision(current,payload)
    conn.execute('UPDATE takeoff_rules SET deleted=1,revision=revision+1 WHERE id=?',(rid,))
    conn.execute('UPDATE takeoff_rows SET selected_rule=NULL WHERE selected_rule=? AND line_id IS NULL',(rid,))


def choose_row_mapping(conn,ctx,payload):
    if type(payload.get('id')) is not int:
        raise ValueError('Choose a takeoff item.')
    record = next(iter(_read_rows(conn,ctx,payload['id'])),None)
    if not record or not record['active'] or record['line_id']:
        raise ValueError('Choose a pending item from this takeoff.')
    rulebook = rules(conn)
    index = mapping.catalog_index(conn)
    targets = {r['id']:mapping.resolve_target(r,index) for r in rulebook}
    row = _preview(record,rulebook,targets)
    if payload.get('expected') != row['token']:
        raise AccessError(409,'The item or its mappings changed. Refresh before choosing a mapping.')
    if 'rule_id' not in payload:
        raise ValueError('Choose a mapping or automatic matching.')
    rid = payload['rule_id']
    if rid is not None and (type(rid) is not int or rid not in row['candidates']):
        raise ValueError('Choose one of the matching rules for this item.')
    conn.execute('UPDATE takeoff_rows SET selected_rule=? WHERE id=?',(rid,record['id']))


def _read_rows(conn,ctx,row_id=None):
    sql = """SELECT r.*,f.filename,f.label,COALESCE(c.name,p.name_snapshot) AS generated_name,p.catalog_item_id AS generated_catalog,
        p.uom AS generated_unit,p.quantity AS estimate_quantity,p.highlight_level AS generated_highlight,p.revision AS line_revision
        FROM takeoff_rows r JOIN takeoff_files f ON f.id=r.file_id
        LEFT JOIN project_lines p ON p.id=r.line_id LEFT JOIN catalog_items c ON c.id=p.catalog_item_id
        WHERE f.space_id=? AND (r.active=1 OR r.line_id IS NOT NULL) """
    params = [ctx['space']]
    if row_id is not None:
        sql += ' AND r.id=?'
        params.append(row_id)
    return conn.execute(sql+' ORDER BY f.id,r.id',params)


def _workbook_detail(row):
    parts = (row['route'],row['description'],row['section'])
    return ' · '.join(part for part in parts if part)


def _description_version(record):
    return stable_hash([record['file_id'],record['id'],record['source'],record['active'],record['description_override']])


def _measurement_version(record):
    return stable_hash([record['file_id'],record['id'],record['source'],record['overrides'],
                        record['active'],record['line_id'],record['line_revision']])


def edit_description(conn,ctx,payload):
    if not ctx['can_edit']:
        raise AccessError(403,'You need edit access to change a takeoff description.')
    check_space(ctx,payload.get('space'))
    if type(payload.get('id')) is not int or 'description' not in payload:
        raise ValueError('Choose a takeoff item and enter its description.')
    record = _read_rows(conn,ctx,payload['id']).fetchone()
    if not record:
        raise LookupError('This item is no longer in the takeoff.')
    if payload.get('expected')!=_description_version(record):
        raise AccessError(409,'This takeoff item changed. Refresh and reopen its description.')
    value = payload['description']
    if value is not None:
        if not isinstance(value,str) or len(value)>8000:
            raise ValueError('Enter a description of up to 8,000 characters.')
        value = multiline_text(value).strip()
        if value==_workbook_detail(json.loads(record['source'])):
            value = None
    conn.execute('UPDATE takeoff_rows SET description_override=? WHERE id=?',(value,record['id']))


def _preview(dbrow, rulebook, targets):
    overrides = json.loads(dbrow['overrides'])
    source = json.loads(dbrow['source'])
    row = revisions.effective(source,overrides)
    digest = revisions.digest(row)
    candidates = mapping.ranked_matches(row,rulebook)
    rule, reason = mapping.choose_match(candidates,dbrow['selected_rule'])
    rid = rule['id'] if rule else None
    item, plan = None, {}
    if rule:
        item, problem = targets[rid]
        reason = rule['hold'] or problem
        if not reason:
            plan, reason = mapping.quantities(row,rule,item)
    if not dbrow['active']:
        status,reason='changed','Removed from the revised workbook. '+(dbrow['sync_issue'] or 'Check the generated estimate line.')
    elif dbrow['line_id']:
        changed = dbrow['generated_digest']!=digest or bool(dbrow['sync_issue'])
        status,reason=('changed',dbrow['sync_issue'] or 'Review this change against the estimate item.') if changed else ('generated','')
    elif row['issue'] or row['quantity'] is None or row['quantity']==0:
        status,reason='quantity',row['issue'] or ('Zero quantity' if row['quantity']==0 else 'Quantity or length needs confirmation')
    elif reason:
        status='review'
    else:
        status='ready'
    versions = [(r['id'],r['revision']) for _,r in candidates]
    token = stable_hash([dbrow['file_id'],dbrow['id'],digest,dbrow['selected_rule'],versions,rid,item,plan,reason])
    choices = []
    if dbrow['line_id']:
        item = dict(id=dbrow['generated_catalog'],name=dbrow['generated_name'],base_uom=dbrow['generated_unit'])
        saved_rule = json.loads(dbrow['generation']).get('rule',{})
        if saved_rule:
            rid = saved_rule.get('id')
            rule = dict(saved_rule,target=item['name'],catalog=item['id'])
        if status=='generated' and dbrow['generated_highlight']==2 and rule and rule['mode'] in ('linear','suspended','track'):
            reason='Check the profile length and fixings in the estimate components.'
    elif len(candidates)>1 or dbrow['selected_rule']:
        for _, candidate in candidates:
            target, issue = targets[candidate['id']]
            issue = candidate['hold'] or issue
            estimate, issue = ({},issue) if issue else mapping.quantities(row,candidate,target)
            choices.append(dict(id=candidate['id'],item=target,quantity=estimate.get('quantity'),issue=issue))
    return dict(**row,id=dbrow['id'],file_id=dbrow['file_id'],line_id=dbrow['line_id'],overrides=overrides,
                workbook_detail=_workbook_detail(row),description_override=dbrow['description_override'],
                description_version=_description_version(dbrow),
                choices=choices,candidates=[r['id'] for _,r in candidates],selected_rule=dbrow['selected_rule'],rule_id=rid,mode=rule['mode'] if rule else '',item=item,
                target=(rule['target'] or f"CAT-{rule['catalog']:06d}") if rule else '',
                status=status,reason=reason,plan=plan,token=token,digest=digest,filename=dbrow['filename'],
                measurement_version=_measurement_version(dbrow),
                workbook_measurement={k:source[k] for k in ('quantity','unit','length','runs')},
                triggers=json.loads(dbrow['triggers']),mapping_note=rule.get('note','') if rule else '')


def preview(conn,ctx):
    rulebook = rules(conn)
    files = [dict(f,rows=[]) for f in conn.execute('SELECT id,label,filename,overlaps FROM takeoff_files WHERE space_id=? ORDER BY id',(ctx['space'],))]
    index = mapping.catalog_index(conn)
    targets = {r['id']:mapping.resolve_target(r,index) for r in rulebook}
    by_id = {f['id']:f for f in files}
    triggered = set()
    for dbrow in _read_rows(conn,ctx):
        row = _preview(dbrow,rulebook,targets)
        by_id[row['file_id']]['rows'].append(row)
        if row['line_id']:
            triggered.update(row['triggers'])
    filled = {r[0] for r in conn.execute('SELECT rule_id FROM takeoff_allowances WHERE space_id=?',(ctx['space'],))}
    allowances = []
    for r in rulebook:
        if r['mode']=='allowance' and r['enabled']:
            item, reason = targets[r['id']]
            allowances.append(dict(id=r['id'],target=r['target'] or (item or {}).get('name',''),trigger=r['trigger'],
                                   triggered=r['trigger'] in triggered,added=r['id'] in filled,item=item,reason=r['hold'] or reason,note=r['note']))
    return dict(**ctx,files=files,rules=_display_rules(conn,rulebook,targets),
                allowances=allowances,file_version=file_version(conn,ctx['space']))


def preview_rule(conn,ctx,payload):
    """Use the same match, catalog and quantity checks as estimate generation."""
    candidate = mapping.validate(payload)
    rulebook = rules(conn)
    rid = payload.get('id')
    if rid is not None and not any(r['id']==rid for r in rulebook):
        raise LookupError('Mapping not found.')
    candidate.update(id=rid if rid is not None else -1, revision=0)
    if rid is None:
        rulebook.append(candidate)
    else:
        rulebook = [candidate if r['id']==rid else r for r in rulebook]
    item, problem = mapping.resolve_target(candidate,mapping.catalog_index(conn))
    result = dict(matches=0,ready=0,other=0,examples=[],target_issue=candidate['hold'] or problem)
    if not candidate['enabled'] or candidate['mode']=='allowance':
        return result
    # Only the candidate's resolved assembly is needed after it wins the match.
    for record in _read_rows(conn,ctx):
        if record['line_id'] or not record['active']:
            continue
        source = json.loads(record['source'])
        if not mapping.matches(source,[candidate])[0]:
            continue
        winner, _ = mapping.matches(source,rulebook,record['selected_rule'])
        if not winner or winner['id']!=candidate['id']:
            result['other'] += 1
            continue
        row = _preview(record,[candidate],{candidate['id']:(item,problem)})
        result['matches'] += 1
        result['ready'] += int(row['status']=='ready')
        if len(result['examples'])<3:
            result['examples'].append(dict(name=row['ref'] or row['description'],status=row['status'],
                quantity=row['plan'].get('quantity'),unit=(item or {}).get('base_uom') or 'EA',reason=row['reason']))
    return result


def correct_measurement(conn,ctx,payload):
    if not ctx['can_edit']:
        raise AccessError(403,'You need edit access to change a takeoff measurement.')
    if type(payload.get('id')) is not int:
        raise ValueError('Choose a takeoff item.')
    row = _read_rows(conn,ctx,payload['id']).fetchone()
    if not row:
        raise LookupError('This item is no longer in the takeoff.')
    if payload.get('expected') != _measurement_version(row):
        raise AccessError(409,'This measurement changed. Refresh the takeoff and review it again.')
    data={}
    for key in ('quantity','length','runs'):
        if payload.get(key) not in ('',None):
            val = number(payload[key])
            if val is None or key!='quantity' and val<=0 or key=='runs' and not val.is_integer():
                raise ValueError('Enter non-negative quantities, positive lengths and whole run counts.')
            data[key]=val
    if payload.get('unit'):
        unit=clean_text(payload['unit'])
        if not isinstance(payload['unit'],str) or len(unit)>30:
            raise ValueError('Enter a unit of up to 30 characters.')
        data['unit']=unit
    before = json.loads(row['overrides'])
    if data==before:
        return dict(updated_line=False,review=row['sync_issue'])
    changed,issue = False,''
    if row['line_id']:
        source = json.loads(row['source'])
        previous = revisions.effective(source,before)
        rulebook,targets = [],{}
        if not json.loads(row['generation']):
            rulebook = rules(conn)
            index = mapping.catalog_index(conn)
            targets = {r['id']:mapping.resolve_target(r,index) for r in rulebook}
        saved,applied,issue,changed = revisions.reconcile_generated(
            conn,row,previous,revisions.effective(source,data),rulebook,targets)
        conn.execute('UPDATE takeoff_rows SET generation=?,generated_digest=?,sync_issue=? WHERE id=?',
                     (json_dumps(saved),applied,issue,row['id']))
    conn.execute('UPDATE takeoff_rows SET overrides=? WHERE id=?',(json_dumps(data),row['id']))
    return dict(updated_line=changed,review=issue)


def _triggers(row):
    if row['scope']=='emergency':
        return ['emergency']
    if row['scope']=='lighting':
        data = ' '.join((row['description'],row['ref'],row['item']['name']))
        qualified=re.sub(r'\b(?:non|not|without)[ -]+DALI\b|\bDALI[ -]+free\b','',data,flags=re.I)
        return ['general','dali'] if re.search(r'\bDALI\b',qualified,re.I) else ['general']
    return []


def _add_row(conn,ctx,row,catalog_items,rule):
    pid, item = ctx['project_id'],row['item']
    qty = row['plan']['quantity']
    group = row['rule_id'] if row['mode']=='group' else None
    previous = None
    assembly_title = None
    if group:
        previous = conn.execute("""SELECT DISTINCT p.id,p.area_allocations,p.notes FROM project_lines p
                JOIN takeoff_rows r ON r.line_id=p.id WHERE r.group_rule=? AND p.project_id=? AND p.catalog_item_id=? ORDER BY p.id LIMIT 1""",
                                (group,pid,item['id'])).fetchone()
    if previous:
        if json.loads(previous['area_allocations'] or '[]'):
            raise ValueError('This grouped line has area allocations. Reconcile its areas before adding new source quantities.')
        lid=previous['id']
        conn.execute('UPDATE project_lines SET quantity=quantity+?,revision=revision+1,updated_at=? WHERE id=?',(qty,utc_now(),lid))
    else:
        lid=insert_catalog_line(conn,pid,item['id'],qty,item_cache=catalog_items)
        highlight = int(bool(row['mapping_note'] or row['plan']['warning']))
        if row['mode'] in ('linear','suspended','track'):
            errors=revisions.apply_linear(conn,lid,row)
            if errors:
                highlight=2
        if item['category'] in LIGHTING_CATEGORIES and not group:
            from .projects import apply_reference_length
            if not row['plan']['per_metre']:
                apply_reference_length(conn,lid,item['name'],row['ref'])
            assembly_title = revisions.run_title(item['name'],row,row['plan'])
            if assembly_title:
                conn.execute('UPDATE project_lines SET name_snapshot=? WHERE id=?',(assembly_title,lid))
            conn.execute('UPDATE project_lines SET reference_name=? WHERE id=?',(row['ref'][:120],lid))
        conn.execute('UPDATE project_lines SET highlight_level=? WHERE id=?',(highlight,lid))
    reference = revisions.line_reference(row)
    if reference:
        notes = previous['notes'] if previous else ''
        remarks = revisions.reference_remarks(notes,reference)
        if remarks is not None and remarks != notes:
            conn.execute('UPDATE project_lines SET notes=? WHERE id=?',(remarks,lid))
    saved = revisions.snapshot(rule,item,row['plan'],row)
    if assembly_title:
        saved['assembly_title'] = assembly_title
    conn.execute('UPDATE takeoff_rows SET line_id=?,generated_digest=?,group_rule=?,triggers=?,generation=?,sync_issue=\'\' WHERE id=?',
                 (lid,row['digest'],group,json_dumps(_triggers(row)),json_dumps(saved),row['id']))
    return lid, previous is None


def generate(conn,ctx,payload):
    selected = payload.get('selected')
    if not isinstance(selected,list) or len(selected)>20000 or not ctx['project_id']:
        raise ValueError('Select takeoff rows in a linked estimate.')
    view = preview(conn,ctx)
    catalog_items = {}
    rulebook = {r['id']:r for r in view['rules']}
    rows = {r['id']:r for f in view['files'] for r in f['rows']}
    changed, inserted, generated, allowances = set(),0,0,0
    triggered={a['trigger'] for a in view['allowances'] if a['triggered']}
    for entry in selected:
        if not isinstance(entry,dict) or type(entry.get('id')) is not int or entry['id'] not in rows:
            raise ValueError('A selected row does not belong to this takeoff.')
        row=rows[entry['id']]
        if row['id'] in changed or row['status']=='generated':
            continue
        if row['status']!='ready' or entry.get('token')!=row['token']:
            raise AccessError(409,'A selected quantity or mapping changed. Refresh the takeoff and review the selection.')
        _, new_line = _add_row(conn,ctx,row,catalog_items,rulebook[row['rule_id']])
        generated+=1
        inserted+=int(new_line)
        changed.add(row['id'])
        triggered.update(_triggers(row))
    warnings=[]
    for allowance in view['allowances']:
        if allowance['trigger'] not in triggered or allowance['added']:
            continue
        if allowance['reason']:
            warnings.append(f"{allowance['target']} — {allowance['reason']}")
            continue
        item=allowance['item']
        existing=conn.execute('SELECT id FROM project_lines WHERE project_id=? AND catalog_item_id=? ORDER BY id LIMIT 1',
                              (ctx['project_id'],item['id'])).fetchone()
        if existing:
            lid=existing['id']
        else:
            lid=insert_catalog_line(conn,ctx['project_id'],item['id'],0,item_cache=catalog_items)
            conn.execute('UPDATE project_line_components SET fixed_quantity=0 WHERE project_line_id=?',(lid,))
            conn.execute('UPDATE project_lines SET highlight_level=1 WHERE id=?',(lid,))
            allowances+=1
        conn.execute('INSERT INTO takeoff_allowances(space_id,rule_id,line_id) VALUES(?,?,?)',(ctx['space'],allowance['id'],lid))
    if generated or allowances:
        conn.execute('UPDATE projects SET updated_at=? WHERE id=?',(utc_now(),ctx['project_id']))
    return dict(generated=generated,lines_added=inserted,allowances_added=allowances,warnings=warnings)
