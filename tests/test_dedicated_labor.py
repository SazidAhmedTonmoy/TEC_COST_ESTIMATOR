"""Shared labour defaults, opt-in updates and catalogue description lookup."""
import unittest
from urllib.parse import urlencode

from openpyxl import load_workbook
import test_dedicated_components as fixtures
from conest_app import auto_upgrade, import_preview, projects
from conest_app.catalog import create_manual_catalog_item, get_catalog_item, search_catalog, update_manual_catalog_item
from conest_app.database import connect, database_path
from conest_app.dedicated_components import save_component


PRODUCT = {'short_name': 'MD25', 'description': 'Grey PVC conduit', 'size': '25mm',
           'uom': 'M', 'unit_material': 2.125}
HOURS = {'labor_pricing': 'hours', 'unit_hours': .125, 'unit_labor_price': 0}
FIXED = {'labor_pricing': 'fixed', 'unit_hours': 0, 'unit_labor_price': 3.75}
NO_LABOR = {**HOURS, 'unit_hours': 0}
LIBRARY = '/api/dedicated-components'


def detail(**fields):
    return {'description': PRODUCT['description'], 'size': PRODUCT['size'], 'uom': PRODUCT['uom'],
            'quantity_per_unit': 3, 'unit_material': 90, 'material_factor': 1.5,
            'labor_factor': 2, 'notes': 'Retain row allowances', **fields}


def catalog(db, label, *components, work_type='assembly'):
    return create_manual_catalog_item(db, {'name': label, 'category_override': 'Power',
                                           'work_type': work_type, 'components': list(components)})


def labor(row):
    return {key: row[key] for key in HOURS}


def edit(db, entry, **fields):
    return save_component(db, {'version': entry['version'], 'unit_material': entry['unit_material'],
                               **fields}, entry['id'])['component']


class DedicatedLaborTests(unittest.TestCase):
    setUp = fixtures.DedicatedComponentsTests.setUp

    def test_upgrade_derives_common_labour_without_changing_existing_costs(self):
        with connect() as db:
            entry = save_component(db, PRODUCT)['component']
            link = {'dedicated_component_id': entry['id'], 'use_dedicated_labor': False}
            rows = [FIXED, FIXED, HOURS, NO_LABOR]
            mixed = catalog(db, 'Legacy rates', *(detail(**link, **values) for values in rows))
            # Including these supply-only rows in the vote would make zero the winner.
            catalog(db, 'Supply', *(detail(**link, **NO_LABOR) for _ in range(3)), work_type='supply_only')
            catalog(db, 'Zero allowance', *(fixtures.cable(1, **values) for values in
                                           (NO_LABOR, NO_LABOR, HOURS)))
            pid = projects.create_project(db, {'name': 'Saved estimate'})['project']['id']
            before = projects.add_catalog_line(db, pid, mixed['id'], 3)
            # Recreate the previous table in this private fixture, preserving IDs
            # and foreign key references without relying on SQLite DROP COLUMN.
            db.commit()
            db.executescript("""
                PRAGMA foreign_keys=OFF;
                CREATE TABLE components_v45(
                    id INTEGER PRIMARY KEY AUTOINCREMENT, short_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
                    description TEXT NOT NULL, size TEXT NOT NULL, uom TEXT NOT NULL,
                    unit_material REAL CHECK(unit_material IS NULL OR unit_material >= 0),
                    price_source TEXT NOT NULL DEFAULT 'unset', is_seed INTEGER NOT NULL DEFAULT 0,
                    version INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL);
                INSERT INTO components_v45 SELECT id,short_name,description,size,uom,unit_material,
                    price_source,is_seed,version,updated_at FROM dedicated_components;
                DROP TABLE dedicated_components;
                ALTER TABLE components_v45 RENAME TO dedicated_components;
                PRAGMA foreign_keys=ON;
                UPDATE schema_version SET version=45;
            """)
            db.execute('DELETE FROM app_migrations WHERE name=?', (auto_upgrade.MIGRATION_KEY,))
        auto_upgrade._ready.pop(str(database_path()), None)
        with connect() as db:
            self.assertEqual(db.execute('SELECT version FROM schema_version').fetchone()[0],
                             auto_upgrade.CURRENT_SCHEMA)
            self.assertEqual(db.execute('PRAGMA foreign_key_check').fetchall(), [])
            entries = fixtures.library(db)
            self.assertEqual(entries['MD25']['id'], entry['id'])
            self.assertEqual(labor(entries['MD25']), FIXED)
            self.assertEqual(entries['MD25']['labor_source'], 'catalog')
            self.assertEqual(labor(entries[fixtures.SHORT]), NO_LABOR)
            self.assertEqual(entries[fixtures.SHORT]['labor_source'], 'catalog')
            self.assertEqual(entries['MUSHROOM HEAD']['labor_source'], 'unset')
            after = get_catalog_item(db, mixed['id'])
            self.assertEqual([labor(row) for row in after['components']], rows)
            self.assertEqual(projects.calculate_project(db, pid)['totals'], before['totals'])
            edit(db, entries['MD25'], **HOURS)
        auto_upgrade._ready.pop(str(database_path()), None)
        with connect() as db:
            self.assertEqual(labor(fixtures.library(db)['MD25']), HOURS)

    def test_new_library_entry_applies_to_matches_only(self):
        with connect() as db:
            existing = catalog(db, 'Conduit build', detail(**HOURS), detail(size='32mm', **HOURS),
                               detail(dedicated_component_id=None, **HOURS))
            supply = catalog(db, 'Supply only', detail(**NO_LABOR), work_type='supply_only')
            install = catalog(db, 'Install only', detail(unit_material=0, **HOURS), work_type='installation_only')
            entry = save_component(db, {**PRODUCT, **FIXED, 'apply_labor': True})['component']
            self.assertEqual(entry['labor_source'], 'manual')
            rows = get_catalog_item(db, existing['id'])['components']
            self.assertEqual([labor(row) for row in rows], [FIXED, HOURS, HOURS])
            self.assertEqual([row['unit_material'] for row in rows], [2.125, 90, 90])
            self.assertEqual(rows[0]['dedicated_component_id'], entry['id'])
            supply_row = get_catalog_item(db, supply['id'])['components'][0]
            self.assertEqual(supply_row['unit_material'], 2.125)
            self.assertEqual(labor(supply_row), NO_LABOR)
            install_row = get_catalog_item(db, install['id'])['components'][0]
            self.assertEqual(install_row['unit_material'], 0)
            self.assertEqual(labor(install_row), HOURS)

    def test_creating_entry_preserves_existing_labour_by_default(self):
        with connect() as db:
            old = catalog(db, 'Existing run', detail(**HOURS))
            entry = save_component(db, {**PRODUCT, **FIXED})['component']
            saved = get_catalog_item(db, old['id'])['components'][0]
            self.assertEqual(saved['dedicated_component_id'], entry['id'])
            self.assertEqual((saved['unit_material'], labor(saved)), (2.125, HOURS))
            new = catalog(db, 'New run', detail(dedicated_component_id=entry['id']))
            self.assertEqual(labor(new['components'][0]), FIXED)

    def test_workbook_derives_one_default_and_preserves_each_imported_allowance(self):
        with connect() as db:
            user = dict(db.execute("SELECT id FROM users WHERE role='admin' LIMIT 1").fetchone())
        path = fixtures.DedicatedComponentsTests.master_workbook()
        book = load_workbook(path)
        book.active.cell(6, 10, .5)
        for name in ['Second outlet', 'Third outlet']:
            book.active.append(['Power', 'Outlets', '', 'EA', name, 2])
            book.active.append(['', '', '2.5mm', 'M', fixtures.CABLE, None, 6, 9, None, .125])
        book.save(path)
        book.close()
        preview = import_preview.build_preview(path, path.name, user)
        self.assertEqual([row['after']['hours'] for row in preview['rows']], [1.5, .375, .375])
        with connect() as db:
            self.assertEqual(fixtures.library(db)[fixtures.SHORT]['labor_source'], 'unset')
        import_preview.commit_preview(preview['token'], user, {'selected': [1, 2, 3]}, lambda db: None)
        with connect() as db:
            entry = fixtures.library(db)[fixtures.SHORT]
            self.assertEqual((entry['labor_source'], labor(entry)), ('catalog', HOURS))
            self.assertEqual(sorted(row['unit_hours'] for row in search_catalog(db, 'outlet')),
                             [.375, .375, 1.5])

    def test_selection_uses_library_labour_but_keeps_saved_local_allowances(self):
        with connect() as db:
            entry = save_component(db, {**PRODUCT, **HOURS})['component']
            selected = detail(dedicated_component_id=entry['id'], **FIXED)
            local = dict(selected, use_dedicated_labor=False)
            item = catalog(db, 'Conduit line', selected, local)
            first, second = item['components']
            self.assertEqual((labor(first), labor(second)), (HOURS, FIXED))
            self.assertEqual([first['unit_material'], second['unit_material']], [2.125, 2.125])
            self.assertEqual(item['unit_hours'], 3 * 2 * .125)
            self.assertEqual(item['unit_labor_price'], 3 * 2 * 3.75)
            renamed = update_manual_catalog_item(db, item['id'], {'name': 'Renamed conduit'})
            self.assertEqual([labor(row) for row in renamed['components']], [HOURS, FIXED])
            supply = catalog(db, 'Supply', detail(dedicated_component_id=entry['id']), work_type='supply_only')
            self.assertEqual(labor(supply['components'][0]), NO_LABOR)
            pid = projects.create_project(db, {'name': 'Saved estimate'})['project']['id']
            result = projects.save_manual_estimate_item(db, pid, {
                'save_mode': 'new', 'quantity': 2, 'item': {
                    'name': 'Conduit kit', 'category_override': 'Power', 'components': [selected, local]}})
            for saved in [result['item'], result['lines'][0]]:
                self.assertEqual([labor(row) for row in saved['components']], [HOURS, FIXED])

    def test_price_updates_always_sync_but_labour_requires_opt_in(self):
        with connect() as db:
            entry = save_component(db, {**PRODUCT, **HOURS})['component']
            linked = detail(dedicated_component_id=entry['id'])
            item = catalog(db, 'Service run', linked)
            supply = catalog(db, 'Material only', linked, work_type='supply_only')
            pid = projects.create_project(db, {'name': 'Prior offer'})['project']['id']
            quoted = projects.add_catalog_line(db, pid, item['id'], 4)
            # A legacy price-only client omits all labour fields.
            updated = edit(db, entry, unit_material=4)
            self.assertEqual(labor(updated), HOURS)
            updated = edit(db, updated, **FIXED)
            self.assertEqual(labor(updated), FIXED)
            saved = get_catalog_item(db, item['id'])['components'][0]
            self.assertEqual((saved['unit_material'], labor(saved)), (4, HOURS))
            self.assertEqual(labor(catalog(db, 'New kit', linked)['components'][0]), FIXED)
        with connect() as reader:
            reader.execute('BEGIN')
            self.assertEqual(search_catalog(reader, 'Service run')[0]['unit_hours'], .75)
        with connect() as db:
            # Applying an unchanged default must still reach the old links.
            updated = edit(db, updated, apply_labor=True, **FIXED)
        with connect() as db:
            db.execute('BEGIN')
            current = search_catalog(db, 'Service run')[0]
            self.assertEqual(current['unit_hours'], 0)
            self.assertEqual(current['unit_labor_price'], 3 * 2 * 3.75)
            row = get_catalog_item(db, item['id'])['components'][0]
            self.assertEqual(labor(row), FIXED)
            self.assertEqual((row['quantity_per_unit'], row['material_factor'], row['labor_factor']), (3, 1.5, 2))
            self.assertEqual(row['notes'], 'Retain row allowances')
            supply_row = get_catalog_item(db, supply['id'])['components'][0]
            self.assertEqual((supply_row['unit_material'], labor(supply_row)), (4, NO_LABOR))
            self.assertEqual(projects.calculate_project(db, pid)['totals'], quoted['totals'])
            fresh = projects.add_catalog_line(db, pid, item['id'], 4)
            self.assertEqual([labor(line['components'][0]) for line in fresh['lines']], [HOURS, FIXED])
            edit(db, updated, apply_labor=True, **NO_LABOR)
            self.assertEqual(labor(get_catalog_item(db, item['id'])['components'][0]), NO_LABOR)


class DedicatedLaborHTTPTests(unittest.TestCase):
    setUp = fixtures.DedicatedComponentsHTTPTests.setUp
    tearDown = fixtures.DedicatedComponentsHTTPTests.tearDown
    request = fixtures.DedicatedComponentsHTTPTests.request

    def test_invalid_rates_cannot_change_saved_price_or_labour(self):
        status, result = self.request('POST', LIBRARY, {**PRODUCT, **HOURS})
        self.assertEqual(status, 201, result)
        saved = result['component']
        path = f"{LIBRARY}/{saved['id']}"
        for bad in [{'apply_labor': 'false'}, {'labor_pricing': 'other'}, {'unit_hours': -1}, {'unit_hours': 'nan'},
                    {'unit_hours': True}, {**FIXED, 'unit_labor_price': -2},
                    {**FIXED, 'unit_labor_price': 'inf'}]:
            with self.subTest(values=bad):
                body = {**saved, 'unit_material': 25, **bad}
                self.assertEqual(self.request('POST', path, body)[0], 400)
        status, response = self.request('POST', path, {**saved, **FIXED, 'apply_labor': True})
        self.assertEqual(status, 200, response)
        self.assertEqual(labor(response['component']), FIXED)
        self.assertEqual(self.request('POST', path, saved)[0], 400)
        listed = self.request('GET', LIBRARY)[1]['components']
        latest = next(row for row in listed if row['id'] == saved['id'])
        self.assertEqual((latest['unit_material'], labor(latest)), (2.125, FIXED))

    def test_suggestions_distinguish_raw_rates_and_follow_library_defaults(self):
        endpoint = LIBRARY + '/suggestions?'

        def suggestions(query):
            status, result = self.request('GET', endpoint + urlencode({'q': query}))
            self.assertEqual(status, 200, result)
            return result['suggestions']

        with connect() as db:
            catalog(db, 'Run A', detail(**HOURS), detail(**FIXED))
            catalog(db, 'Run B', detail(**HOURS), detail(size='32mm', **HOURS))
            catalog(db, 'Install', detail(unit_material=0, **HOURS), work_type='installation_only')
        matches = suggestions('grey pvc')
        self.assertEqual(len(matches), 3)
        variants = {(row['size'], row['labor_pricing']): row for row in matches}
        self.assertEqual(variants['25mm', 'hours']['usage_count'], 2)
        self.assertEqual(labor(variants['25mm', 'fixed']), FIXED)
        self.assertEqual(labor(variants['32mm', 'hours']), HOURS)
        for row in matches:
            self.assertIsNone(row['dedicated_component_id'])
            self.assertEqual((row['description'], row['uom'], row['unit_material']),
                             (PRODUCT['description'], 'M', 90))
        status, result = self.request('POST', LIBRARY, {**PRODUCT, **HOURS})
        self.assertEqual(status, 201, result)
        entry = result['component']
        linked, = suggestions('conduit 25mm')
        self.assertEqual(linked['dedicated_component_id'], entry['id'])
        self.assertEqual((linked['unit_material'], linked['usage_count']), (2.125, 3))
        self.assertEqual(labor(linked), HOURS)
        # Only the library default changes. The previous result must not be cached.
        status, response = self.request('POST', f"{LIBRARY}/{entry['id']}",
                                        {**entry, **FIXED, 'apply_labor': False})
        self.assertEqual(status, 200, response)
        self.assertEqual(labor(suggestions('conduit 25mm')[0]), FIXED)
        self.assertEqual(suggestions('md25')[0]['short_name'], 'MD25')
        self.assertEqual(suggestions('2C+E 2.5 mm')[0]['short_name'], fixtures.SHORT)
        self.assertEqual(suggestions('no such material 999'), [])
        self.cookie = ''
        self.assertEqual(self.request('GET', endpoint + 'q=conduit')[0], 401)
