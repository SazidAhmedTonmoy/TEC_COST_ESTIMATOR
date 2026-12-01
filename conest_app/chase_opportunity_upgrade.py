"""Create approved register entries for existing chase-up projects on upgrade."""
from collections import defaultdict
import json

from . import builder_contacts, opportunities as op, tenders
from .opportunity_workflow_upgrade import _backup

MARKER = 'chase-projects-approved-v3816'


def _missing_groups(db):
    occupied = set()
    claimed = set()
    for row in db.execute('SELECT project_key,body FROM opportunities'):
        item = json.loads(row['body'])
        occupied.add(row['project_key'])
        occupied.add(tenders.project_key(item.get('linkedProjectName')))
        claimed.update(item.get('submissionIds') or [])
    groups = defaultdict(list)
    for row in db.execute('SELECT id,body,revision FROM submissions ORDER BY id'):
        sub = dict(json.loads(row['body']), id=row['id'], revision=row['revision'])
        key = tenders.project_key(sub.get('project'))
        if key and key not in occupied:
            groups[key].append(sub)
    return [rows for rows in groups.values()
            if not any(s.get('opportunityId') or s['id'] in claimed for s in rows)]


def _create(store, db, rows):
    # Use the most recent deadline when builders submitted at different dates.
    latest = sorted(rows, key=lambda s: s.get('due') or '', reverse=True)
    def first(field):
        return next((s[field] for s in latest if s.get(field)), '')

    builders = {}
    contacts = defaultdict(dict)
    for sub in rows:
        name = sub.get('builder')
        if name:
            key = tenders.builder_key(name)
            builders.setdefault(key, name)
            for person in builder_contacts._links(db, 'submission', sub['id'], name):
                contacts[key][person['id']] = person

    region = first('region') or 'UNKNOWN'
    origin = db.execute('SELECT origin FROM opportunity_regions WHERE code=?', (region,)).fetchone()
    values = [s['value'] for s in rows if isinstance(s.get('value'), (int, float))]
    item = op._new_item(db, dict(project=first('project'), region=region,
        location=first('location'), due=first('due'), distanceOrigin=origin[0] if origin else '',
        addedDate='', workingScope='', link='', category='', budget='', remarks='',
        distanceKm=None, value=None, builders=list(builders.values())), op.SYSTEM)
    moment = item['createdAt']
    item.update(status='approved', decisionAt=moment, decisionByName='System',
        decisionReason='Existing Project Chase-up submission', linkedAt=moment,
        linkedBy=0, linkedByName='System', linkedProjectName=item['project'],
        quoteStatus='quoted', quotedBuilders=item['builders'], quotedValue=max(values, default=None),
        submissionIds=[s['id'] for s in rows])
    op._write(db, item, new=True)
    for key, people in contacts.items():
        builder_contacts._set_links(db, 'opportunity', item['id'], builders[key], list(people.values()))
    for sub in rows:
        sub.update(opportunityId=item['id'], revision=sub['revision'] + 1)
        db.execute('UPDATE submissions SET body=?,revision=? WHERE id=?',
                   (json.dumps(sub, ensure_ascii=False), sub['revision'], sub['id']))
    op._activity(store, db, op.SYSTEM, 'Created approved opportunity from Project Chase-up',
                 item, {'submissionIds': item['submissionIds']})


def backfill_once(store):
    with store.connect() as db:
        if db.execute('SELECT 1 FROM settings WHERE id=?', (MARKER,)).fetchone():
            return
        db.execute('BEGIN IMMEDIATE')
        if db.execute('SELECT 1 FROM settings WHERE id=?', (MARKER,)).fetchone():
            return
        groups = _missing_groups(db)
        backup = None
        if groups:
            counts = {table: db.execute('SELECT COUNT(*) FROM ' + table).fetchone()[0]
                      for table in ('opportunities', 'submissions', 'chases', 'reminders')}
            backup = _backup(store, counts, 'chase-opportunities-v3816')
            for rows in groups:
                _create(store, db, rows)
            db.execute('UPDATE tender_generation SET value=value+1')
        db.execute('INSERT INTO settings(id,body) VALUES(?,?)', (MARKER, json.dumps({
            'created': len(groups), 'linkedSubmissions': sum(map(len, groups)),
            'completedAt': tenders.timestamp(), 'backupFile': backup.name if backup else None})))
