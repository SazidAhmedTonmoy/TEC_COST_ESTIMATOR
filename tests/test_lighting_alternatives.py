"""Compare the same fitting substitutions through persistence, pricing, sharing and Excel."""
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from openpyxl import load_workbook

from conest_app import estimate_areas, estimate_tools, productivity, project_json, projects
from conest_app.auto_upgrade import CURRENT_SCHEMA
from conest_app.database import connect, initialize
from conest_app.data_protection import key_file_path
from conest_app.estimate_alternative_report import TITLE
from conest_app.exporter import export_estimate
from conest_app.project_sharing import shared_html
from support_estimate_data import seed


class LightingAlternativesTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        env = patch.dict(os.environ, {'CONEST_DB_PATH':str(self.root/'estimate.db'),
                                      'CONEST_LIGHT_PRICES_DB':str(self.root/'lighting.db')})
        env.start()
        self.addCleanup(env.stop)
        initialize()
        self.db = connect()
        self.addCleanup(self.db.close)
        self.sample = seed(self.db)
        self.pid = self.sample['project_id']
        self.user = self.sample['owner']
        self.first, self.second = self.sample['line_id'], self.sample['second_line_id']

    def change(self, line, **fields):
        return projects.update_project_line(self.db, self.pid, line, fields)

    def estimate(self):
        return projects.calculate_project(self.db, self.pid)

    def test_substitution_matches_repricing_including_zero_and_empty(self):
        projects.update_project(self.db, self.pid, {'dc_factor':.04})
        self.change(self.first, category_snapshot='General Lighting', reference_name='GL1')
        self.change(self.second, category_snapshot='External Lighting', reference_name='EX1',
                    supply_unit_cost_override=70, exclude_material_markup=True, exclude_final_markup=True)
        base = self.estimate()
        self.change(self.first, alternative_supply_costs={'1':80,'2':0,'3':None})
        data = self.change(self.second, alternative_supply_costs={'2':95})
        self.assertEqual(data['totals']['quoted'], base['totals']['quoted'])
        self.assertEqual(set(data['totals']['alternative_totals']), {'1','2'})
        self.assertAlmostEqual(data['totals']['alternative_totals']['1']['material'],
                               base['totals']['material'] - 7 * 20 * 1.1)
        for slot, first, second in [('1',80,70),('2',0,95)]:
            self.change(self.first, supply_unit_cost_override=first)
            simulated = self.change(self.second, supply_unit_cost_override=second)
            for key in ('supply','material','quoted'):
                self.assertAlmostEqual(data['totals']['alternative_totals'][slot][key], simulated['totals'][key])
            for key in ('labor','hours'):
                self.assertEqual(simulated['totals'][key], base['totals'][key])
        self.change(self.first, alternative_supply_costs={'2':0})
        optional = self.estimate()
        estimate_tools.set_section_inclusion(self.db, self.pid, self.user,
            {'category':'External Lighting','included':False,'expected_revision':optional['project']['revision']})
        result = self.estimate()
        self.assertEqual(set(result['totals']['alternative_totals']), {'2'})
        self.assertEqual(result['optional_totals']['alternative_totals']['2'], result['lines'][1]['alternative_totals']['2'])
        moved = self.change(self.first, category_snapshot='Power')
        self.assertFalse(next(line for line in moved['lines'] if line['id']==self.first)['alternative_supply_costs'])
        with self.assertRaises(ValueError):
            self.change(self.first, alternative_supply_costs={'1':1})
        for invalid in ({'0':2},{'01':2},{'1':-2},{'1':False},{'1':float('nan')}):
            with self.assertRaises(ValueError):
                self.change(self.second, alternative_supply_costs=invalid)

    def test_copied_fitting_fixed_quantities_and_area_reports(self):
        # A separately priced fitting and installation materials stay at their original rates.
        self.db.execute("""UPDATE project_line_components SET is_supply_copy=1
                           WHERE project_line_id=? AND description='Cable accessories'""",(self.first,))
        self.db.execute("""UPDATE project_line_components SET fixed_quantity=1
                           WHERE project_line_id=? AND description='Fitting supply'""",(self.first,))
        data = self.change(self.first, alternative_supply_costs={'1':50})
        expected = data['totals']['material'] - (100 - 50) * 1.1
        self.assertAlmostEqual(data['totals']['alternative_totals']['1']['material'], expected)
        estimate_areas.set_breakdown_enabled(self.db, self.pid, self.user,
            {'enabled':True,'expected_revision':data['project']['revision']})
        data = self.change(self.first, area_allocations=[{'area':'North','quantity':2},{'area':'South','quantity':5}])
        price = data['totals']['alternative_totals']['1']['quoted']
        other = next(line for line in data['lines'] if line['id']==self.second)
        allocated = [(area['included'].get('alternative_totals') or {}).get('1',area['included'])['quoted']
                     for area in data['area_summary']]
        self.assertAlmostEqual(sum(allocated),price)
        share = shared_html(data)
        self.assertIn('North',share)
        book = load_workbook(export_estimate(data,self.root/'allocated.xlsx'), data_only=True)
        self.addCleanup(book.close)
        area = book['AREA SUMMARY']
        headers = {cell.value:cell.column_letter for cell in area[1]}
        self.assertAlmostEqual(area[headers['Alt 1 · included quoted']+str(area.max_row)].value,price)
        structured = book['STRUCTURED BREAKDOWN']
        total = next(cell.row for cell in structured['A'] if cell.value=='PROJECT TOTAL (COMMON COUNTED ONCE)')
        col = next(cell.column for cell in structured[1] if cell.value=='Alt 1 · included quoted')
        self.assertAlmostEqual(structured.cell(total,col).value,price)
        copied = estimate_tools.copy_line(self.db,self.pid,self.first,{})
        copy = next(line for line in self.estimate()['lines'] if line['id']==copied)
        self.assertEqual(copy['alternative_supply_costs'],{'1':50})
        self.assertFalse(other['alternative_supply_costs'])

    def test_excel_filters_trade_rows_and_keeps_whole_project_area_totals(self):
        from conest_app.estimate_options import LIGHTING_CATEGORIES
        # Mixed scope: power must be carried at original cost, not listed as a lighting alternative.
        self.change(self.second, category_snapshot='Power', notes='A long note ' * 40)
        data = self.change(self.first, alternative_supply_costs={'1':80,'2':0})
        estimate_areas.set_breakdown_enabled(self.db,self.pid,self.user,
            {'enabled':True,'expected_revision':data['project']['revision']})
        data = self.change(self.first, area_allocations=[{'area':'Level 1','quantity':3},{'area':'Level 2','quantity':4}])
        # Optional costs must not become included because of an alternative.
        estimate_tools.set_section_inclusion(self.db,self.pid,self.user,
            {'category':'Power','included':False,'expected_revision':data['project']['revision']})
        data = self.estimate()
        # Re-enable power to exercise the unchanged-cost fallback for included trades, too.
        for included in (False, True):
            if included:
                estimate_tools.set_section_inclusion(self.db,self.pid,self.user,
                    {'category':'Power','included':True,'expected_revision':data['project']['revision']})
                data = self.estimate()
            path=export_estimate(data,self.root/f'mixed-{included}.xlsx')
            with path.open('rb') as stream:
                formulas=load_workbook(stream)
            with path.open('rb') as stream:
                book=load_workbook(stream,data_only=True)
            self.addCleanup(book.close);self.addCleanup(formulas.close)
            alternative=book[TITLE]; summary=book['Estimate Summary']
            for row in formulas[TITLE].iter_rows():
                if isinstance(row[0].value,str) and row[0].value.startswith("='Estimate Detail'!A"):
                    self.assertIn(alternative[row[0].coordinate].value,LIGHTING_CATEGORIES)
            self.assertNotIn('Power',[cell.value for cell in alternative['A']])
            alt_header=next(c.row for c in summary['B'] if c.value==TITLE)
            area_header=next(c.row for c in summary['B'] if c.value=='Area breakdown summary')
            self.assertAlmostEqual(summary[f'N{alt_header+2}'].value,data['totals']['quoted'])
            self.assertAlmostEqual(summary[f'N{alt_header+3}'].value,data['totals']['alternative_totals']['1']['quoted'])
            total_row=next(c.row for c in summary['B'] if c.row>area_header and c.value=='TOTAL')
            self.assertAlmostEqual(summary[f'N{total_row}'].value,data['totals']['quoted'])
            self.assertAlmostEqual(summary[f'Q{total_row}'].value,data['optional_totals']['quoted'])
            area=book['AREA SUMMARY']; headers={cell.value:cell.column_letter for cell in area[1]}
            self.assertAlmostEqual(area[headers['Alt 1 · included quoted']+str(area.max_row)].value,data['totals']['alternative_totals']['1']['quoted'])
            self.assertAlmostEqual(area[headers['Alt 1 · optional quoted']+str(area.max_row)].value,data['optional_totals']['quoted'])
            # The non-lighting row references its original detail quote, not a removed alternative row.
            allocation=formulas['AREA ALLOCATIONS']; saved=book[allocation.title]
            power_row=next(c.row for c in saved['C'] if c.value=='Power')
            self.assertTrue(allocation[f'L{power_row}'].value.startswith("='Estimate Detail'!L"))
            self.assertEqual(allocation[f'L{power_row}'].number_format,';;;')
            detail=formulas['Estimate Detail']; power_parent=next(c.row for c in detail['A'] if c.value=='Power')
            self.assertFalse(detail[f'N{power_parent}'].alignment.wrap_text)
            self.assertIn('A long note',detail[f'N{power_parent}'].value)
            self.assertLess(detail.row_dimensions[power_parent].height,100)

    def test_schema_37_upgrade_retains_existing_estimate(self):
        path = self.root / 'previous.db'
        self.db.commit()
        with sqlite3.connect(path) as old:
            self.db.backup(old)
            old.execute('ALTER TABLE project_lines DROP COLUMN alternative_supply_costs')
            old.execute("DELETE FROM app_migrations WHERE name='v3.9-lighting-alternatives'")
            old.execute("UPDATE schema_version SET version=37")
        source_key = key_file_path(self.root/'estimate.db')
        key_config = {'CONEST_ENCRYPTION_KEY_FILE':str(source_key)} if source_key else {}
        with patch.dict(os.environ,key_config), connect(path) as upgraded:
            self.assertEqual(upgraded.execute('SELECT version FROM schema_version').fetchone()[0],CURRENT_SCHEMA)
            data = projects.calculate_project(upgraded,self.pid)
            self.assertAlmostEqual(data['totals']['quoted'],self.estimate()['totals']['quoted'])
            self.assertTrue(all(line['alternative_supply_costs']=={} for line in data['lines']))

    def test_export_share_roundtrip_and_archived_paragraphs(self):
        remarks = 'First line\nSecond line\n\nAllowance <confirmed>'
        self.change(self.first, notes=remarks.replace('\n','\r\n'), alternative_supply_costs={'1':80,'2':0})
        data = self.change(self.first, reference_name='L1')
        self.assertEqual(data['lines'][0]['notes'], remarks)
        html = shared_html(data)
        self.assertIn('Allowance &lt;confirmed&gt;', html)
        self.assertIn('Alternative 2', html)
        self.assertIn('20.00% lower', html)
        self.assertIn(f"{data['totals']['alternative_totals']['1']['quoted']:,.2f}", html)
        package = project_json.export_json(self.db, self.pid, self.user)
        restored = projects.calculate_project(self.db, project_json.import_json(self.db, package, self.user))
        self.assertEqual(restored['lines'][0]['alternative_supply_costs'], {'1':80,'2':0})
        self.assertEqual(restored['totals']['alternative_totals'], data['totals']['alternative_totals'])
        for line in package['lines']:
            line.pop('alternative_supply_costs', None)
        legacy = projects.calculate_project(self.db, project_json.import_json(self.db, package, self.user))
        self.assertFalse(legacy['totals']['alternative_totals'])
        revision = productivity.save_revision(self.db, self.pid, self.user, {'label':'Two offers'})
        current = self.change(self.first, alternative_supply_costs={})
        productivity.redeploy_revision(self.db, self.pid, revision, self.user, {'expected_revision':current['project']['revision']})
        self.assertEqual(self.estimate()['totals']['alternative_totals'], data['totals']['alternative_totals'])
        path = export_estimate(data, self.root/'offers.xlsx')
        book = load_workbook(path, data_only=True)
        self.addCleanup(book.close)
        self.assertEqual(book['Category Breakdown']['D4'].hyperlink.location, f"'{TITLE}'!A1")
        for slot, row in [('1',8),('2',10)]:
            self.assertEqual(book[TITLE][f'A{row}'].value, 'Alternative '+slot)
            for col, key in zip('EFG', ('supply','material','quoted')):
                self.assertAlmostEqual(book[TITLE][f'{col}{row}'].value, data['totals']['alternative_totals'][slot][key])
        self.assertAlmostEqual(book[TITLE]['H8'].value,.2)
        self.assertIn(remarks,book['Estimate Detail']['N6'].value)
        formulas = load_workbook(path)
        self.addCleanup(formulas.close)
        self.assertIn('SUMPRODUCT', formulas[TITLE]['G8'].value)
        self.assertTrue(any('ISNUMBER(D' in str(c.value) for c in formulas[TITLE]['O']))

