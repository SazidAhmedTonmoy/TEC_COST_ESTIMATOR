"""Component suggestions preserve real price, labour and unit alternatives."""
from pathlib import Path
import tempfile
import unittest

from conest_app.component_suggestions import search_suggestions
from conest_app.database import connect


class ComponentSuggestionTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "suggestions.db"
        self.db = connect(self.path)
        self.addCleanup(self.db.close)
        self.db.executemany("""INSERT INTO catalog_items
            (id,name,fingerprint,search_text,created_at,updated_at,is_active,work_type)
            VALUES (?, 'Test assembly', ?, '', '', '', ?, ?)""", [
            (1, "active", 1, "assembly"), (2, "inactive", 0, "assembly"),
            (3, "installation", 1, "installation_only"),
        ])
        self.order = 0

    def part(self, description="Grey rigid conduit", size="25MM", unit="M", material=.882,
             hours=.2, fixed=None, code="", linked=None, parent=1, copy=0):
        self.order += 1
        self.db.execute("""INSERT INTO catalog_components
            (catalog_item_id,line_order,description,size,uom,unit_material,labor_pricing,
             unit_hours,unit_labor_price,item_no,dedicated_component_id,is_supply_copy)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
            (parent, self.order, description, size, unit, material,
             "hours" if fixed is None else "fixed", hours if fixed is None else 0,
             fixed or 0, code, linked, copy))

    def test_raw_variants_retain_price_labour_unit_size_and_all_part_numbers(self):
        self.part(code="100002")
        self.part(description="GREY  rigid conduit", size="25mm", unit="m", code="ALT-15")
        self.part(material=.887)
        self.part(hours=.25)
        self.part(fixed=7.5)
        self.part(fixed=8.5)
        self.part(size="32MM")
        self.part(unit="EA")
        found = search_suggestions(self.db, "rigid condu")
        self.assertEqual(len(found), 7)
        self.assertEqual(found[0]["usage_count"], 2)
        self.assertTrue(all(r["labor_source"] == "catalog" for r in found))
        self.assertTrue(all(r["short_name"] == "" and r["dedicated_component_id"] is None
                            for r in found))
        self.assertEqual({r["unit_labor_price"] for r in found if r["labor_pricing"] == "fixed"},
                         {7.5, 8.5})
        self.assertEqual({r["unit_hours"] for r in found}, {0, .2, .25})
        self.assertEqual({r["unit_material"] for r in found}, {.882, .887})
        self.assertEqual({r["uom"].upper() for r in found}, {"EA", "M"})
        self.assertEqual(len(search_suggestions(self.db, "25 mm conduit")), 6)
        for query in ("100002", "alt 15"):
            self.assertEqual(search_suggestions(self.db, query), found[:1])
        self.assertEqual(search_suggestions(self.db, "rigid", 2), found[:2])

    def test_linked_rows_return_only_shared_defaults_and_keep_aliases_searchable(self):
        self.db.execute("""UPDATE dedicated_components SET unit_material=1.89018,
            labor_pricing='fixed',unit_hours=0,unit_labor_price=4.25,labor_source='manual'
            WHERE short_name='2C&E-2.5mm'""")
        lib = search_suggestions(self.db, "2C+E 2.5 mm²")[0]
        self.assertEqual(lib["usage_count"], 0)
        self.assertEqual(lib["labor_source"], "manual")
        self.assertEqual(lib["short_name"], "2C&E-2.5mm")
        for price in (9, 12):
            self.part("Old cable label", "2.5mm", code="70095", linked=lib["dedicated_component_id"],
                      material=price, hours=2)
        self.part(lib["description"], "2.5mm", material=1.89018, fixed=4.25)
        self.part(lib["description"], "2.5mm", material=2.25, hours=.1)
        expected = dict(lib, usage_count=3)
        for query in ("old cable", "70095", "2c and earth 2.5mm"):
            self.assertEqual(search_suggestions(self.db, query)[0], expected)
        suggestions = search_suggestions(self.db, lib["description"])
        self.assertEqual(len(suggestions), 2)
        self.assertEqual(suggestions[0], expected)
        self.assertEqual(suggestions[1]["unit_material"], 2.25)
        self.assertEqual((expected["labor_pricing"], expected["unit_labor_price"]), ("fixed", 4.25))

    def test_only_active_eligible_details_are_suggested(self):
        self.part("Hidden detail", parent=2)
        self.part("Hidden detail", parent=3)
        self.part("Hidden detail", copy=1)
        self.assertEqual(search_suggestions(self.db, "hidden"), [])
        for query in ("6.5 × 75 mm", "mushroom-head", "nail in anchor"):
            self.assertEqual(search_suggestions(self.db, query)[0]["short_name"], "MUSHROOM HEAD")
        self.assertEqual(search_suggestions(self.db, "UV cable")[0]["size"], "188mm")
        self.assertEqual(search_suggestions(self.db, "%%%"), [])
        self.assertEqual(len(search_suggestions(self.db, "", 2)), 2)

    def test_cache_returns_fresh_values_for_unused_library_and_raw_rows(self):
        self.part()
        self.db.commit()
        with connect(self.path) as reader:
            before = search_suggestions(reader, "2c dali")[0]
            self.assertEqual(before["usage_count"], 0)
            self.assertEqual(before["labor_source"], "unset")
            before["unit_material"] = 200
            self.assertNotEqual(search_suggestions(reader, "2c dali")[0]["unit_material"], 200)
            self.db.execute("UPDATE dedicated_components SET unit_material=2.15,unit_hours=.125 WHERE id=?",
                            (before["dedicated_component_id"],))
            self.db.commit()
            after = search_suggestions(reader, "2c dali")[0]
            self.assertEqual((after["unit_material"], after["unit_hours"]), (2.15, .125))
            self.assertEqual(search_suggestions(reader, "rigid")[0]["unit_material"], .882)
            self.db.execute("UPDATE catalog_components SET unit_material=5")
            self.db.commit()
            self.assertEqual(search_suggestions(reader, "rigid")[0]["unit_material"], 5)
            self.assertEqual(reader.total_changes, 0)
