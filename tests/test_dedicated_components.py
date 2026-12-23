"""Regression checks for shared catalogue prices and independent estimate snapshots."""
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from openpyxl import Workbook
import support_http
from conest_app import auto_upgrade, database, estimate_options, import_preview, projects, read_cache
from conest_app.accounts import AccessError
from conest_app.catalog import (create_manual_catalog_item, get_catalog_item, search_catalog,
                                update_manual_catalog_item)
from conest_app.database import connect, database_path
from conest_app.dedicated_components import list_components, save_component
from conest_app.importer import import_workbook


CABLE = '450/750V TPS FLAT CU CABLE 2C&E'
SHORT = '2C&E-2.5mm'


def cable(price, **fields):
    return {'description': CABLE, 'size': '2.5mm', 'uom': 'M',
            'quantity_per_unit': 3, 'unit_material': price, 'material_factor': 1.2,
            'unit_hours': .25, 'labor_factor': 2, 'notes': 'Branch circuit', **fields}


def library(db):
    return {item['short_name']: item for item in list_components(db)}


def set_rate(db, price):
    entry = library(db)[SHORT]
    return save_component(db, {**entry, 'unit_material': price}, entry['id'])


class DedicatedComponentsTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        env = patch.dict(os.environ, {'CONEST_DB_PATH': str(Path(temp.name) / 'test.db'),
                                      'CONEST_LIGHT_PRICES_DB': str(Path(temp.name) / 'none.db')})
        env.start()
        self.addCleanup(env.stop)

    def test_upgrade_links_existing_rows_without_repricing_an_estimate_or_different_sizes(self):
        with connect() as db:
            # Recreate the schema 44 detail table in this disposable database.
            # This avoids needing SQLite DROP COLUMN on older deployment hosts.
            prices = [1.25, 1.25, 8, 0, 12]
            ids = [create_manual_catalog_item(db, {
                'name': f'Legacy outlet {i}', 'category_override': 'Power',
                'components': [cable(price, dedicated_component_id=None, size='1.5mm' if i == 4 else '2.5mm')],
            })['id'] for i, price in enumerate(prices)]
            pid = projects.create_project(db, {'name': 'Existing quote'})['project']['id']
            before = projects.add_catalog_line(db, pid, ids[2], 5)
            db.execute('CREATE TEMP TABLE legacy_parts AS SELECT * FROM catalog_components')
            db.execute('DROP TABLE catalog_components')
            db.execute('DROP TABLE dedicated_components')
            db.executescript(database.SCHEMA)
            database._ensure_manual_pricing_columns(db)
            estimate_options.initialize_options(db)
            read_cache.initialize_catalog_generation(db)
            fields = ','.join(row[1] for row in db.execute('PRAGMA table_info(catalog_components)'))
            db.execute(f'INSERT INTO catalog_components ({fields}) SELECT {fields} FROM legacy_parts')
            db.execute('UPDATE schema_version SET version=44')
            db.execute('DELETE FROM app_migrations WHERE name=?', (auto_upgrade.MIGRATION_KEY,))
        auto_upgrade._ready.pop(str(database_path()), None)
        with connect() as db:
            self.assertEqual(db.execute('SELECT version FROM schema_version').fetchone()[0],
                             auto_upgrade.CURRENT_SCHEMA)
            entries = library(db)
            self.assertEqual(set(entries), {'2C Dali- 1mm', SHORT, 'Cable Ties-188mm', 'MUSHROOM HEAD'})
            self.assertIsNone(entries['MUSHROOM HEAD']['unit_material'])
            entry = entries[SHORT]
            self.assertEqual((entry['unit_material'], entry['row_count'], entry['catalog_count']),
                             (1.25, 4, 4))
            for item_id in ids[:-1]:
                item = get_catalog_item(db, item_id)
                self.assertEqual(item['components'][0]['dedicated_component_id'], entry['id'])
                self.assertAlmostEqual(item['unit_material'], 3 * 1.25 * 1.2)
            self.assertEqual(projects.calculate_project(db, pid)['totals'], before['totals'])
            different = get_catalog_item(db, ids[-1])['components'][0]
            self.assertIsNone(different['dedicated_component_id'])
            self.assertEqual(different['unit_material'], 12)
            self.assertEqual(db.execute('PRAGMA foreign_key_check').fetchall(), [])
            set_rate(db, 2.75)
            saved = library(db)
        auto_upgrade._ready.pop(str(database_path()), None)
        with connect() as db:
            self.assertEqual(library(db), saved)

    def test_reprice_all_links_invalidate_search_and_preserve_saved_estimate(self):
        with connect() as db:
            first = create_manual_catalog_item(db, {'name': 'Circuit alpha', 'category_override': 'Power',
                                                    'components': [cable(1.5)]})
            entry = library(db)[SHORT]
            self.assertEqual(entry['unit_material'], 1.5)
            duplicate = cable(99, dedicated_component_id=entry['id'])
            second = create_manual_catalog_item(db, {'name': 'Circuit beta',
                                                     'components': [duplicate, duplicate]})
            self.assertAlmostEqual(second['unit_material'], 2 * 3 * 1.2 * 1.5)
            pid = projects.create_project(db, {'name': 'Quoted'})['project']['id']
            before = projects.add_catalog_line(db, pid, first['id'], 4)
        with connect() as reader:
            reader.execute('BEGIN')
            initial = search_catalog(reader, 'circuit')
            self.assertEqual(len(initial), 2)
            with connect() as db:
                response = set_rate(db, 2.375)
                self.assertEqual(response['affected_catalogs'], 2)
                self.assertEqual(response['component']['row_count'], 3)
            self.assertEqual(search_catalog(reader, 'circuit'), initial)
        with connect() as db:
            db.execute('BEGIN')
            refreshed = search_catalog(db, 'circuit')
            self.assertEqual(len(refreshed), 2)
            for row in refreshed:
                item = get_catalog_item(db, row['id'])
                parts = item['components']
                self.assertAlmostEqual(row['unit_material'], len(parts) * 3 * 1.2 * 2.375)
                self.assertAlmostEqual(item['unit_material'], row['unit_material'])
                self.assertAlmostEqual(item['unit_hours'], len(parts) * 3 * .25 * 2)
                for part in parts:
                    self.assertEqual(part['notes'], 'Branch circuit')
                    self.assertEqual(part['unit_material'], 2.375)
            self.assertEqual(projects.calculate_project(db, pid)['totals'], before['totals'])
            updated = projects.add_catalog_line(db, pid, first['id'], 4)
            self.assertEqual([line['components'][0]['unit_material'] for line in updated['lines']],
                             [1.5, 2.375])

    def test_unlink_stays_local_and_installation_only_never_acquires_material(self):
        with connect() as db:
            entry = set_rate(db, 2)['component']
            item = create_manual_catalog_item(db, {'name': 'Mixed', 'components': [cable(5), cable(8)]})
            detached = dict(item['components'][0], dedicated_component_id=None, unit_material=7)
            update_manual_catalog_item(db, item['id'], {'components': [detached, item['components'][1]]})
            update_manual_catalog_item(db, item['id'], {'name': 'Revised'})
            install = create_manual_catalog_item(db, {'name': 'Install', 'work_type': 'installation_only',
                                                       'components': [cable(0)]})
            set_rate(db, 4)
            parts = get_catalog_item(db, item['id'])['components']
            self.assertEqual([(p['dedicated_component_id'], p['unit_material']) for p in parts],
                             [(None, 7), (entry['id'], 4)])
            self.assertEqual(get_catalog_item(db, install['id'])['unit_material'], 0)
            self.assertEqual(library(db)[SHORT]['row_count'], 1)

    def test_pending_link_survives_rename_and_adopts_first_library_price(self):
        with connect() as db:
            item = create_manual_catalog_item(db, {'name': 'Provisional', 'components': [cable(0)]})
            entry = library(db)[SHORT]
            self.assertIsNone(entry['unit_material'])
            self.assertTrue(item['components'][0]['dedicated_pending'])
            self.assertEqual(item['components'][0]['dedicated_component_id'], entry['id'])
            update_manual_catalog_item(db, item['id'], {'name': 'Revised'})
            saved = set_rate(db, 1.23456)
            self.assertEqual(saved['affected_catalogs'], 1)
            revised = get_catalog_item(db, item['id'])
            self.assertFalse(revised['components'][0]['dedicated_pending'])
            self.assertAlmostEqual(revised['unit_material'], 3 * 1.2 * 1.23456)

    def test_reject_unknown_link_incompatible_units_and_installation_only(self):
        with connect() as db:
            entry = set_rate(db, 2)['component']
            linked = cable(0, dedicated_component_id=entry['id'])
            for row, work in [
                (dict(linked, dedicated_component_id=999999), 'assembly'),
                (dict(linked, dedicated_component_id=True), 'assembly'),
                (dict(linked, uom='EA'), 'assembly'),
                (dict(linked, uom='ROLL'), 'assembly'),
                (linked, 'installation_only'),
            ]:
                with self.subTest(row=row, work=work), self.assertRaises(ValueError):
                    create_manual_catalog_item(db, {'name': 'Rejected', 'work_type': work, 'components': [row]})
            self.assertEqual(library(db)[SHORT]['row_count'], 0)
            self.assertEqual(search_catalog(db, 'Rejected'), [])

    def test_edit_and_add_uses_latest_price_for_link_and_preserves_project_fitting(self):
        with connect() as db:
            entry = set_rate(db, 2.5)['component']
            pid = projects.create_project(db, {'name': 'Fitout'})['project']['id']
            result = projects.save_manual_estimate_item(db, pid, {
                'save_mode': 'new', 'quantity': 2, 'item': {
                    'name': 'Lighting outlet', 'category_override': 'Lighting',
                    'components': [
                        {'description': 'Fitting', 'quantity_per_unit': 1, 'unit_material': 120},
                        cable(3.5, dedicated_component_id=entry['id']),
                    ],
                },
            })
            parts = result['item']['components']
            self.assertEqual([p['unit_material'] for p in parts], [0, 2.5])
            self.assertEqual(parts[1]['dedicated_component_id'], entry['id'])
            snapshot = result['lines'][0]['components']
            self.assertEqual([p['unit_material'] for p in snapshot], [120, 2.5])

    def test_new_component_backfills_compatible_rows_and_respects_an_explicit_zero(self):
        with connect() as db:
            conduit = {'description': 'Grey PVC conduit', 'size': '25 mm', 'uom': 'M',
                       'quantity_per_unit': 5, 'unit_material': 2.1}
            item = create_manual_catalog_item(db, {
                'name': 'Conduit run', 'components': [
                    conduit, dict(conduit, uom='ROLL'), dict(conduit, dedicated_component_id=None),
                ],
            })
            saved = save_component(db, {**conduit, 'short_name': 'MD25', 'unit_material': 0})
            self.assertEqual(saved['affected_catalogs'], 1)
            parts = get_catalog_item(db, item['id'])['components']
            self.assertEqual([p['unit_material'] for p in parts], [0, 2.1, 2.1])
            new = create_manual_catalog_item(db, {'name': 'Extension', 'components': [conduit]})
            self.assertEqual(new['unit_material'], 0)
            self.assertEqual(library(db)['MD25']['catalog_count'], 2)

    @staticmethod
    def master_workbook():
        path = database_path().parent / 'master.xlsx'
        book = Workbook()
        sheet = book.active
        for col, label in {1: 'Phase', 2: 'Category', 4: 'Unit', 6: 'Take Off Qty',
                           8: 'Special Materials Suppliers', 14: 'Item ID'}.items():
            sheet.cell(4, col, label)
        sheet.append(['Power', 'Outlets', '', 'EA', 'Imported outlet', 2])
        sheet.append(['', '', '2.5 mm', 'M', CABLE, None, 6, 9])
        book.save(path)
        book.close()
        return path

    def test_excel_import_uses_central_price_and_keeps_original_source_total(self):
        with connect() as db:
            entry = set_rate(db, 1.25)['component']
        path = self.master_workbook()
        self.assertEqual(import_workbook(path)['catalog_items_created'], 1)
        self.assertEqual(import_workbook(path)['catalog_items_created'], 0)
        with connect() as db:
            item_id = search_catalog(db, 'Imported outlet')[0]['id']
            item = get_catalog_item(db, item_id)
            self.assertEqual(item['components'][0]['dedicated_component_id'], entry['id'])
            self.assertEqual(item['unit_material'], 3 * 1.25)
            set_rate(db, 2.5)
            updated = get_catalog_item(db, item_id)
            self.assertEqual(updated['unit_material'], 3 * 2.5)
            self.assertEqual(updated['occurrences'][0]['source_material_total'], 6 * 9)

    def test_first_workbook_is_priced_consistently_across_assemblies(self):
        from openpyxl import load_workbook
        with connect() as db:
            user = dict(db.execute("SELECT id FROM users WHERE role='admin' LIMIT 1").fetchone())
        path = self.master_workbook()
        book = load_workbook(path)
        for label in ['Second outlet', 'Third outlet']:
            book.active.append(['Power', 'Outlets', '', 'EA', label, 2])
            book.active.append(['', '', '2.5mm', 'M', CABLE, None, 6, 1.75])
        book.save(path)
        book.close()
        preview = import_preview.build_preview(path, path.name, user)
        self.assertEqual([r['after']['material'] for r in preview['rows']], [5.25] * 3)
        with connect() as db:
            self.assertIsNone(library(db)[SHORT]['unit_material'])
        # Selecting only the high-priced exception must not silently change the preview.
        with self.assertRaises(AccessError):
            import_preview.commit_preview(preview['token'], user, {'selected': [1]}, lambda db: None)
        with connect() as db:
            self.assertIsNone(library(db)[SHORT]['unit_material'])
        import_preview.commit_preview(preview['token'], user, {'selected': [1, 2, 3]}, lambda db: None)
        with connect() as db:
            self.assertEqual(library(db)[SHORT]['unit_material'], 1.75)
            self.assertEqual([r['unit_material'] for r in search_catalog(db, 'outlet')], [5.25] * 3)

    def test_preview_uses_resolved_cost_and_requires_review_after_price_change(self):
        with connect() as db:
            set_rate(db, 1.25)
            user = dict(db.execute("SELECT id FROM users WHERE role='admin' LIMIT 1").fetchone())
        path = self.master_workbook()
        first = import_preview.build_preview(path, path.name, user)
        self.assertEqual(first['rows'][0]['after']['material'], 3 * 1.25)
        with connect() as db:
            self.assertEqual(library(db)[SHORT]['row_count'], 0)
            set_rate(db, 2.5)
        with self.assertRaises(AccessError) as error:
            import_preview.commit_preview(first['token'], user, {'selected': [1]}, lambda db: None)
        self.assertEqual(error.exception.status, 409)
        current = import_preview.build_preview(path, path.name, user)
        self.assertEqual(current['rows'][0]['after']['material'], 3 * 2.5)
        report = import_preview.commit_preview(current['token'], user, {'selected': [1]}, lambda db: None)
        self.assertEqual(report['catalog_items_created'], 1)
        again = import_preview.build_preview(path, path.name, user)
        self.assertEqual(again['rows'][0]['status'], 'duplicate')
        with connect() as db:
            self.assertEqual(library(db)[SHORT]['row_count'], 1)
            self.assertEqual(search_catalog(db, 'Imported outlet')[0]['unit_material'], 3 * 2.5)


class DedicatedComponentsHTTPTests(unittest.TestCase):
    tearDown = support_http.HttpPatchTests.tearDown
    request = support_http.HttpPatchTests.request

    def setUp(self):
        # The health check normally records a path for the deployment cron job.
        with patch('conest_app.backups.register_runtime'):
            support_http.HttpPatchTests.setUp(self)

    def test_authenticated_library_and_conflicting_edits(self):
        path = '/api/dedicated-components'
        new = {'short_name': 'MD25', 'description': 'Grey PVC conduit', 'size': '25 mm',
               'uom': 'M', 'unit_material': 2.125}
        self.assertEqual(self.request('POST', path, new, csrf=False)[0], 403)
        status, result = self.request('POST', path, new)
        self.assertEqual(status, 201, result)
        entry = result['component']
        edit = f"{path}/{entry['id']}"
        for invalid in [-1, True, 'nan', 'inf']:
            with self.subTest(price=invalid):
                self.assertEqual(self.request('POST', edit, {**entry, 'unit_material': invalid})[0], 400)
        status, saved = self.request('POST', edit, {**entry, 'unit_material': 3.75})
        self.assertEqual(status, 200, saved)
        self.assertEqual(self.request('POST', edit, entry)[0], 400)
        status, listed = self.request('GET', path)
        self.assertEqual(status, 200, listed)
        conduit = next(e for e in listed['components'] if e['id'] == entry['id'])
        self.assertEqual(conduit['unit_material'], 3.75)
        self.assertGreater(conduit['version'], entry['version'])
        self.cookie = ''
        self.assertEqual(self.request('GET', path)[0], 401)
        self.assertEqual(self.request('POST', edit, saved['component'])[0], 401)
