"""Reconcile a replacement workbook with its pending rows and generated estimate quantities."""
import json
import math
import re
from collections import Counter, defaultdict

from . import takeoff_rules as mapping
from .takeoff_import import number, unit_kind, words
from .utils import json_dumps, stable_hash, utc_now


def effective(source, overrides):
    row = {**source, **overrides}
    if 'quantity' in overrides:
        row['issue'] = ''
    return row


def digest(row):
    return stable_hash([row[k] for k in ('ref','description','scope','section','quantity','unit','route','length','runs','issue','supplier','breaker','locations','note')])


def line_reference(row):
    return row['route'] or (row['ref'] if row['scope']=='distribution' else '')


def reference_remarks(notes, reference):
    """Keep complete manual notes; the remarks field accepts 2,000 characters."""
    if len(reference)>2000:
        reference = reference[:999]+'…'+reference[-1000:]
    if not reference or reference in notes.splitlines():
        return notes
    separator = '\n' if notes and not notes.endswith('\n') else ''
    combined = notes+separator+reference
    return combined if len(combined)<=2000 else None


def migrate_reference_titles(conn):
    """Move the old generator's exact title suffix to Remarks on linked estimate lines."""
    records = conn.execute("""SELECT r.source,r.generation,p.id,p.name_snapshot,p.notes,p.catalog_item_id,c.name AS catalog_name
        FROM takeoff_rows r JOIN project_lines p ON p.id=r.line_id
        LEFT JOIN catalog_items c ON c.id=p.catalog_item_id
        WHERE instr(p.name_snapshot,' · ')>0""")
    for row in records:
        source = json.loads(row['source'])
        if not source['route'] and source['scope']!='distribution':
            continue
        saved = json.loads(row['generation']).get('item',{})
        if saved and saved['id']!=row['catalog_item_id']:
            continue
        reference = line_reference(source)
        for name in (saved.get('name'),row['catalog_name']):
            if not name or (name+' · '+reference)[:500]!=row['name_snapshot'] or name==row['name_snapshot']:
                continue
            remarks = reference_remarks(row['notes'],reference)
            if remarks is not None:
                conn.execute("""UPDATE project_lines SET name_snapshot=?,notes=?,revision=revision+1,updated_at=?
                                WHERE id=? AND name_snapshot=?""",(name,remarks,utc_now(),row['id'],row['name_snapshot']))
            break


def snapshot(rule, item, plan, source):
    policy = {k:rule[k] for k in ('id','note','mode','check','allow_unit') if k in rule}
    return dict(rule=policy,item={k:item[k] for k in ('id','name','base_uom')},plan=plan,
                source_unit=unit_kind(source['unit']),locations=location_quantities(source,plan))


def _identity(row):
    # A cable number can be reused on another route. A filename or sheet row can move.
    return tuple(words(row[k]) for k in ('scope','ref','route','description'))


def _overrides(old, new, saved):
    keep = dict(saved)
    inputs = ('quantity','raw_quantity','unit','locations','issue')
    if any(old[k] != new[k] for k in inputs):
        keep.pop('quantity',None)
    for key in ('length','runs','unit'):
        if old[key] != new[key]:
            keep.pop(key,None)
    return keep


def _legacy_snapshot(record, source, line, rulebook, targets):
    # v4.0 recorded a digest and catalog line, but no quantity contribution.
    if record['generated_digest'] != digest(source):
        return {}
    item = dict(id=line['catalog_item_id'],name=line['name_snapshot'],base_uom=line['uom'])
    if record['group_rule']:
        rule = dict(id=record['group_rule'],mode='group',check='',allow_unit=True)
    else:
        matches = [r for _,r in mapping.ranked_matches(source,rulebook)
                   if (targets[r['id']][0] or {}).get('id') == item['id']]
        policies = {(r['mode'], r['allow_unit'], r['check']) for r in matches}
        if len(policies)==1:
            rule = matches[0]
            item = targets[rule['id']][0]
        elif (not matches and unit_kind(source['unit']) == unit_kind(line['uom'])
              and source['quantity'] == line['quantity'] and not source['length'] and not source['runs']):
            rule = dict(mode='item',check='',allow_unit=False)
        else:
            return {}
    plan, issue = mapping.quantities(source,rule,item)
    return snapshot(rule,item,plan,source) if not issue else {}


def capture_existing(conn, rulebook, targets):
    records = conn.execute("""SELECT r.*,p.catalog_item_id,p.name_snapshot,p.quantity,p.uom FROM takeoff_rows r
                             JOIN project_lines p ON p.id=r.line_id WHERE r.generation='{}'""")
    for record in records:
        source = effective(json.loads(record['source']),json.loads(record['overrides']))
        saved = _legacy_snapshot(record,source,record,rulebook,targets)
        if saved:
            conn.execute('UPDATE takeoff_rows SET generation=? WHERE id=?',(json_dumps(saved),record['id']))


def location_quantities(row, plan):
    """Only use measured area counts that reconcile with the workbook total."""
    values = {name.casefold():number(v) for name,v in row['locations'].items()}
    if not values or any(v is None for v in values.values()) or row['quantity'] is None:
        return {}
    if not math.isclose(sum(values.values()),row['quantity'],abs_tol=1e-6):
        return {}
    factor = plan['quantity']/row['quantity'] if row['quantity'] else 0
    return {name:v*factor for name,v in values.items()}


def _revise_areas(areas, total, before, after):
    if len(areas)==1 and total<=1e9:
        areas[0]['quantity'] = total
        return areas if total else []
    if not before or not after:
        return None
    by_name = {a['area'].casefold():a for a in areas}
    for name in before.keys() | after.keys():
        change = after.get(name,0) - before.get(name,0)
        if not change:
            continue
        if name not in by_name or not 0 <= by_name[name]['quantity']+change <= 1e9:
            return None
        by_name[name]['quantity'] += change
    if not math.isclose(sum(a['quantity'] for a in areas),total,abs_tol=1e-6):
        return None
    return areas if total else []


def apply_linear(conn,lid,row,previous_plan=None):
    plan, mode = row['plan'],row['mode']
    length, per_metre = plan['length'],plan['per_metre']
    problems=[]
    components=conn.execute('SELECT * FROM project_line_components WHERE project_line_id=? ORDER BY line_order,id',(lid,)).fetchall()
    marked = [c for c in components if (c['size'] or '').strip().lower() in ('per metre','per meter')
              and unit_kind(c['uom'])=='m' and not c['is_parent']]
    child = marked[0] if marked else components[1] if len(components)>1 else None
    if child and unit_kind(child['uom'])=='m' and not child['is_parent'] and not re.search(r'\b(?:tps|earth|conduit)\b',words(child['description'])):
        ratio = 1 if per_metre else length or 0
        conn.execute('UPDATE project_line_components SET quantity_per_unit=?,source_quantity=?,fixed_quantity=0 WHERE id=?',(ratio,ratio,child['id']))
    else:
        problems.append('Verify the second component and enter the profile or track length.')
    if not length and not per_metre:
        problems.append('Enter the measured length per run.')
    if mode=='suspended':
        anchors=[c for c in components if 'mushroom' in words(c['description']) and 'anchor' in words(c['description'])]
        if len(anchors)==1:
            qty=2*(1 if per_metre else length or 0)
            conn.execute('UPDATE project_line_components SET quantity_per_unit=?,source_quantity=?,fixed_quantity=0 WHERE id=?',(qty,qty,anchors[0]['id']))
        else:
            problems.append('Verify mushroom-head anchors at 2 per metre.')
    if mode in ('track','suspended'):
        name = re.sub(r'\s*[-–]?\s*\d+(?:\.\d+)?\s*m\s*$','',row['item']['name'],flags=re.I)
        title = f'{name} – {length:g}m' if length else name
        if previous_plan is None:
            conn.execute('UPDATE project_lines SET name_snapshot=? WHERE id=?',(title[:500],lid))
        else:
            old_length = previous_plan['length']
            old_title = f'{name} – {old_length:g}m' if old_length else name
            conn.execute('UPDATE project_lines SET name_snapshot=? WHERE id=? AND name_snapshot=?',(title[:500],lid,old_title[:500]))
    return problems


def _sync_line(conn, line, source, saved):
    rule, item, old = saved['rule'],saved['item'],saved['plan']
    if line['catalog_item_id'] != item['id'] or unit_kind(line['uom']) != unit_kind(item['base_uom']):
        return 'The estimate item or its unit has changed. Review the linked line.', False
    linear = rule['mode'] in ('linear','suspended','track')
    source_unit = unit_kind(source['unit'])
    if not linear and source_unit != saved['source_unit']:
        return 'The workbook unit changed. Verify the quantity basis for the linked item.', False
    if source['quantity'] == 0 and not source['issue']:
        # Zero is an explicit measurement. Keep the existing length per run at zero count.
        if source_unit != saved['source_unit']:
            return 'The workbook unit changed. Review the zero quantity.', False
        plan = dict(old,quantity=0)
    else:
        plan, issue = mapping.quantities(source,rule,item)
        if issue:
            return issue, False
    delta = plan['quantity'] - old['quantity']
    total = line['quantity'] + delta
    if total < -1e-8 or not math.isfinite(total):
        return 'The revised quantity conflicts with a manual estimate adjustment.', False
    total = max(0,total)
    areas = json.loads(line['area_allocations'] or '[]')
    locations = location_quantities(source,plan)
    previous_locations = saved.get('locations',{})
    redistributed = len(areas)>1 and bool(previous_locations and locations) and previous_locations!=locations
    if areas and (delta or redistributed):
        areas = _revise_areas(areas,total,previous_locations,locations)
        if areas is None:
            return 'Workbook locations do not reconcile with the estimate’s area quantities. Review the linked line.', False
    length_changed = linear and (old['length'],old['per_metre']) != (plan['length'],plan['per_metre'])
    if length_changed:
        problems = apply_linear(conn,line['id'],dict(plan=plan,mode=rule['mode'],item=item),previous_plan=old)
        if problems:
            conn.execute('UPDATE project_lines SET highlight_level=2 WHERE id=?',(line['id'],))
    changed = bool(delta or length_changed or redistributed)
    if changed:
        conn.execute("""UPDATE project_lines SET quantity=?,area_allocations=?,revision=revision+1,updated_at=?,
                     supply_quantity_override=CASE WHEN ? THEN NULL ELSE supply_quantity_override END WHERE id=?""",
                     (total,json_dumps(areas),utc_now(),bool(delta),line['id']))
    saved.update(plan=plan,source_unit=source_unit,locations=locations)
    return '', changed


def reconcile_generated(conn, record, previous, current, rulebook, targets, ambiguous=False):
    line = conn.execute('SELECT * FROM project_lines WHERE id=?',(record['line_id'],)).fetchone()
    saved = json.loads(record['generation']) or _legacy_snapshot(record,previous,line,rulebook,targets)
    applied = record['generated_digest']
    current_digest = digest(current)
    issue, changed = '', False
    if ambiguous and current_digest!=applied:
        issue = 'Repeated items share the same reference and description. Verify the estimate quantity.'
    elif not saved and current_digest!=applied:
        issue = 'The original quantity basis is unavailable. Review the linked estimate item.'
    elif saved:
        issue, changed = _sync_line(conn,line,current,saved)
    return saved, applied if issue else current_digest, issue, changed


def replace_rows(conn, fid, rows, rulebook, targets):
    existing = conn.execute('SELECT * FROM takeoff_rows WHERE file_id=?',(fid,)).fetchall()
    by_identity = defaultdict(list)
    for record in existing:
        old_source = json.loads(record['source'])
        by_identity[_identity(old_source)].append((record,old_source))
    counts = Counter(_identity(row) for row in rows)
    sections = Counter((_identity(row),words(row['section'])) for row in rows)
    old_counts = {identity:len(pool) for identity,pool in by_identity.items()}
    # Free the keys before reconciling. An item can move into a former item's row or ordinal.
    conn.execute("UPDATE takeoff_rows SET active=0,source_key='absent-'||id WHERE file_id=?",(fid,))
    updated = set()
    for source in rows:
        identity = _identity(source)
        pool = by_identity.get(identity, [])
        ambiguous = old_counts.get(identity,0)>1 or counts[identity]>1
        if ambiguous:
            section = words(source['section'])
            same_section = [pair for pair in pool if words(pair[1]['section'])==section]
            if len(same_section)==1 and sections[identity,section]==1:
                record_pair, ambiguous = same_section[0], False
            else:
                record_pair = next((pair for pair in same_section if pair[1]['key']==source['key']),None)
        else:
            record_pair = next(iter(pool),None)
        if not record_pair:
            conn.execute('INSERT INTO takeoff_rows(file_id,source_key,source) VALUES(?,?,?)',
                         (fid,source['key'],json_dumps(source)))
            continue
        record, old = record_pair
        pool.remove(record_pair)
        before = json.loads(record['overrides'])
        keep = _overrides(old,source,before)
        current = effective(source,keep)
        generation = json.loads(record['generation'])
        applied = record['generated_digest']
        issue = ''
        choice = record['selected_rule']
        if record['line_id']:
            generation,applied,issue,touched = reconcile_generated(
                conn,record,effective(old,before),current,rulebook,targets,ambiguous)
            if touched:
                updated.add(record['line_id'])
        elif ambiguous and digest(current)!=digest(effective(old,before)):
            choice = None
        conn.execute("""UPDATE takeoff_rows SET active=1,source_key=?,source=?,overrides=?,selected_rule=?,
                     generation=?,generated_digest=?,sync_issue=? WHERE id=?""",
                     (source['key'],json_dumps(source),json_dumps(keep),choice,json_dumps(generation),applied,issue,record['id']))
    conn.execute('DELETE FROM takeoff_rows WHERE file_id=? AND active=0 AND line_id IS NULL',(fid,))
    review = conn.execute("""SELECT COUNT(*) FROM takeoff_rows WHERE file_id=? AND line_id IS NOT NULL
                            AND (active=0 OR sync_issue!='')""",(fid,)).fetchone()[0]
    return updated, review
