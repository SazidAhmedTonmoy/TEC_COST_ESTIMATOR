import json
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


def cable_schedule(entries):
    wb=Workbook()
    ws=wb.active
    ws.title='Submains'
    ws.append(['Cable no','Source','Destination','Cable specification','Length (m)'])
    for ref,destination,length in entries:
        ws.append([ref,'MSB-G6',destination,'QA feeder',length])
    stream=BytesIO()
    wb.save(stream)
    return parse_workbook('Q321-Takeoffs_Submains.xlsx',stream.getvalue())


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

    def test_row_description_and_measurements_on_generated_and_removed_cables(self):
        entries=[('7','TOB-L1.02',49.8),('7.1','DB-G.02',9.4)]
        with transaction() as conn:
            cable=self.item(conn,'185 mm² · Cable','Submains',unit='m')
            takeoffs.save_rule(conn,dict(keywords=['QA feeder'],scope='submains',mode='route',catalog=cable['id']))
            takeoffs.import_files(conn,self.ctx,[cable_schedule(entries)])
            def first():
                return next(r for r in takeoffs.preview(conn,self.ctx)['files'][0]['rows'] if r['ref']=='7')
            def edit(row,value):
                takeoffs.edit_description(conn,self.ctx,dict(id=row['id'],space=self.ctx['space'],
                                         description=value,expected=row['description_version']))
            def measure(row,qty,unit):
                return takeoffs.correct_measurement(conn,self.ctx,dict(id=row['id'],quantity=qty,unit=unit,
                                                    expected=row['measurement_version']))
            original=first()
            self.assertIn('MSB-G6 → TOB-L1.02',original['workbook_detail'])
            edit(original,'Tender drawing A')
            with self.assertRaises(AccessError):
                edit(original,'Stale edit')
            self.assertEqual(first()['token'],original['token'])
            takeoffs.generate(conn,self.ctx,selected([first()]))
            lid=first()['line_id']
            def line():
                return conn.execute('SELECT name_snapshot,quantity,notes FROM project_lines WHERE id=?',(lid,)).fetchone()
            self.assertEqual(tuple(line()),(cable['name'],49.8,'MSB-G6 → TOB-L1.02'))
            with self.assertRaises(AccessError):
                measure(original,90,'m')
            self.assertTrue(measure(first(),55,'metres')['updated_line'])
            self.assertEqual(first()['workbook_measurement']['quantity'],49.8)
            takeoffs.import_files(conn,self.ctx,[cable_schedule(entries[1:])])
            self.assertEqual((first()['status'],first()['description_override']),('changed','Tender drawing A'))
            edit(first(),'')
            self.assertEqual(first()['description_override'],'')
            self.assertTrue(measure(first(),60,'m')['updated_line'])
            self.assertEqual(line()['quantity'],60)
            self.assertIn('Removed',first()['reason'])
            self.assertTrue(measure(first(),65,'EA')['review'])
            self.assertEqual((first()['quantity'],first()['unit'],line()['quantity']),(65,'EA',60))
            self.assertTrue(measure(first(),62,'m')['updated_line'])
            self.assertEqual(line()['quantity'],62)
            takeoffs.import_files(conn,self.ctx,[cable_schedule([('7','TOB-L1.02',63),entries[1]])])
            self.assertEqual((first()['status'],first()['description_override'],line()['quantity']),('generated','',63))
            edit(first(),None)
            self.assertIsNone(first()['description_override'])
            self.assertEqual(first()['workbook_detail'],original['workbook_detail'])
            self.assertEqual(first()['item']['name'],cable['name'])
            self.assertEqual(first()['rule_id'],original['rule_id'])
            with self.assertRaises(AccessError):
                takeoffs.edit_description(conn,dict(self.ctx,can_edit=False),dict(id=first()['id'],description='Read only'))

    def test_manual_measurement_updates_only_its_group_contribution(self):
        with transaction() as conn:
            self.item(conn,'DGPO-10A with 5m cable')
            book=workbook([['Power',1,'DGPO-10A-A','Double socket',None,2,0,2,'Nos'],
                           [None,2,'DGPO-10A-B','Double socket',None,3,0,3,'Nos']])
            takeoffs.import_files(conn,self.ctx,[book])
            def rows():
                return takeoffs.preview(conn,self.ctx)['files'][0]['rows']
            takeoffs.generate(conn,self.ctx,selected(rows()))
            lid=rows()[0]['line_id']
            conn.execute("UPDATE project_lines SET quantity=6,notes='One spare' WHERE id=?",(lid,))
            a,b=rows()
            change=dict(id=a['id'],quantity=8,unit='EA',expected=a['measurement_version'])
            self.assertTrue(takeoffs.correct_measurement(conn,self.ctx,change)['updated_line'])
            self.assertEqual(tuple(conn.execute('SELECT quantity,notes FROM project_lines WHERE id=?',(lid,)).fetchone()),(12,'One spare'))
            with self.assertRaises(AccessError):
                takeoffs.correct_measurement(conn,self.ctx,dict(id=b['id'],quantity=4,expected=b['measurement_version']))
            self.assertFalse(takeoffs.correct_measurement(conn,self.ctx,dict(change,expected=rows()[0]['measurement_version']))['updated_line'])
            takeoffs.correct_measurement(conn,self.ctx,dict(id=a['id'],expected=rows()[0]['measurement_version']))
            self.assertEqual(conn.execute('SELECT quantity FROM project_lines WHERE id=?',(lid,)).fetchone()[0],6)

    def test_migrate_route_titles_preserves_manual_titles_remarks_and_catalog(self):
        with transaction() as conn:
            cable=self.item(conn,'Cable · 185 mm²','Submains',unit='m')
            takeoffs.save_rule(conn,dict(keywords=['QA feeder'],scope='submains',mode='route',catalog=cable['id']))
            takeoffs.import_files(conn,self.ctx,[cable_schedule([('1','A',8),('2','B',10),('3','C',12)])])
            def rows():
                return takeoffs.preview(conn,self.ctx)['files'][0]['rows']
            takeoffs.generate(conn,self.ctx,selected(rows()))
            a,b,c=rows()
            for r in (a,b):
                conn.execute('UPDATE project_lines SET name_snapshot=?,notes=? WHERE id=?',
                    (cable['name']+' · '+r['route'],'Include glands' if r==a else r['route'],r['line_id']))
            conn.execute("UPDATE project_lines SET name_snapshot='Custom · route',notes='Tender exception' WHERE id=?",(c['line_id'],))
            conn.execute('UPDATE takeoff_rows SET active=0 WHERE id=?',(a['id'],))
            for _ in range(2):
                takeoffs.revisions.migrate_reference_titles(conn)
            names=[tuple(conn.execute('SELECT name_snapshot,notes FROM project_lines WHERE id=?',(r['line_id'],)).fetchone()) for r in (a,b,c)]
            self.assertEqual(names,[(cable['name'],'Include glands\n'+a['route']),(cable['name'],b['route']),('Custom · route','Tender exception')])
            self.assertEqual([r['item']['name'] for r in rows()],[cable['name']]*3)
            self.assertEqual(conn.execute('SELECT name FROM catalog_items WHERE id=?',(cable['id'],)).fetchone()[0],cable['name'])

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
            self.assertEqual(cards[empty]['files'],[])
            self.assertEqual(takeoffs.context(conn,self.user,'project',empty)['space'],cards[empty]['space'])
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
            self.assertEqual([r['status'] for r in revised],['generated','changed'])
            self.assertEqual(calculate_project(conn,self.project)['lines'][0]['quantity'],13)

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
            self.assertEqual(line['name_snapshot'],'Suspended linear extrusion- with Driver- 4.20 m × 2 pcs')
            self.assertEqual(next(r for r in lines if r['reference_name']=='P2')['highlight_level'],2)
            self.assertEqual([r['highlight_level'] for r in lines if not r['quantity']],[1,1])
            self.assertEqual(takeoffs.generate(conn,self.ctx,selected(preview))['allowances_added'],0)
            source=conn.execute('SELECT quantity_per_unit FROM catalog_components WHERE catalog_item_id=? ORDER BY line_order',(item['id'],))
            self.assertEqual([r[0] for r in source],[1,1,2])

    def test_strip_run_title_uses_takeoff_count_and_preserves_manual_name(self):
        def book(count):
            return workbook([['General lighting',1,'S1-2.50m','Special strip',None,count,0,count,'Nos']])
        with transaction() as conn:
            name='LED STRIP-3.75m LENGTH + TPS-3m'
            components=[dict(description='Fitting',uom='EA',quantity_per_unit=1),
                        dict(description='Strip',uom='m',size='PER METRE',quantity_per_unit=3.75),
                        dict(description='TPS',uom='m',quantity_per_unit=3)]
            item=self.item(conn,name,'Lighting',components)
            takeoffs.save_rule(conn,dict(keywords=['Special strip'],scope='lighting',mode='item',catalog=item['id']))
            takeoffs.import_files(conn,self.ctx,[book(9)])
            rows=takeoffs.preview(conn,self.ctx)['files'][0]['rows']
            takeoffs.generate(conn,self.ctx,selected(rows))
            def line():
                return next(r for r in calculate_project(conn,self.project)['lines'] if r['reference_name']=='S1-2.50m')
            self.assertEqual(line()['name_snapshot'],'LED STRIP + TPS- 2.50 m × 9 pcs')
            self.assertEqual([c['scaled_quantity'] for c in line()['components']],[9,22.5,27])
            row=takeoffs.preview(conn,self.ctx)['files'][0]['rows'][0]
            result=takeoffs.correct_measurement(conn,self.ctx,dict(id=row['id'],quantity=7,unit='EA',
                                                expected=row['measurement_version']))
            self.assertTrue(result['updated_line'])
            self.assertEqual(line()['name_snapshot'],'LED STRIP + TPS- 2.50 m × 7 pcs')
            takeoffs.import_files(conn,self.ctx,[book(6)])
            self.assertEqual(line()['name_snapshot'],'LED STRIP + TPS- 2.50 m × 6 pcs')
            conn.execute('UPDATE project_lines SET name_snapshot=? WHERE id=?',('Tender strip alternative',line()['id']))
            takeoffs.import_files(conn,self.ctx,[book(5)])
            self.assertEqual((line()['name_snapshot'],line()['quantity']),('Tender strip alternative',5))

    def test_linear_title_counts_pieces_from_measured_metres(self):
        from conest_app.takeoff_revisions import run_title
        name='Recessed DALI Linear Extrusion + TPS'
        source=dict(unit='m',quantity=22.5,runs=9,length=None)
        self.assertEqual(run_title(name,source,dict(length=2.5)),name+'- 2.50 m × 9 pcs')
        from conest_app.projects import reference_length_title
        title = run_title(name,source,dict(length=2.5))
        self.assertEqual(reference_length_title(title, 'LED2-3.125m'), (name+'- 3.125 m × 9 pcs', 3.125))
        self.assertIsNone(run_title(name,dict(source,runs=None,quantity=1),dict(length=2.5)))
        self.assertIsNone(run_title('Downlight + TPS',source,dict(length=2.5)))
        self.assertIsNone(run_title('Track light + TPS',source,dict(length=2.5)))
        self.assertEqual(run_title('Linear Extrusion – 1.2m + TPS',source,dict(length=2.5)),
                         'Linear Extrusion + TPS- 2.50 m × 9 pcs')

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

    def test_choose_mapping_replace_renamed_workbook_and_delete_rule(self):
        with transaction() as conn:
            original=self.item(conn,'Outlet A')
            alternate=self.item(conn,'Outlet B')
            def add_rule(item):
                return takeoffs.save_rule(conn,dict(keywords=['Desk outlet'],scope='power',mode='item',
                                                   catalog=item['id'],target=item['name']))
            first,second=add_rule(original),add_rule(alternate)
            def book(qty,name):
                return workbook([['Power',1,'O1','Desk outlet',None,qty,0,qty,'Nos'],
                                 [None,2,'O2','Desk outlet',None,1,0,1,'Nos']],name)
            takeoffs.import_files(conn,self.ctx,[book(2,'Q120-Takeoffs_Power.xlsx')])
            view=takeoffs.preview(conn,self.ctx)
            f=view['files'][0]
            a,b=f['rows']
            self.assertEqual((a['status'],a['candidates']),('review',[first,second]))
            with self.assertRaises(ValueError):
                takeoffs.choose_row_mapping(conn,self.ctx,dict(id=a['id'],expected=a['token'],rule_id=99999))
            for row in (a,b):
                takeoffs.choose_row_mapping(conn,self.ctx,dict(id=row['id'],expected=row['token'],rule_id=second))
            with self.assertRaises(AccessError):
                takeoffs.choose_row_mapping(conn,self.ctx,dict(id=a['id'],expected=a['token'],rule_id=first))
            current=takeoffs.preview(conn,self.ctx)['files'][0]['rows']
            self.assertEqual([r['item']['id'] for r in current],[alternate['id']]*2)
            takeoffs.generate(conn,self.ctx,selected(current[:1]))
            revised=book(8,'New package.xlsx')
            result=takeoffs.import_files(conn,self.ctx,[revised],view['file_version'],f['id'])
            self.assertEqual((result['updated_lines'],result['review']),(1,0))
            new=takeoffs.preview(conn,self.ctx)
            file=new['files'][0]
            self.assertEqual((file['id'],file['filename']),(f['id'],'New package.xlsx'))
            self.assertEqual([r['selected_rule'] for r in file['rows']],[second,second])
            lid=file['rows'][0]['line_id']
            self.assertEqual(conn.execute('SELECT quantity FROM project_lines WHERE id=?',(lid,)).fetchone()[0],8)
            self.assertEqual(takeoffs.import_files(conn,self.ctx,[revised],new['file_version'],f['id'])['unchanged'],1)
            rule=next(r for r in new['rules'] if r['id']==second)
            with self.assertRaises(AccessError):
                takeoffs.delete_rule(conn,second,{'expected_revision':rule['revision']+1})
            takeoffs.delete_rule(conn,second,dict(expected_revision=rule['revision']))
            seeded=next(r for r in new['rules'] if r['keywords']==['Surface batten'])
            takeoffs.delete_rule(conn,seeded['id'],dict(expected_revision=seeded['revision']))
            takeoffs.initialize(conn)
            self.assertFalse({seeded['id'],second} & {r['id'] for r in takeoffs.rules(conn)})
            after=takeoffs.preview(conn,self.ctx)['files'][0]['rows']
            self.assertEqual([r['item']['id'] for r in after],[alternate['id'],original['id']])
            takeoffs.import_files(conn,self.ctx,[book(0,'Zero count.xlsx')],new['file_version'],f['id'])
            self.assertEqual(conn.execute('SELECT quantity FROM project_lines WHERE id=?',(lid,)).fetchone()[0],0)
            self.assertEqual(takeoffs.preview(conn,self.ctx)['files'][0]['rows'][0]['status'],'generated')

    def test_workbook_replaces_only_its_group_contribution_and_deletes_safely(self):
        def book(name,qty):
            return workbook([['Power',1,'DGPO-10A','Double socket',None,qty,0,qty,'Nos']],name)
        with transaction() as conn:
            self.item(conn,'DGPO-10A with 5m cable')
            one,two=book('First.xlsx',2),book('Second.xlsx',3)
            takeoffs.import_files(conn,self.ctx,[one,two])
            view=takeoffs.preview(conn,self.ctx)
            fid, other=[f['id'] for f in view['files']]
            takeoffs.generate(conn,self.ctx,selected([r for f in view['files'] for r in f['rows']]))
            line=calculate_project(conn,self.project)['lines'][0]
            self.assertEqual(line['quantity'],5)
            conn.execute("UPDATE project_lines SET quantity=6,notes='Manual extra outlet' WHERE id=?",(line['id'],))
            # Simulate the metadata present on a generated v4.0 row.
            conn.execute("UPDATE takeoff_rows SET generation='{}'")
            with self.assertRaises(ValueError):
                takeoffs.import_files(conn,self.ctx,[two],view['file_version'],fid)
            takeoffs.import_files(conn,self.ctx,[book('First rev B.xlsx',6)],view['file_version'],fid)
            line=calculate_project(conn,self.project)['lines'][0]
            self.assertEqual((line['quantity'],line['notes']),(10,'Manual extra outlet'))
            different_unit=workbook([['Power',1,'DGPO-10A','Double socket',None,100,0,100,'Meter']],'First rev B.xlsx')
            self.assertEqual(takeoffs.import_files(conn,self.ctx,[different_unit])['review'],1)
            self.assertEqual(calculate_project(conn,self.project)['lines'][0],line)
            with self.assertRaises(AccessError):
                takeoffs.delete_workbook(conn,self.ctx,fid,view)
            updated=takeoffs.preview(conn,self.ctx)
            takeoffs.delete_workbook(conn,self.ctx,fid,updated)
            self.assertEqual([f['id'] for f in takeoffs.preview(conn,self.ctx)['files']],[other])
            self.assertEqual(calculate_project(conn,self.project)['lines'][0],line)
            with self.assertRaises(LookupError):
                takeoffs.import_files(conn,self.ctx,[one],takeoffs.file_version(conn,self.ctx['space']),fid)
            self.assertFalse(conn.execute('PRAGMA foreign_key_check').fetchall())

    def test_revisions_reconcile_area_quantities_and_flag_unknown_values(self):
        def book(a,b,q):
            return workbook([['Power',1,'DGPO-10A','Double socket',None,a,b,q,'Nos']])
        with transaction() as conn:
            self.item(conn,'DGPO-10A with 5m cable')
            takeoffs.import_files(conn,self.ctx,[book(2,3,5)])
            view=takeoffs.preview(conn,self.ctx)
            takeoffs.generate(conn,self.ctx,selected(view['files'][0]['rows']))
            lid=calculate_project(conn,self.project)['lines'][0]['id']
            areas='[{"area":"Level 1","quantity":2},{"area":"Level 2","quantity":3}]'
            conn.execute('UPDATE project_lines SET area_allocations=? WHERE id=?',(areas,lid))
            takeoffs.import_files(conn,self.ctx,[book(4,5,9)])
            line=calculate_project(conn,self.project)['lines'][0]
            self.assertEqual(line['quantity'],9)
            self.assertEqual([a['quantity'] for a in json.loads(line['area_allocations'])],[4,5])
            self.assertEqual(takeoffs.import_files(conn,self.ctx,[book(8,1,9)])['updated_lines'],1)
            line=calculate_project(conn,self.project)['lines'][0]
            self.assertEqual([a['quantity'] for a in json.loads(line['area_allocations'])],[8,1])
            bad=book('TBC',3,None)
            self.assertEqual(takeoffs.import_files(conn,self.ctx,[bad])['review'],1)
            self.assertEqual(calculate_project(conn,self.project)['lines'][0]['quantity'],9)
            self.assertEqual(takeoffs.import_files(conn,self.ctx,[book(2,2,4)])['updated_lines'],1)
            self.assertEqual(calculate_project(conn,self.project)['lines'][0]['quantity'],4)

    def test_attach_to_new_estimate_reuses_draft_and_opening_legacy_creates_nothing(self):
        with transaction() as conn:
            legacy=create_project(conn,{'name':'Legacy project'})['project']['id']
            draft=takeoffs.new_draft(conn,self.user,'Tender takeoff')
            new=takeoffs.attach(conn,self.user,draft,dict(new_name='Estimate from draft'))
            takeoffs.initialize(conn)
            self.assertIsNone(takeoffs.context(conn,self.user,'project',legacy,allow_missing=True)['space'])
            self.assertEqual(takeoffs.context(conn,self.user,'project',new)['space'],draft)
            self.assertEqual([c['key'] for c in takeoffs.directory(conn,self.user) if c['key']==new],[new])

    def test_reordered_rows_reuse_their_actual_item_and_removed_sources_keep_lines(self):
        def book(entries):
            return workbook([['Power',i,'O1',desc,None,n,0,n,'Nos'] for i,(desc,n) in enumerate(entries,1)])
        with transaction() as conn:
            for name in ('Desk outlet','Wall outlet'):
                item=self.item(conn,name)
                takeoffs.save_rule(conn,dict(keywords=[name],scope='power',mode='item',catalog=item['id'],target=name))
            takeoffs.import_files(conn,self.ctx,[book([('Desk outlet',2),('Wall outlet',4)])])
            rows=takeoffs.preview(conn,self.ctx)['files'][0]['rows']
            takeoffs.generate(conn,self.ctx,selected(rows))
            original={r['description']:r['line_id'] for r in takeoffs.preview(conn,self.ctx)['files'][0]['rows']}
            revised=book([('Wall outlet',6),('Desk outlet',1)])
            self.assertEqual(takeoffs.import_files(conn,self.ctx,[revised])['updated_lines'],2)
            lines={r['id']:r['quantity'] for r in calculate_project(conn,self.project)['lines']}
            self.assertEqual(lines,{original['Desk outlet']:1,original['Wall outlet']:6})
            takeoffs.import_files(conn,self.ctx,[book([('Different equipment',3)])])
            rows=takeoffs.preview(conn,self.ctx)['files'][0]['rows']
            self.assertEqual([r['status'] for r in rows],['changed','changed','review'])
            self.assertEqual(takeoffs.import_files(conn,self.ctx,[revised])['updated_lines'],0)
            self.assertEqual({r['description']:r['line_id'] for r in takeoffs.preview(conn,self.ctx)['files'][0]['rows']},original)

    def test_linear_replacement_keeps_run_count_and_recalculates_per_run_components(self):
        components=[dict(description='Track',uom='EA',quantity_per_unit=1),
                    dict(description='Track extrusion',uom='m',quantity_per_unit=1)]
        def schedule(metres,runs):
            buf=BytesIO();wb=Workbook();ws=wb.active
            ws.append(['Group','REF.','Description','TOTAL','Unit','Run count'])
            ws.append(['General Lighting','T1','Recessed Track',metres,'m',runs])
            wb.save(buf)
            return parse_workbook('Lighting.xlsx',buf.getvalue())
        with transaction() as conn:
            self.item(conn,'REC TRACK- 18.1m','Lighting',components)
            takeoffs.import_files(conn,self.ctx,[schedule(12,3)])
            rows=takeoffs.preview(conn,self.ctx)['files'][0]['rows']
            takeoffs.generate(conn,self.ctx,selected(rows))
            takeoffs.import_files(conn,self.ctx,[schedule(18,3)])
            line=calculate_project(conn,self.project)['lines'][0]
            self.assertEqual(line['quantity'],3)
            self.assertEqual(line['components'][1]['scaled_quantity'],18)
            self.assertIn('6m',line['name_snapshot'])
