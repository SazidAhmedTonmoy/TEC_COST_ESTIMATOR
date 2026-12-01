"""Active quote revision on the linked builder submission, with an audit trail."""
import json

from . import opportunities as op, tenders


def save(store, payload, user):
    actor = op._actor(user, op.directory()[1])
    selected = payload.get('submissionIds', [payload.get('submissionId')])
    if not isinstance(selected, list) or not selected:
        raise tenders.ValidationError('Select at least one linked builder.')
    ids = list(dict.fromkeys(op._identifier(sid, 'Builder submission') for sid in selected))
    enabled = payload.get('enabled')
    if type(enabled) is not bool:
        raise tenders.ValidationError('Choose whether the quote revision is on or off.')
    with op._transaction(store) as db:
        item = op._find(db, op._identifier(payload.get('id')))
        op._require(item, actor, 'quote')
        op._revision(item, payload)
        if item['status'] != 'approved' or set(ids) - set(item.get('submissionIds') or []):
            raise tenders.ValidationError('Select builders linked to this approved opportunity.', 409)
        due = tenders.date_value(payload.get('due'), required=True) if enabled else None
        value = op._number(payload.get('value'), 'Revised price') if enabled else None
        changed = False
        for sid in ids:
            row = db.execute('SELECT body,revision FROM submissions WHERE id=?', (sid,)).fetchone()
            if not row:
                raise tenders.ValidationError('A selected submission no longer exists.', 409)
            sub = json.loads(row['body'])
            if sub.get('opportunityId') not in ('', None, item['id']):
                raise tenders.ValidationError('A selected submission is linked to another opportunity.', 409)
            before = sub.get('quoteRevision')
            after = None
            if enabled:
                price = value if value is not None else (before or {}).get('value')
                after = {'due': due, 'value': price}
            if before == after:
                continue
            if enabled:
                sub['quoteRevision'] = after
            else:
                sub.pop('quoteRevision', None)
            sub['opportunityId'] = item['id']
            sub['revision'] = row['revision'] + 1
            db.execute('UPDATE submissions SET body=?,revision=? WHERE id=?',
                       (json.dumps(sub, ensure_ascii=False), sub['revision'], sid))
            op._activity(store, db, actor, 'Updated builder quote revision', item, {
                'submissionId': sid, 'builder': sub['builder'], 'before': before, 'after': after})
            changed = True
        if not changed:
            return op._detail(db, item, actor)
        item.update(revision=item['revision'] + 1, updatedAt=tenders.timestamp(),
                    updatedBy=actor['id'], updatedByName=actor['name'])
        op._write(db, item)
        db.execute('UPDATE tender_generation SET value=value+1')
        return op._detail(db, item, actor)
