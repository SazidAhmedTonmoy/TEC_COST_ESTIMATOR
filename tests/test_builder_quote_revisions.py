import unittest
import test_opportunities as fixture
from conest_app import opportunities as op, tenders
from conest_app.opportunity_revision import save
from conest_app.opportunity_journey import _outcome


class BuilderRevisionTests(unittest.TestCase):
    setUp = fixture.OpportunityTests.setUp
    tearDown = fixture.OpportunityTests.tearDown
    make_user = staticmethod(fixture.OpportunityTests.make_user)
    create = fixture.OpportunityTests.create

    def test_builder_revision_calendar_and_chase(self):
        original = self.create()
        approved = op.decide(self.store, {**original, 'decision':'approved'}, self.admin)['opportunity']
        item = op.quote(self.store, {**approved, 'value':123, 'builders':original['builders']}, self.admin)['opportunity']
        a,b = item['submissionIds']
        req = dict(id=item['id'], revision=item['revision'], enabled=True, submissionId=a, due='2099-04-01', value=91.25)
        for change in [dict(submissionId='unlinked'), dict(due='yesterday'), dict(value=-3)]:
            with self.assertRaises(tenders.ValidationError):
                save(self.store, dict(req, **change), self.admin)
        with self.assertRaises(tenders.ValidationError):
            save(self.store, req, self.no_team)
        result = save(self.store, req, self.admin)
        subs = {s['id']:s for s in self.store.all_data()['submissions']}
        self.assertEqual(subs[a]['quoteRevision'], {'due':req['due'], 'value':91.25})
        self.assertEqual(subs[a]['value'], 123)
        self.assertNotIn('quoteRevision', subs[b])
        with self.assertRaises(tenders.ValidationError):
            save(self.store, req, self.admin)
        def dates(month):
            return op.approved_calendar(self.store, {'month':month}, self.admin)['items']
        self.assertEqual(dates('2099-03')[0]['due'],original['due'])
        self.assertEqual(dates('2099-04')[0]['builders'], [subs[a]['builder']])
        current = save(self.store, dict(req, submissionId=b, revision=result['opportunity']['revision']), self.admin)
        self.assertEqual(len({e['eventId'] for e in dates('2099-04')}),2)
        save(self.store, dict(req, enabled=False, revision=current['opportunity']['revision']), self.admin)
        self.assertEqual([e['builders'] for e in dates('2099-04')], [[subs[b]['builder']]])

    def test_bulk_optional_prices_and_atomic_update(self):
        approved = op.decide(self.store, {**self.create(), 'decision':'approved'}, self.admin)['opportunity']
        item = op.quote(self.store, {**approved, 'builders':approved['builders'], 'value':500}, self.admin)['opportunity']
        a, b = item['submissionIds']
        req = dict(id=item['id'], revision=item['revision'], enabled=True, due='2099-04-05')
        current = save(self.store, dict(req, submissionId=a, value=125), self.admin)['opportunity']
        req.update(revision=current['revision'], submissionIds=[a,b], due='2099-04-09')
        result = save(self.store, req, self.admin)
        rows = {s['id']:s['quoteRevision'] for s in result['journey']['quotation']['builderSubmissions']}
        self.assertEqual(rows,{a:{'due':req['due'],'value':125}, b:{'due':req['due'],'value':None}})
        events = op.approved_calendar(self.store, {'month':'2099-04'}, self.admin)['items']
        self.assertCountEqual([event['quoted'] for event in events if event.get('revisionDeadline')], [True, False])
        req.update(revision=result['opportunity']['revision'], value=0)
        result = save(self.store, req, self.admin)
        self.assertTrue(all(s['quoteRevision']['value']==0 for s in result['journey']['quotation']['builderSubmissions']))
        events = op.approved_calendar(self.store, {'month':'2099-04'}, self.admin)['items']
        self.assertEqual([event['quoted'] for event in events if event.get('revisionDeadline')], [True, True])
        req.update(revision=result['opportunity']['revision'], enabled=False)
        with self.assertRaises(tenders.ValidationError):
            save(self.store, dict(req, submissionIds=[a,'invalid']), self.admin)
        result = save(self.store, req, self.admin)
        self.assertTrue(all(s['quoteRevision'] is None for s in result['journey']['quotation']['builderSubmissions']))

    def test_awarded_loss_requires_other_submissions_to_be_finished(self):
        lost = {'status':'Lost', 'builderStatus':'Awarded'}
        for closed in ('Close','Closed'):
            self.assertEqual(_outcome([lost, {'status':closed}])['key'], 'lost')
        self.assertEqual(_outcome([lost, {'status':'Open'}])['key'], 'open')
        self.assertEqual(_outcome([{'status':'Lost'}, {'status':'Close'}])['key'], 'mixed')
