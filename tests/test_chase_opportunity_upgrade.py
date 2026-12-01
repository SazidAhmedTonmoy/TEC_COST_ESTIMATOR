import json
import unittest

import test_opportunities as fixtures
from conest_app import opportunities as op, tenders
from conest_app.chase_opportunity_upgrade import MARKER


class ChaseOpportunityUpgradeTests(unittest.TestCase):
    setUp = fixtures.OpportunityTests.setUp
    tearDown = fixtures.OpportunityTests.tearDown
    make_user = staticmethod(fixtures.OpportunityTests.make_user)
    create = fixtures.OpportunityTests.create

    def test_upgrade_and_restart(self):
        with self.store.connect() as db:
            submissions = [json.loads(r[0]) for r in db.execute('SELECT body FROM submissions')]
            db.execute('DELETE FROM settings WHERE id=?', (MARKER,))
            history = list(map(tuple, db.execute('SELECT * FROM chases ORDER BY id')))
        existing = self.create(project=submissions[0]['project'])
        occupied = tenders.project_key(existing['project'])
        store = tenders.Store(self.store.path)
        with store.connect() as db:
            items = [json.loads(r[0]) for r in db.execute('SELECT body FROM opportunities WHERE id<>?', (existing['id'],))]
            expected = {}
            for s in submissions:
                key = tenders.project_key(s['project'])
                if key != occupied:
                    expected.setdefault(key, set()).add(s['id'])
            self.assertTrue(items)
            self.assertEqual(len(items), len(expected))
            for item in items:
                self.assertEqual(item['status'], 'approved')
                self.assertEqual(set(item['submissionIds']), expected[tenders.project_key(item['project'])])
                for sid in item['submissionIds']:
                    sub = json.loads(db.execute('SELECT body FROM submissions WHERE id=?', (sid,)).fetchone()[0])
                    self.assertEqual(sub['opportunityId'], item['id'])
            self.assertEqual(list(map(tuple, db.execute('SELECT * FROM chases ORDER BY id'))), history)
        self.assertEqual(op.detail(store, existing['id'], self.creator)['opportunity']['status'], 'pending')
        restart = tenders.Store(self.store.path)
        with restart.connect() as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM opportunities').fetchone()[0], len(items)+1)
