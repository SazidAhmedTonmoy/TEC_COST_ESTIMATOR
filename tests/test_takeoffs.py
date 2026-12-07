import os
from secrets import token_urlsafe
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from openpyxl import Workbook

from conest_app import takeoffs
from conest_app.accounts import AccessError, create_user
from conest_app.catalog import create_manual_catalog_item
from conest_app.database import connect, transaction
from conest_app.projects import calculate_project, create_project
from conest_app.takeoff_import import parse_workbook
from conest_app.workspace import register_project


def workbook(rows, name='Q999-Takeoffs_Power & Comms.xlsx', repeat=False):
    wb=Workbook()
    ws=wb.active
    ws.title='Takeoffs'
    ws.append([None,'S/N','REF.','Description','Supplier','Level 1','Level 2','TOTAL','Unit'])
    for row in rows:
        ws.append(row)
    if repeat:
        wb.copy_worksheet(ws).title='Power'
    stream=BytesIO()
    wb.save(stream)
    return parse_workbook(name,stream.getvalue())


def selected(rows):
    return {'selected':[{'id':r['id'],'token':r['token']} for r in rows]}


class TakeoffTests(TestCase):
    def setUp(self):
        self.tmp=TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        env=patch.dict(os.environ,{'CONEST_DB_PATH':str(Path(self.tmp.name)/'estimate.db')})
        env.start()
        self.addCleanup(env.stop)
        with connect() as conn:
            self.user=dict(conn.execute("SELECT * FROM users WHERE role='admin' LIMIT 1").fetchone())
            self.project=create_project(conn,{'name':'Test estimate'})['project']['id']
            register_project(conn,self.project,self.user)
            self.ctx=takeoffs.context(conn,self.user,'project',self.project,edit=True,create=True)

    def item(self,conn,name,category='Power',components=None,unit='EA'):
        return create_manual_catalog_item(conn,dict(name=name,category_override=category,components=components,base_uom=unit))

    def test_directory_counts_visible_items_and_keeps_standalone_drafts_private(self):
        book=workbook([['Power',1,'DGPO-10A','Double socket',None,2,0,2,'Nos']],repeat=True)
        with transaction() as conn:
            team=conn.execute('SELECT id FROM teams ORDER BY id LIMIT 1').fetchone()[0]
            viewer=create_user(conn,dict(username='takeoff-viewer',name='Takeoff Viewer',
                                          role='user',team_id=team,password=token_urlsafe(24)))
            empty=create_project(conn,{'name':'No workbook yet'})['project']['id']
            register_project(conn,empty,self.user)
            own=takeoffs.new_draft(conn,self.user,'Own draft')
            other=takeoffs.new_draft(conn,viewer,'Other draft')
            takeoffs.import_files(conn,self.ctx,[book])
            with patch('conest_app.takeoff_rules.catalog_index',side_effect=AssertionError('Card loaded the catalog')):
                cards={c['key']:c for c in takeoffs.directory(conn,self.user)}
                readable={c['key']:c for c in takeoffs.directory(conn,viewer)}
            self.assertEqual(cards[self.project]['files'],[
                dict(label='Power & Comms',filename='Q999-Takeoffs_Power & Comms.xlsx',item_count=1,in_estimate=0)])
            self.assertNotIn(empty,cards)
            with self.assertRaises(LookupError):
                takeoffs.context(conn,self.user,'project',empty)
            with self.assertRaises(AccessError):
                takeoffs.delete_takeoff(conn,takeoffs.context(conn,viewer,'project',self.project),cards[self.project])
            self.assertTrue(cards[self.project]['can_edit'])
            self.assertFalse(readable[self.project]['can_edit'])
            self.assertIn(f'draft-{own}',cards)
            self.assertNotIn(f'draft-{own}',readable)
            self.assertNotIn(f'draft-{other}',cards)
            self.assertIn(f'draft-{other}',readable)
            takeoffs.attach(conn,self.user,own,dict(project_id=empty))
            updated={c['key'] for c in takeoffs.directory(conn,self.user)}
            self.assertIn(empty,updated)
            self.assertNotIn(f'draft-{own}',updated)

    def test_grouped_rows_revision_and_repeat(self):
        rows=[['Power',1,'DGPO-10A-AB','Double socket',None,2,3,'=SUM(F2:G2)','Nos'],
              [None,2,'DGPO-10A-HD','Double socket',None,1,0,1,'Nos']]
        book=workbook(rows,repeat=True)
        self.assertEqual((book['label'],len(book['rows']),book['overlaps']),('Power & Comms',2,2))
        with transaction() as conn:
            self.item(conn,'DGPO-10A with 5m cable')
            takeoffs.import_files(conn,self.ctx,[book])
            self.assertEqual(takeoffs.import_files(conn,self.ctx,[book])['unchanged'],1)
            preview=takeoffs.preview(conn,self.ctx)['files'][0]['rows']
            self.assertEqual([r['status'] for r in preview],['ready','ready'])
            self.assertEqual(preview[0]['quantity'],5)
            self.assertEqual(takeoffs.generate(conn,self.ctx,selected(preview[:1]))['lines_added'],1)
            self.assertEqual(conn.execute('SELECT notes FROM project_lines WHERE project_id=?',(self.project,)).fetchone()[0],'')
            conn.execute("UPDATE project_lines SET notes='Manual estimator remark' WHERE project_id=?",(self.project,))
            self.assertEqual(takeoffs.generate(conn,self.ctx,selected(preview))['lines_added'],0)
            lines=calculate_project(conn,self.project)['lines']
            self.assertEqual([r['quantity'] for r in lines],[6])
            self.assertEqual(lines[0]['notes'],'Manual estimator remark')
            rows[0][5]=9
            takeoffs.import_files(conn,self.ctx,[workbook(rows[:1],name='Q430-Takeoffs_Power & Comms.xlsx')])
            revised=takeoffs.preview(conn,self.ctx)['files'][0]['rows']
            self.assertEqual([r['status'] for r in revised],['changed','changed'])
            self.assertEqual(calculate_project(conn,self.project)['lines'][0]['quantity'],6)

    def test_delete_removes_only_the_selected_takeoff_and_rejects_stale_actions(self):
        with transaction() as conn:
            draft=takeoffs.new_draft(conn,self.user,'Keep this draft')
            self.item(conn,'DGPO-10A with 5m cable')
            before=takeoffs.preview(conn,self.ctx)
            book=workbook([['Power',1,'DGPO-10A','Double socket',None,2,0,2,'Nos']])
            takeoffs.import_files(conn,self.ctx,[book])
            with self.assertRaises(AccessError):
                takeoffs.delete_takeoff(conn,self.ctx,before)
            view=takeoffs.preview(conn,self.ctx)
            takeoffs.generate(conn,self.ctx,selected(view['files'][0]['rows']))
            card=next(c for c in takeoffs.directory(conn,self.user) if c['key']==self.project)
            self.assertEqual(card['files'][0]['in_estimate'],1)
            rules_before=takeoffs.rules(conn)
            estimate=calculate_project(conn,self.project)['lines']
            takeoffs.delete_takeoff(conn,self.ctx,card)
            self.assertEqual(calculate_project(conn,self.project)['lines'],estimate)
            self.assertEqual(takeoffs.rules(conn),rules_before)
            self.assertEqual([c['key'] for c in takeoffs.directory(conn,self.user)],[f'draft-{draft}'])
            self.assertEqual(conn.execute('SELECT COUNT(*) FROM takeoff_rows').fetchone()[0],0)
            with self.assertRaises(LookupError):
                takeoffs.context(conn,self.user,'project',self.project)
            new=takeoffs.context(conn,self.user,'project',self.project,edit=True,create=True)
            self.assertNotEqual(self.ctx['space'],new['space'])
            self.assertEqual(takeoffs.context(conn,self.user,'project',self.project,create=True),new)
            with self.assertRaises(AccessError):
                takeoffs.delete_takeoff(conn,new,card)
            ctx=takeoffs.context(conn,self.user,'draft',draft)
            takeoffs.delete_takeoff(conn,ctx,takeoffs.preview(conn,ctx))
            with self.assertRaises(LookupError):
                takeoffs.context(conn,self.user,'draft',draft)
            self.assertGreater(takeoffs.new_draft(conn,self.user,'New draft'),new['space'])
            self.assertFalse(conn.execute('PRAGMA foreign_key_check').fetchall())

    def test_preview_mapping_uses_real_pending_rows_without_saving(self):
        with transaction() as conn:
            item=self.item(conn,'Test outlet')
            book=workbook([['Power',1,'OUT-1','Desk outlet',None,3,0,3,'Nos']])
            takeoffs.import_files(conn,self.ctx,[book])
            rule=dict(keywords=['Desk outlet'],scope='power',mode='item',catalog=item['id'],target=item['name'])
            before=takeoffs.rules(conn)
            result=takeoffs.preview_rule(conn,self.ctx,rule)
            self.assertEqual((result['matches'],result['ready'],result['examples'][0]['quantity']),(1,1,3))
            self.assertEqual(takeoffs.rules(conn),before)
            self.assertEqual(takeoffs.preview_rule(conn,self.ctx,dict(rule,enabled=False))['matches'],0)
            held=takeoffs.preview_rule(conn,self.ctx,dict(rule,hold='Confirm rating'))
            self.assertEqual((held['matches'],held['ready'],held['examples'][0]['reason']),(1,0,'Confirm rating'))
            takeoffs.save_rule(conn,rule)
            self.assertEqual(takeoffs.preview_rule(conn,self.ctx,dict(rule,keywords=['outlet']))['other'],1)
            row=takeoffs.preview(conn,self.ctx)['files'][0]['rows'][0]
            self.assertEqual((row['status'],row['plan']['quantity']),('ready',3))
            takeoffs.generate(conn,self.ctx,selected([row]))
            self.assertEqual(takeoffs.preview_rule(conn,self.ctx,rule)['matches'],0)

    def test_mappings_holds_measurements_and_context(self):
        rows=[['Power',1,'SGPO-10A-HD','Single socket',None,3,0,3,'Nos'],
              [None,2,'DBX','Unmeasured',None,'N/A','N/A',0,'Nos']]
        with transaction() as conn:
            sgpo=self.item(conn,'SGPO-10A with cable')
            draft=takeoffs.new_draft(conn,self.user,'Unlinked')
            ctx=takeoffs.context(conn,self.user,'draft',draft)
            takeoffs.import_files(conn,ctx,[workbook(rows)])
            view=takeoffs.preview(conn,ctx)
            row,unmeasured=view['files'][0]['rows']
            self.assertIn('batten',row['reason'])
            self.assertIsNone(unmeasured['quantity'])
            mapped=next(r for r in view['rules'] if r['id']==row['rule_id'])
            edit=dict(mapped,target=sgpo['name'],catalog=sgpo['id'],hold='',expected_revision=mapped['revision'])
            takeoffs.save_rule(conn,edit)
            with self.assertRaises(AccessError):
                takeoffs.save_rule(conn,edit)
            takeoffs.correct_measurement(conn,ctx,dict(id=unmeasured['id'],expected=unmeasured['measurement_version'],quantity=12))
            project=takeoffs.attach(conn,self.user,draft,{'project_id':self.project})
            linked=takeoffs.preview(conn,takeoffs.context(conn,self.user,'project',project))
            a,b=linked['files'][0]['rows']
            self.assertEqual((a['status'],b['quantity']),('ready',12))
            self.assertEqual((a['id'],b['id']),(row['id'],unmeasured['id']))
            with self.assertRaises(LookupError):
                takeoffs.context(conn,self.user,'draft',draft)
            self.assertEqual(takeoffs.generate(conn,self.ctx,selected([a]))['generated'],1)

    def test_linear_assemblies_quantities_and_zero_allowances(self):
        components=[dict(description='Fitting',uom='EA',quantity_per_unit=1),
                    dict(description='Suspended profile',uom='m',quantity_per_unit=1),
                    dict(description='MUSHROOM HEAD NYLON NAIL IN ANCHOR',uom='EA',quantity_per_unit=2)]
        rows=[['General lighting',1,'P1_4.2m','Suspended Linear Profile DALI',None,2,0,2,'Nos'],
              [None,2,'P2','Suspended Linear Profile',None,2,0,2,'Nos']]
        with transaction() as conn:
            item=self.item(conn,'Suspended linear extrusion- with Driver-1m','Lighting',components)
            self.item(conn,'LIGHTING FEEDS + TPS-20m','Lighting')
            self.item(conn,'control system Programming (Light Point)','Lighting')
            takeoffs.import_files(conn,self.ctx,[workbook(rows)])
            preview=takeoffs.preview(conn,self.ctx)['files'][0]['rows']
            out=takeoffs.generate(conn,self.ctx,selected(preview))
            self.assertEqual((out['generated'],out['allowances_added']),(2,2))
            lines=calculate_project(conn,self.project)['lines']
            line=next(r for r in lines if r['reference_name']=='P1_4.2m')
            self.assertTrue(all(row['notes']=='' for row in lines))
            self.assertEqual(line['quantity'],2)
            self.assertEqual([c['scaled_quantity'] for c in line['components']],[2,8.4,16.8])
            self.assertIn('4.2m',line['name_snapshot'])
            self.assertEqual(next(r for r in lines if r['reference_name']=='P2')['highlight_level'],2)
            self.assertEqual([r['highlight_level'] for r in lines if not r['quantity']],[1,1])
            self.assertEqual(takeoffs.generate(conn,self.ctx,selected(preview))['allowances_added'],0)
            source=conn.execute('SELECT quantity_per_unit FROM catalog_components WHERE catalog_item_id=? ORDER BY line_order',(item['id'],))
            self.assertEqual([r[0] for r in source],[1,1,2])

    def test_different_scopes_and_concurrent_generation(self):
        rows=[['Power',1,'DGPO-10A','Double socket',None,2,0,2,'Nos']]
        with transaction() as conn:
            self.item(conn,'DGPO-10A with 5m cable')
            takeoffs.import_files(conn,self.ctx,[workbook(rows)])
            payload=selected(takeoffs.preview(conn,self.ctx)['files'][0]['rows'])
        def generate(_):
            with transaction() as conn:
                return takeoffs.generate(conn,self.ctx,payload)['generated']
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(generate,range(2))),[0,1])

    def test_route_identity_unit_basis_and_concurrent_workbook_revision(self):
        from conest_app.takeoff_rules import matches, initial_rules, quantities
        row=dict(ref='A-1',description='4×1C50mm² + E XLPE/PVC',supplier='',scope='submains',
                 unit='m',quantity=33.6,length=None,runs=None,issue='')
        rule,reason=matches(row,initial_rules())
        self.assertEqual((rule['catalog'],reason),(4174,''))
        plan,reason=quantities(row,rule,{'base_uom':'m','name':'Submain'})
        self.assertEqual((plan['quantity'],reason),(33.6,''))
        with transaction() as conn:
            original=[['Power',1,'DGPO-10A','Double socket',None,1,0,1,'Nos']]
            before=takeoffs.file_version(conn,self.ctx['space'])
            takeoffs.import_files(conn,self.ctx,[workbook(original)],before)
            original[0][5]=original[0][7]=2
            with self.assertRaises(AccessError):
                takeoffs.import_files(conn,self.ctx,[workbook(original)],before)
            self.assertEqual(takeoffs.preview(conn,self.ctx)['files'][0]['rows'][0]['quantity'],1)

    def test_average_run_length_and_no_cable_length_substitution(self):
        from conest_app.takeoff_import import _run_length
        from conest_app.takeoff_rules import initial_rules, quantities
        self.assertIsNone(_run_length('L1','Linear profile with 3m cable'))
        self.assertEqual(_run_length('L1','Run length 4.5m with 3m cable'),4.5)
        row=dict(ref='PTR1',description='Recessed Track',quantity=12.5,unit='m',runs=5.,length=None,issue='')
        track=next(r for r in initial_rules() if r['mode']=='track')
        plan,reason=quantities(row,track,{'base_uom':'EA','name':'Track'})
        self.assertEqual((plan['quantity'],plan['length'],reason),(5.,2.5,''))
        self.assertIn('Average',plan['warning'])
        plan,reason=quantities(dict(row,runs=None),track,{'base_uom':'EA','name':'Track'})
        self.assertIn('run count',reason)
