import unittest
import test_opportunities as fixtures
from conest_app import opportunities as op, tenders
from conest_app.opportunity_quoting import unquote
from conest_app.database import connect


class OpportunityCorrectionTests(unittest.TestCase):
    setUp = fixtures.OpportunityTests.setUp
    tearDown = fixtures.OpportunityTests.tearDown
    make_user = staticmethod(fixtures.OpportunityTests.make_user)
    create = fixtures.OpportunityTests.create

    def test_creator_team_can_manage_without_assignment(self):
        with connect() as db:
            colleague = self.make_user(db, 'Colleague', self.team)
        item = op.save(self.store, {'project':'Team work','region':'NSW','builders':['Example']}, self.member)['opportunity']
        self.assertTrue(op.detail(self.store,item['id'],colleague)['opportunity']['permissions']['manage'])
        self.assertFalse(op.detail(self.store,item['id'],self.outsider)['opportunity']['permissions']['manage'])

    def test_teamless_creation_is_remembered_and_viewer_membership_is_checked_live(self):
        item = self.create()
        with connect() as db:
            # The creator later joining a team does not change existing opportunities.
            db.execute('UPDATE users SET team_id=? WHERE id=?', (self.team, self.creator['id']))
            db.execute('INSERT INTO user_team_memberships(user_id,team_id) VALUES(?,?)',
                       (self.no_team['id'], self.other_team))
        result = op.list_opportunities(self.store, {'q': item['project']}, self.no_team)
        listed = next(row for row in result['items'] if row['id'] == item['id'])
        admin = op.detail(self.store, item['id'], self.admin)['opportunity']
        self.assertEqual(listed['permissions'], admin['permissions'])
        saved = op.update_authority(self.store, {**item, 'editorUserIds':[self.creator['id']]},
                                    self.no_team, 'access')['opportunity']
        with connect() as db:
            db.execute('DELETE FROM user_team_memberships WHERE user_id=?', (self.no_team['id'],))
        spoofed = {**self.no_team, 'role':'admin', 'team_id': self.other_team}
        self.assertFalse(op.detail(self.store, item['id'], spoofed)['opportunity']['permissions']['manage'])
        with self.assertRaises(tenders.ValidationError) as denied:
            op.delete(self.store, saved, spoofed)
        self.assertEqual(denied.exception.status, 403)
        with connect() as db:
            db.execute('UPDATE users SET is_active=0 WHERE id=?', (self.outsider['id'],))
        with self.assertRaises(tenders.ValidationError) as inactive:
            op.detail(self.store, item['id'], self.outsider)
        self.assertEqual(inactive.exception.status, 403)

    def test_legacy_creator_uses_known_directory_membership_and_system_records_keep_assigned_management(self):
        _, users = op.directory()
        member = op._actor(self.member, users)
        self.assertTrue(op.permissions({'createdBy': self.no_team['id']}, member)['manage'])
        self.assertFalse(op.permissions({'createdBy': self.outsider['id']}, member)['manage'])
        for unknown in ({'createdBy': None, 'creatorTeamIds': []}, {'createdBy': 999999}):
            self.assertFalse(op.permissions(unknown, member)['manage'])
            self.assertTrue(op.permissions({**unknown, 'assignedTeamIds': [self.team]}, member)['manage'])
        with self.assertRaises(tenders.ValidationError) as denied:
            op.regions(self.store, self.member, {'code':'NSW', 'origin':'New office'})
        self.assertEqual(denied.exception.status, 403)

    def test_form_can_save_with_retired_team(self):
        item = self.create(assignedTeamIds=[self.team,self.other_team])
        with connect() as db:
            db.execute('UPDATE users SET team_id=NULL WHERE team_id=?',(self.other_team,))
            db.execute('DELETE FROM teams WHERE id=?',(self.other_team,))
        saved = op.update_authority(self.store,item,self.admin,'assign')['opportunity']
        self.assertEqual(saved['assignedTeamIds'],[self.team])

    def test_unquote_then_quote_again(self):
        item = self.create()
        approved = op.decide(self.store,{**item,'decision':'approved'},self.admin)['opportunity']
        fields = {'value':1000,'builders':['Builder One','Builder Two']}
        quoted = op.quote(self.store,{**approved,**fields},self.member)['opportunity']
        restored = unquote(self.store,quoted,self.member)['opportunity']
        self.assertFalse(op._is_quoted(restored))
        self.assertEqual(restored['status'],'approved')
        again = op.quote(self.store,{**restored,**fields},self.member)['opportunity']
        self.assertEqual(len(again['submissionIds']),2)
