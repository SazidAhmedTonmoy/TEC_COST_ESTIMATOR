"""The Excel report uses the same included categories and cost types as the estimator."""
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from openpyxl import load_workbook

from conest_app import projects
from conest_app.database import connect, initialize
from conest_app.estimate_report import CATEGORIES, DETAIL, SUMMARY
from conest_app.exporter import export_estimate
from support_estimate_data import seed


class EstimateReportTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        env = patch.dict(os.environ, {
            'CONEST_DB_PATH': str(self.root / 'estimate.db'),
            'CONEST_LIGHT_PRICES_DB': str(self.root / 'lights.db'),
        })
        env.start()
        self.addCleanup(env.stop)
        initialize()
        with connect() as conn:
            self.records = seed(conn)
        self.pid = self.records['project_id']

    def workbook(self, estimate):
        path = export_estimate(estimate, self.root / 'estimate.xlsx')
        book = load_workbook(path)
        self.addCleanup(book.close)
        return book

    def test_read_only_values_top_of_category_selection_and_hidden_inputs(self):
        from conest_app import estimate_areas
        with connect() as conn:
            projects.update_project_line(conn,self.pid,self.records['second_line_id'],{'category_snapshot':"Power / LV's"})
            estimate_areas.set_breakdown_enabled(conn,self.pid,self.records['owner'],{'enabled':True,'expected_revision':projects.calculate_project(conn,self.pid)['project']['revision']})
            projects.update_project_line(conn,self.pid,self.records['line_id'],
                                         {'area_allocations':[{'area':'L1','quantity':3},{'area':'L2','quantity':4}]})
            estimate=projects.update_project(conn,self.pid,{'dc_factor':.04})
        path=export_estimate(estimate,self.root/'preview.xlsx')
        formulas=load_workbook(path)
        saved=load_workbook(path,data_only=True)
        self.addCleanup(saved.close)
        self.addCleanup(formulas.close)
        self.assertAlmostEqual(saved[SUMMARY]['B8'].value,estimate['totals']['quoted'])
        self.assertAlmostEqual(saved[SUMMARY]['J8'].value,estimate['totals']['material'])
        self.assertAlmostEqual(saved[SUMMARY]['O8'].value,estimate['totals']['labor'])
        self.assertAlmostEqual(sum(saved[SUMMARY][f'S{r}'].value for r in range(25,28)),1)
        self.assertTrue(saved[SUMMARY]['F17'].value)
        self.assertEqual(formulas[DETAIL]['G7'].data_type,'f')
        for col in ('X','Y','Z','AA','AB','AC'):
            self.assertTrue(formulas[DETAIL].column_dimensions[col].hidden,col)
        self.assertEqual(formulas.sheetnames, [SUMMARY, CATEGORIES, DETAIL, 'AREA ALLOCATIONS',
                                              'AREA SUMMARY', 'STRUCTURED BREAKDOWN'])
        self.assertEqual(formulas[DETAIL].freeze_panes, 'A6')
        register_view = formulas[CATEGORIES].sheet_view
        self.assertEqual(register_view.pane.activePane, 'bottomLeft')
        self.assertEqual({s.pane: s.activeCell for s in register_view.selection},
                         {'topRight': 'B1', 'bottomLeft': 'A8', 'bottomRight': 'B8'})
        selection, = formulas[DETAIL].sheet_view.selection
        self.assertEqual((selection.pane, selection.activeCell, str(selection.sqref)), ('bottomLeft', 'A6', 'A6'))
        self.assertEqual(formulas[DETAIL]['D3'].hyperlink.location, f"'{CATEGORIES}'!A1")
        start = 6
        for index, line in enumerate(estimate['lines']):
            register_row = 8 + index
            end = start + len(line['components'])
            self.assertEqual(saved[CATEGORIES][f'A{register_row}'].value, line['category_key'])
            self.assertTrue(formulas[CATEGORIES][f'A{register_row}'].value.startswith('=HYPERLINK('))
            target = saved[CATEGORIES][f'P{register_row}'].value
            sheet, address = target.removeprefix('#').rsplit('!', 1)
            self.assertEqual(sheet, f"'{DETAIL}'")
            banner = saved[DETAIL][address.replace('$', '')]
            self.assertEqual(banner.row, int(formulas[DETAIL].sheet_view.pane.ySplit) + 1)
            self.assertEqual(banner.value, line['category_key'])
            self.assertIn(f'P{register_row}', formulas[CATEGORIES][f'A{register_row}'].value)
            item = saved[DETAIL].cell(banner.row + 1, banner.column)
            self.assertEqual(item.value, saved[DETAIL][f'B{start}'].value.replace('\n', ' · '))
            self.assertTrue(formulas[DETAIL][item.coordinate].value.startswith('=HYPERLINK('))
            self.assertIsNone(saved[CATEGORIES][f'Z{register_row}'].value)
            self.assertEqual(saved[DETAIL][f'A{start}'].value, line['category_key'])
            self.assertAlmostEqual(saved[DETAIL][f'L{start}'].value, line['quoted_total'])
            self.assertEqual(saved[DETAIL][f'B{start+1}'].value, line['components'][0]['description'])
            self.assertFalse(formulas[DETAIL][f'D{start}'].protection.locked)
            self.assertEqual(formulas[DETAIL].row_dimensions[end].outlineLevel, 1)
            start = end + 1
        areas=saved['AREA SUMMARY']
        self.assertAlmostEqual(areas[f'E{areas.max_row}'].value,estimate['totals']['quoted'])
        for sheet in formulas:
            for cells in sheet.iter_rows():
                for cell in cells:
                    if cell.data_type=='f':
                        value=saved[sheet.title][cell.coordinate]
                        self.assertNotEqual(value.data_type,'e',f'{sheet.title}!{cell.coordinate}')
                        if value.data_type!='str':
                            self.assertIsNotNone(value.value,f'{sheet.title}!{cell.coordinate}')

    def test_every_category_opens_at_top_and_its_item_links_return_to_the_editable_rows(self):
        with connect() as conn:
            estimate = projects.calculate_project(conn, self.pid)
        original = estimate['lines'][0]
        power = "Power / LV's [A]?"
        emergency = 'Emergency & Exit Lighting'
        labels = [power, emergency, power, power.lower(), '', emergency]
        estimate['lines'] = [
            dict(original, category_key=name, category_snapshot=name, display_name=f'Item {i}',
                 components=original['components'][:i % 3])
            for i, name in enumerate(labels)
        ]
        # Put the second category across several screens and follow it from both directions.
        estimate['lines'][1]['components'] = original['components'] * 24
        path = export_estimate(estimate, self.root / 'categories.xlsx')
        with path.open('rb') as stream:
            book = load_workbook(stream, data_only=True)
        self.addCleanup(book.close)
        self.assertEqual(book.sheetnames, [SUMMARY, CATEGORIES, DETAIL])
        register, detail = book[CATEGORIES], book[DETAIL]
        # Original input is interleaved. Within each exported block, items retain their original order.
        groups = [(power, [0, 2]), (emergency, [1, 5]), (power.lower(), [3]), ('Other', [4])]
        blocks = {}
        sizes = [1 + max(1, len(line['components'])) for line in estimate['lines']]
        first_row = 6
        targets = set()
        for index, (category, items) in enumerate(groups):
            row = 8 + index
            self.assertEqual(register[f'A{row}'].value, category)
            end = first_row + sum(sizes[i] for i in items) - 1
            sheet, address = register[f'P{row}'].value[1:].rsplit('!', 1)
            self.assertEqual(sheet, f"'{DETAIL}'")
            self.assertNotIn(':', address)
            banner = detail[address.replace('$', '')]
            self.assertEqual((banner.row, banner.value), (6, category))
            self.assertNotIn(banner.column, targets)
            targets.add(banner.column)
            blocks[category] = (first_row, end)
            for item_index, i in enumerate(items, 7):
                name_cell = detail.cell(item_index, banner.column)
                self.assertEqual(name_cell.value.split(' · ')[0], f'Item {i}')
                self.assertEqual(detail.cell(item_index, banner.column + 3).value, first_row)
                self.assertEqual(detail[f'A{first_row}'].value, category)
                self.assertEqual(detail[f'B{first_row}'].value.splitlines()[0], f'Item {i}')
                self.assertEqual(detail.cell(item_index, banner.column + 2).value, detail[f'L{first_row}'].value)
                first_row += sizes[i]
        for category in (power.lower(), emergency, power, emergency):
            first_item, last_component = blocks[category]
            self.assertEqual(detail[f'A{first_item}'].value, category)
            self.assertTrue(detail[f'B{last_component}'].value)
            self.assertEqual(detail.row_dimensions[last_component].outlineLevel, 1)
            self.assertNotEqual(detail[f'A{last_component+1}'].value, category)
        self.assertGreater(blocks[emergency][1] - blocks[emergency][0], 24)
        self.assertEqual(detail[f'A{first_row}'].value, 'INCLUDED ESTIMATE TOTAL')

    def test_notes_retain_paragraphs_without_wrapping_or_inflating_rows(self):
        with connect() as conn:
            estimate = projects.calculate_project(conn, self.pid)
        original = self.workbook(estimate)[DETAIL]
        baseline = [original.row_dimensions[r].height for r in (6, 7)]
        text = "First paragraph. " * 80 + "\n\nSecond paragraph."
        estimate['lines'][0]['notes'] = text
        estimate['lines'][0]['components'][0]['notes'] = text
        detail = self.workbook(estimate)[DETAIL]
        for row, height in zip((6, 7), baseline):
            self.assertIn(text, detail[f'N{row}'].value)
            self.assertFalse(detail[f'N{row}'].alignment.wrap_text)
            self.assertEqual(detail.row_dimensions[row].height, height)
        self.assertTrue(detail['B7'].alignment.wrap_text)

    def cached_points(self, chart):
        series = chart.series[0]
        names = {point.idx: point.v for point in series.cat.strRef.strCache.pt}
        return [(names.get(point.idx, ''), point.v) for point in series.val.numRef.numCache.pt]

    def test_category_and_cost_charts_reconcile_with_estimator(self):
        with connect() as conn:
            conn.execute("UPDATE project_lines SET category_snapshot='Power', work_type_snapshot='supply_only' WHERE id=?",
                         (self.records['second_line_id'],))
            estimate = projects.update_project(conn, self.pid, {'dc_factor': .04})
        chart, mix = self.workbook(estimate)[SUMMARY]._charts
        categories = {r['category']: r['quoted'] for r in estimate['scope_summary']}
        points = self.cached_points(chart)
        self.assertEqual([name for name, _ in points], sorted(categories, key=categories.get, reverse=True))
        for name, price in points:
            self.assertAlmostEqual(price, categories[name])
        self.assertAlmostEqual(sum(value for _, value in points), estimate['totals']['quoted'])

        lighting, power = estimate['lines']
        supply = sum(c['total_material'] for c in lighting['components'] if c['is_supply_allowance'])
        self.assertGreater(power['total_material'], 0)
        self.assertAlmostEqual(power['supply_material'], power['total_material'])
        cost_types = dict(self.cached_points(mix))
        self.assertAlmostEqual(cost_types['Supply materials'], supply + power['total_material'])
        self.assertAlmostEqual(cost_types['Installation materials'], lighting['total_material'] - supply)
        self.assertAlmostEqual(cost_types['Labour'], estimate['totals']['labor'])
        self.assertAlmostEqual(sum(cost_types.values()), estimate['totals']['direct'])

        # Historical snapshots can lack the derived flag while retaining the project setting.
        estimate['project']['excluded_categories'] = '["Power"]'
        for line in estimate['lines']:
            line.pop('included_in_total')
        book = self.workbook(estimate)
        category_chart, _ = book[SUMMARY]._charts
        only_category, = self.cached_points(category_chart)
        self.assertEqual(only_category[0], 'Lighting')
        self.assertAlmostEqual(only_category[1], lighting['quoted_total'])
        flags = {row[0].value: row[15].value for row in book[DETAIL].iter_rows(min_row=6)
                 if row[15].value in (0, 1)}
        self.assertEqual(flags, {'Lighting': 1, 'Power': 0})

    def test_visible_chart_key_builder_heading_and_optional_project_notes(self):
        with connect() as conn:
            projects.update_project_line(conn, self.pid, self.records['second_line_id'], {'category_snapshot':'Power'})
            estimate = projects.calculate_project(conn, self.pid)
        estimate['project'].update(builders=['ABC Construction', 'Building Guild'],
                                   scope_of_work='Scope unique to the project brief', notes='Allow for staged access.')
        summary = self.workbook(estimate)[SUMMARY]
        self.assertEqual(summary['B4'].value, 'Builders')
        self.assertEqual(summary['D4'].value, 'ABC Construction  ·  Building Guild')
        self.assertTrue(summary['D4'].font.bold)
        self.assertGreater(summary['D4'].font.sz, summary['B5'].font.sz)
        texts = [cell.value for row in summary for cell in row if cell.data_type == 's']
        self.assertNotIn('Scope of work', texts)
        self.assertNotIn(estimate['project']['scope_of_work'], texts)
        self.assertIn('Allow for staged access.', texts)
        series = summary._charts[0].series[0]
        self.assertEqual(series.cat.strRef.f, "'Estimate Summary'!$B$17:$B$18")
        self.assertEqual(series.val.numRef.f, "'Estimate Summary'!$J$17:$J$18")
        for i in range(2):
            row = 17+i
            self.assertIn(f"'Category Breakdown'!X{8+i}", summary[f'B{row}'].value)
            self.assertEqual(summary[f'J{row}'].value, f"='Category Breakdown'!Y{8+i}")
            self.assertIn('$#,##0.00', summary[f'J{row}'].number_format)
            self.assertFalse(summary.row_dimensions[row].hidden)
        self.assertFalse(summary.column_dimensions['B'].hidden)
        self.assertFalse(summary.column_dimensions['J'].hidden)
        self.assertEqual(summary['B16'].value, 'Category')
        self.assertEqual(summary['J16'].value, 'Quoted price')

        estimate['project'].pop('builders')
        estimate['project']['client'] = 'Legacy Builder, Pty Ltd'
        legacy = self.workbook(estimate)[SUMMARY]
        self.assertEqual(legacy['B4'].value, 'Builder')
        self.assertEqual(legacy['D4'].value, 'Legacy Builder, Pty Ltd')
        estimate['project']['client'] = ''
        self.assertIsNone(self.workbook(estimate)[SUMMARY]['D4'].value)

    def test_only_recorded_cost_types_are_labelled(self):
        with connect() as conn:
            conn.execute("UPDATE project_lines SET supply_unit_cost_override=NULL WHERE project_id=?", (self.pid,))
            conn.execute("UPDATE project_line_components SET unit_material=0 WHERE project_line_id IN "
                         "(SELECT id FROM project_lines WHERE project_id=?)", (self.pid,))
            estimate = projects.calculate_project(conn, self.pid)
        summary = self.workbook(estimate)[SUMMARY]
        _, mix = summary._charts
        labels = [label for label, _ in self.cached_points(mix) if label]
        self.assertEqual(labels, ['Labour'])
        self.assertAlmostEqual(dict(self.cached_points(mix))['Labour'], estimate['totals']['labor'])

    def test_empty_and_optional_only_estimates_have_no_invented_chart_values(self):
        with connect() as conn:
            only_optional = projects.calculate_project(conn, self.pid)
            only_optional['project']['excluded_categories'] = '["Lighting"]'
            for line in only_optional['lines']:
                line['included_in_total'] = False
            empty = projects.create_project(conn, {'name': 'Unpriced'})
        for estimate in (empty, only_optional):
            with self.subTest(name=estimate['project']['name']):
                summary = self.workbook(estimate)[SUMMARY]
                self.assertEqual(summary._charts, [])
                self.assertIn('No included costs to chart.', summary['B11'].value)
                self.assertTrue(summary['E10'].value.startswith("='Estimate Detail'!"))
