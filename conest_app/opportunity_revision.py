"""Active quote revision on the linked builder submission, with an audit trail."""
import json

from . import opportunities as op, tenders


def save(store, payload, user):
    actor = op._actor(user, op.directory()[1])
    sid = op._identifier(payload.get('submissionId'), 'Builder submission')
    enabled = payload.get('enabled')
    if type(enabled) is not bool:
        raise tenders.ValidationError('Choose whether the quote revision is on or off.')
    with op._transaction(store) as db:
        item = op._find(db, op._identifier(payload.get('id')))
        op._require(item, actor, 'quote')
        op._revision(item, payload)
        row = db.execute('SELECT body,revision FROM submissions WHERE id=?', (sid,)).fetchone()
        if item['status'] != 'approved' or sid not in (item.get('submissionIds') or []) or not row:
            raise tenders.ValidationError('Choose a builder linked to this approved opportunity.', 409)
        sub = json.loads(row['body'])
        if sub.get('opportunityId') not in ('', None, item['id']):
            raise tenders.ValidationError('This submission is now linked to another opportunity.', 409)
        before = sub.get('quoteRevision')
        after = None
        if enabled:
            due = tenders.date_value(payload.get('due'), required=True)
            value = op._number(payload.get('value'), 'Revised price')
            if value is None:
                raise tenders.ValidationError('Enter the revised price.')
            after = {'due': due, 'value': value}
        if before == after:
            return op._detail(db, item, actor)
        if enabled:
            sub['quoteRevision'] = after
        else:
            sub.pop('quoteRevision', None)
        sub['opportunityId'] = item['id']
        sub['revision'] = row['revision'] + 1
        db.execute('UPDATE submissions SET body=?,revision=? WHERE id=?',
                   (json.dumps(sub, ensure_ascii=False), sub['revision'], sid))
        item.update(revision=item['revision'] + 1, updatedAt=tenders.timestamp(),
                    updatedBy=actor['id'], updatedByName=actor['name'])
        op._write(db, item)
        op._activity(store, db, actor, 'Updated builder quote revision', item, {
            'submissionId': sid, 'builder': sub['builder'], 'before': before, 'after': after})
        db.execute('UPDATE tender_generation SET value=value+1')
        return op._detail(db, item, actor)
