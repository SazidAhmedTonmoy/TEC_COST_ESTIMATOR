"""Shared login, CSRF, deletion, migration and compact tender writes."""
import tempfile
import unittest
import sqlite3
from pathlib import Path
from conest_app import tenders
import support_http as http_helpers

class TenderIntegrationTests(unittest.TestCase):
    request=http_helpers.HttpPatchTests.request
    def setUp(self):
        tenders._store=None
        http_helpers.HttpPatchTests.setUp(self)
    def tearDown(self):
        tenders._store=None
        http_helpers.HttpPatchTests.tearDown(self)
    def test_import_preview_apply_csrf_and_revision(self):
        import base64
        from conest_app.tender_export import export_workbook
        store=tenders.get_store();data=store.all_data()
        blob=export_workbook(data,[data['submissions'][0]['id']])
        body={'filename':'test.xlsx','content':base64.b64encode(blob).decode(),'mode':'preview'}
        self.assertEqual(self.request('POST','/api/tenders/import',body,csrf=False)[0],403)
        status,preview=self.request('POST','/api/tenders/import',body)
        self.assertEqual(status,200,preview);self.assertEqual(preview['counts']['unchanged'],1)
        body.update(mode='apply',token=preview['token'])
        status,result=self.request('POST','/api/tenders/import',body)
        self.assertEqual(status,200,result);self.assertTrue(result['applied'])
        self.assertEqual(self.request('POST','/api/tenders/import',body)[0],409)
        self.cookie='';self.assertEqual(self.request('POST','/api/tenders/import',body)[0],401)
    def test_bootstrap_authentication_and_password_policy(self):
        status,payload=self.request('GET','/api/tenders/bootstrap')
        self.assertEqual(status,200,payload)
        self.assertEqual(payload['user']['id'],self.user_id)
        self.assertEqual(payload['csrf_token'],self.csrf)
        self.assertEqual(len(payload['data']['submissions']),291)
        self.assertNotIn('report',payload['data'])
        with http_helpers.connect() as conn:
            conn.execute('UPDATE users SET must_change_password=1 WHERE id=?',(self.user_id,))
        status,payload=self.request('GET','/api/tenders/bootstrap')
        self.assertEqual(status,200)
        self.assertTrue(payload['user']['must_change_password'])
        self.assertNotIn('data',payload)
        self.assertEqual(self.request('GET','/api/tenders/data')[0],403)
        self.cookie=''
        self.assertEqual(self.request('GET','/api/tenders/bootstrap')[0],401)

    def test_tender_shared_session_and_compact_changes(self):
        status,data=self.request('GET','/api/tenders/data')
        self.assertEqual(status,200,data)
        self.assertEqual(len(data['submissions']),291)
        self.assertEqual(len(data['chases']),332)
        before=len(data['submissions'])
        body={'project':'Integration check','builder':'Test Builder','value':100,'status':'Open','builderStatus':'Awarded','pricing':'Competitive'}
        status,result=self.request('POST','/api/tenders/submissions',body,csrf=False)
        self.assertEqual(status,403)
        status,result=self.request('POST','/api/tenders/submissions',body)
        self.assertEqual(status,200,result)
        self.assertNotIn('submissions',result)
        item=result['submission'];sid=item['id']
        self.assertEqual(item['createdBy'],self.user_id)
        status,chase=self.request('POST','/api/tenders/chases',{'submissionId':sid,'note':'Check price','date':'2026-09-24','author':'Forged author','nextDue':'2026-09-26T09:00'})
        self.assertEqual(status,200,chase)
        self.assertNotEqual(chase['chases'][0]['author'],'Forged author')
        # A successful HTTP save creates an inbox notice using the signed-in
        # actor, not the author supplied by the browser.
        from urllib.parse import urlencode
        status,inbox=self.request('GET','/api/tenders/notifications?'+urlencode({
            'kind':'chases','q':chase['chases'][0]['author']}))
        self.assertEqual(status,200,inbox)
        notices=[n for n in inbox['items'] if n.get('submissionId')==sid]
        self.assertEqual(len(notices),1)
        self.assertIn('Check price',notices[0]['message'])
        self.assertNotIn('Forged author',notices[0]['message'])
        self.assertEqual(self.request('GET','/api/tenders/notifications?kind=chases&q=Forged+author')[1]['total'],0)
        self.assertEqual(len(chase['reminders']),0)  # Recording history never schedules a follow-up.
        status,res=self.request('DELETE','/api/tenders/submissions',{'id':sid,'revision':item['revision']})
        self.assertEqual(status,409)
        status,res=self.request('DELETE','/api/tenders/submissions',{'id':sid,'revision':chase['submission']['revision']})
        self.assertEqual(status,200,res);self.assertIsNone(res['submission']);self.assertEqual(res['chases'],[])
        status,data=self.request('GET','/api/tenders/data');self.assertEqual(len(data['submissions']),before)
        cookie=self.cookie;self.cookie=''
        status,data=self.request('GET','/api/tenders/data');self.assertEqual(status,401)
        self.cookie=cookie
    def test_reminders_are_personal_on_reads_writes_and_export(self):
        from io import BytesIO
        from openpyxl import load_workbook

        url = '/api/tenders/'
        admin_session = self.cookie, self.csrf
        with http_helpers.connect() as db:
            name = db.execute('SELECT name FROM users WHERE id=?', (self.user_id,)).fetchone()[0]
            peer = http_helpers.accounts.create_user(db, {
                'username': 'reminder_member', 'name': name, 'password': 'test-password-only-231',
            })
            db.execute('UPDATE users SET must_change_password=0 WHERE id=?', (peer['id'],))
        def ok(method, path, body=None):
            status, result = self.request(method, url + path, body)
            self.assertEqual(status, 200, result if status != 200 else None)
            return result

        sid = ok('POST', 'submissions', {'project': 'Shared reminder tender', 'builder': 'Builder One',
                                        'status': 'Open', 'builderStatus': 'In Progress'})['submission']['id']
        def add(note, forged_owner):
            result = ok('POST', 'reminders', {'submissionId': sid, 'due': '2026-10-01T09:00', 'note': note,
                                              'createdBy': forged_owner, '_actor_id': forged_owner})
            self.assertNotIn('otherProjectSchedules', result)
            self.assertEqual(len(result['reminders']), 1)
            return result['reminders'][0]

        a = add('First user follow-up', peer['id'])
        self.assertEqual(a['createdBy'], self.user_id)
        self.cookie, self.csrf = '', ''
        status, _ = self.request('POST', '/api/auth/login', {'username': peer['username'], 'password': 'test-password-only-231'})
        self.assertEqual(status, 200)
        peer_session = self.cookie, self.csrf
        b = add('Second user follow-up', self.user_id)
        self.assertEqual(b['createdBy'], peer['id'])

        # A legacy name match cannot give either session ownership. Numeric IDs
        # stored as strings still identify the same account.
        import json
        store = tenders.get_store()
        with store.connect(write=True) as db:
            legacy = store._new_reminder(db, sid, a['due'], 'Historic shared entry', author=name)
            db.execute('UPDATE reminders SET body=? WHERE id=?', (json.dumps({**a, 'createdBy': str(self.user_id)}), a['id']))

        for credentials, mine, other in ((admin_session, a, b), (peer_session, b, a), (admin_session, a, b)):
            self.cookie, self.csrf = credentials
            for data in (ok('GET', 'data'), ok('GET', 'bootstrap')['data']):
                self.assertEqual([r['id'] for r in data['reminders'] if r['submissionId'] == sid], [mine['id']])
                self.assertNotIn('otherProjectSchedules', data)
            project_data = ok('GET', 'data?projectSchedules=1')
            self.assertEqual({r['id'] for r in project_data['otherProjectSchedules'] if r['submissionId'] == sid},
                             {other['id'], legacy['id']})
            workbook = load_workbook(BytesIO(ok('POST', 'export.xlsx', {'ids': [sid]})), read_only=True)
            try:
                ids = [row[0] for row in workbook['Scheduled'].iter_rows(min_row=6, values_only=True)]
                self.assertEqual(ids, [mine['id']])
            finally:
                workbook.close()
            for method, path, payload in (
                ('POST', 'reminders', {'id': other['id'], 'done': True}),
                ('POST', 'reminders', {'id': other['id'], 'due': '2027-01-01T09:00'}),
                ('POST', 'chases', {'submissionId': sid, 'date': '2026-10-01', 'note': 'Call', 'completeReminder': other['id']}),
                ('DELETE', 'reminders', {'id': other['id'], 'revision': 0}),
            ):
                with self.subTest(account=mine['createdBy'], path=path, method=method):
                    self.assertEqual(self.request(method, url + path, payload)[0], 403)
            self.assertFalse(ok('GET', 'data')['reminders'][0]['done'])

        done = ok('POST', 'reminders', {'id': a['id'], 'done': True})
        self.assertEqual([(r['id'], r['done']) for r in done['reminders']], [(a['id'], True)])
        self.cookie, self.csrf = peer_session
        self.assertEqual(self.request('POST', url + 'reminders?projectSchedules=1', {'id': a['id'], 'done': False})[0], 403)
        self.assertFalse(next(r for r in ok('GET', 'data')['reminders'] if r['id'] == b['id'])['done'])
        self.assertEqual(ok('DELETE', 'reminders', {'id': b['id'], 'revision': 0})['reminders'], [])

    def test_tender_delete_permissions_and_sqlite_conversion(self):
        with tempfile.TemporaryDirectory() as tmp:
            old=Path(tmp)/'tec_tenders.sqlite3';new=old.with_suffix('.db')
            store=tenders.Store(old)
            s=store.all_data()['submissions'][0]
            with self.assertRaises(tenders.ValidationError) as caught:store.delete_submission({'id':s['id'],'revision':s['revision']},{'id':9999,'role':'user'})
            self.assertEqual(caught.exception.status,403)
            converted=tenders.Store(new)
            self.assertTrue(old.exists());self.assertTrue(new.exists())
            self.assertEqual(store.all_data()['submissions'],converted.all_data()['submissions'])
            with sqlite3.connect(new) as db:self.assertEqual(db.execute('PRAGMA integrity_check').fetchone()[0],'ok')
