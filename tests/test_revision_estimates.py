"""Open saved tender revisions in the regular estimate editor."""
from concurrent.futures import ThreadPoolExecutor
import unittest

from conest_app.database import connect
import support_http_access as http


class RevisionEstimateTests(unittest.TestCase):
    setUp = http.Http232Tests.setUp
    tearDown = http.Http232Tests.tearDown
    request = http.Http232Tests.request
    login_as = http.Http232Tests.login_as

    def api(self, method, path, data=None):
        status, result = self.request(method, path, data)
        self.assertEqual(status, 200, result)
        return result

    def test_saved_contents_open_and_edits_persist_independently(self):
        self.login_as('owner')
        source = f"/api/projects/{self.data['project_id']}"
        saved = f"{source}/revisions/{self.data['revision_id']}"
        snapshot = self.api('GET', saved + '?view=1')['snapshot']
        self.api('PATCH', f"{source}/lines/{self.data['line_id']}", {'quantity': 19})

        draft_id = self.api('POST', saved + '/open', {})['project_id']
        self.assertNotEqual(draft_id, self.data['project_id'])
        draft = f'/api/projects/{draft_id}'
        work = self.api('GET', draft)
        self.assertTrue(work['project']['can_edit'])
        self.assertEqual(work['totals'], snapshot['totals'])
        original_line, draft_line = snapshot['lines'][0], work['lines'][0]
        self.assertNotEqual(original_line['id'], draft_line['id'])
        self.assertEqual(original_line['reference_name'], draft_line['reference_name'])
        self.assertEqual(
            [c['quantity_per_unit'] for c in original_line['components']],
            [c['quantity_per_unit'] for c in draft_line['components']],
        )
        self.api('PATCH', f"{draft}/lines/{draft_line['id']}", {'quantity': 24})
        self.assertEqual(self.api('POST', saved + '/open', {})['project_id'], draft_id)
        self.assertEqual(self.api('GET', draft)['lines'][0]['quantity'], 24)
        self.assertEqual(self.api('GET', source)['lines'][0]['quantity'], 19)
        self.assertEqual(self.api('GET', saved + '?view=1')['snapshot'], snapshot)

    def test_read_only_user_cannot_create_or_open_editable_copy(self):
        source = f"/api/projects/{self.data['project_id']}"
        path = f"{source}/revisions/{self.data['revision_id']}/open"
        with connect() as conn:
            original_count = conn.execute('SELECT COUNT(*) FROM projects').fetchone()[0]
        self.assertEqual(self.request('POST', path, {})[0], 403)
        with connect() as conn:
            self.assertEqual(conn.execute('SELECT COUNT(*) FROM projects').fetchone()[0], original_count)
        self.login_as('owner')
        draft_id = self.api('POST', path, {})['project_id']
        self.login_as('editor')
        self.assertEqual(self.api('POST', path, {})['project_id'], draft_id)
        # Source edit rights alone cannot reopen the draft after its team is removed.
        with connect() as conn:
            conn.execute('DELETE FROM project_teams WHERE project_id=?', (draft_id,))
        self.assertTrue(self.api('GET', source)['project']['can_edit'])
        self.assertEqual(self.request('POST', path, {})[0], 403)
        self.login_as('viewer')
        self.assertEqual(self.request('POST', path, {})[0], 403)
        self.assertFalse(self.api('GET', source + '/revisions')['revisions'][0]['can_open'])

    def test_simultaneous_opens_create_one_project(self):
        self.login_as('owner')
        path = f"/api/projects/{self.data['project_id']}/revisions/{self.data['revision_id']}/open"
        with connect() as conn:
            before = conn.execute('SELECT COUNT(*) FROM projects').fetchone()[0]
        with ThreadPoolExecutor(max_workers=2) as pool:
            requests = [pool.submit(self.request, 'POST', path, {}) for _ in range(2)]
            results = [request.result() for request in requests]
        for status, result in results:
            self.assertEqual(status, 200, result)
        self.assertEqual(results[0][1]['project_id'], results[1][1]['project_id'])
        with connect() as conn:
            self.assertEqual(conn.execute('SELECT COUNT(*) FROM projects').fetchone()[0], before + 1)
            self.assertEqual(conn.execute('PRAGMA foreign_key_check').fetchall(), [])


if __name__ == '__main__':
    unittest.main()
