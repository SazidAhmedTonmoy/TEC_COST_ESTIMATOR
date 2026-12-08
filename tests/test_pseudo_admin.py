"""Check team membership, operational privileges and the Administration boundary."""
import secrets
import unittest

import support_http
from conest_app import accounts, opportunities, workspace
from conest_app.database import connect
from conest_app.projects import create_project


class PseudoAdminAccessTests(unittest.TestCase):
    setUp = support_http.HttpPatchTests.setUp
    tearDown = support_http.HttpPatchTests.tearDown
    request = support_http.HttpPatchTests.request

    def test_live_role_teams_and_admin_boundary(self):
        with connect() as db:
            teams = [r[0] for r in db.execute('SELECT id FROM teams ORDER BY id LIMIT 2')]
            pid = create_project(db, {'name':'Other team estimate'})['project']['id']
        password = secrets.token_urlsafe(24)
        status, data = self.request('POST','/api/users',dict(name='Project lead',username='pseudo-test',
            role='pseudo_admin',password=password,team_ids=teams,team_id=teams[-1]))
        self.assertEqual(status,201,data)
        lead = data['user']
        self.assertEqual((lead['role'],lead['team_ids'],lead['team_id']),('pseudo_admin',teams,teams[-1]))
        admin_cookie,admin_csrf = self.cookie,self.csrf
        with connect() as db:
            db.execute('UPDATE users SET must_change_password=0 WHERE id=?',(lead['id'],))
        self.assertEqual(self.request('POST','/api/auth/login',dict(username='pseudo-test',password=password))[0],200)
        self.assertEqual(self.request('GET',f'/api/projects/{pid}')[0],200)
        self.assertEqual(self.request('GET',f'/api/projects/{pid}/access-options')[0],200)
        self.assertEqual(self.request('GET','/api/team-summary')[0],200)
        self.assertEqual(self.request('GET','/api/teams')[0],200)
        for method,path,body in [('GET','/api/users',None),('POST','/api/users',{}),
                ('PATCH',f"/api/users/{lead['id']}",{'role':'admin'}),('POST','/api/teams',{}),
                ('PATCH','/api/settings',{}),('GET','/api/backups',None),
                ('PATCH','/api/auth/profile',{'role':'admin'})]:
            with self.subTest(path=path,method=method):
                self.assertEqual(self.request(method,path,body)[0],403)
        with connect() as db:
            self.assertTrue(workspace.permissions(db,workspace.get_project(db,pid),lead)['can_delete'])
            for role in ('admin','pseudo_admin'):
                result=opportunities.permissions({},dict(lead,role=role,team_ids=[]))
                if role=='admin': expected=result
                else: self.assertEqual(result,expected)
        lead_cookie,lead_csrf=self.cookie,self.csrf
        self.cookie,self.csrf=admin_cookie,admin_csrf
        status,data=self.request('PATCH',f"/api/users/{lead['id']}",dict(role='user',team_ids=[]))
        self.assertEqual(status,200,data)
        self.assertEqual(data['user']['team_ids'],[])
        self.cookie,self.csrf=lead_cookie,lead_csrf
        self.assertEqual(self.request('GET','/api/auth/session')[0],401)
        self.assertEqual(self.request('POST','/api/auth/login',dict(username='pseudo-test',password=password))[0],200)
        self.assertEqual(self.request('GET',f'/api/projects/{pid}/access-options')[0],403)
