"""Estimate pricing, transfers and workbook connections for the D&C allowance."""
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from openpyxl import load_workbook
from conest_app import estimate_tools, productivity, project_json, projects
from conest_app.database import connect, initialize, update_settings
from conest_app.exporter import export_estimate, export_project
from conest_app.estimate_report import SUMMARY, CATEGORIES, DETAIL
from support_estimate_data import seed


class DesignAndConstructFactorTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        env = patch.dict(os.environ, {'CONEST_DB_PATH': str(self.root/'estimate.db'),
                                      'CONEST_LIGHT_PRICES_DB': str(self.root/'lights.db')})
        env.start()
        self.addCleanup(env.stop)
        initialize()
        with connect() as db:
            self.data = seed(db)
        self.pid = self.data['project_id']
        self.user = self.data['owner']

    def test_pricing_defaults_exemptions_optional_and_transfer(self):
        with connect() as db:
            self.assertEqual(projects.calculate_project(db,self.pid)['project']['dc_factor'],0)
            update_settings(db,{'default_dc_factor':.08})
            self.assertEqual(projects.create_project(db,{'name':'Next bid'})['project']['dc_factor'],.08)
            projects.update_project_line(db,self.pid,self.data['line_id'],{'exclude_final_markup':True})
            projects.update_project_line(db,self.pid,self.data['second_line_id'],{'category_snapshot':'Power'})
            before = projects.calculate_project(db,self.pid)
            estimate_tools.set_section_inclusion(db,self.pid,self.user,{'category':'Power','included':False,
                                                        'expected_revision':before['project']['revision']})
            before = projects.calculate_project(db,self.pid)
            after = projects.update_project(db,self.pid,{'dc_factor':.03})
            self.assertAlmostEqual(after['totals']['dc_amount'],before['totals']['quoted']*.03)
            self.assertAlmostEqual(after['totals']['quoted'],before['totals']['quoted']*1.03)
            for key in ('material','hours','labor','overhead','direct'):
                self.assertAlmostEqual(after['totals'][key],before['totals'][key])
            for a,b in zip(after['lines'],before['lines']):
                self.assertAlmostEqual(a['quoted_total'],b['quoted_total']*1.03)
            self.assertFalse(after['lines'][1]['included_in_total'])
            self.assertEqual(projects.project_totals(db,self.pid)['quoted'],after['totals']['quoted'])
            copy=estimate_tools.copy_project(db,self.pid,self.user,{'name':'Copy'})
            self.assertEqual(projects.calculate_project(db,copy)['project']['dc_factor'],.03)
            package=project_json.export_json(db,self.pid,self.user)
            self.assertEqual(package['project']['dc_factor'],.03)
            self.assertEqual(package['totals']['dc_amount'],after['totals']['dc_amount'])
            self.assertEqual(package['totals']['optional_quoted'],after['lines'][1]['quoted_total'])
            package['totals']['quoted'] = 0  # Imports use the rates and quantities in the file.
            restored=projects.calculate_project(db,project_json.import_json(db,package,self.user))
            self.assertAlmostEqual(restored['totals']['quoted'],after['totals']['quoted'])
            del package['project']['dc_factor']
            legacy=projects.calculate_project(db,project_json.import_json(db,package,self.user))
            self.assertEqual(legacy['project']['dc_factor'],0)
            self.assertAlmostEqual(legacy['totals']['quoted'],before['totals']['quoted'])
            for invalid in (-.01, float('nan'),float('inf'),True,'invalid'):
                with self.assertRaises(ValueError):
                    projects.update_project(db,self.pid,{'dc_factor':invalid})

    def test_estimate_sheets_connected_inputs_and_historical_snapshot(self):
        with connect() as db:
            projects.update_project(db,self.pid,{'dc_factor':.05,'labor_rate':125})
            current=export_project(db,self.pid,self.root/'current.xlsx')
            old=productivity.revision_snapshot(db,self.pid,self.data['revision_id'],self.user)
            old['project'].pop('dc_factor',None)
            archive=export_estimate(old,self.root/'archived.xlsx')
        for path,dc,rate in [(current,.05,125),(archive,0,90)]:
            book=load_workbook(path)
            try:
                self.assertEqual(book.sheetnames,[SUMMARY,CATEGORIES,DETAIL])
                summary,categories,detail=book.worksheets
                self.assertEqual(summary['F36'].value,dc)
                self.assertEqual(summary['F33'].value,rate)
                self.assertIn('*F36',summary['P34'].value)
                self.assertEqual(summary['B38'].hyperlink.location,"'Category Breakdown'!A1")
                self.assertIn('HYPERLINK',categories['A8'].value)
                self.assertIn("'Estimate Detail'!AD",categories['Q8'].value)
                self.assertIn("'Estimate Summary'!$F$36",detail['L7'].value)
                self.assertNotIn('Power and lighting refurbishment',[c.value for c in summary['B']])
                self.assertEqual(len(summary._charts),2)
                self.assertEqual([c.__class__.__name__ for c in summary._charts],['BarChart','DoughnutChart'])
                self.assertIn("'Estimate Summary'!$J$17",summary._charts[0].series[0].val.numRef.f)
                self.assertIn("'Estimate Summary'!",summary._charts[1].series[0].val.numRef.f)
            finally:
                book.close()
