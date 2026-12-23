"""Conservative catalogue migration and import matching."""
import unittest

from conest_app.dedicated_match import SEEDS, compatible_unit, match_component


LIBRARY = [dict(seed, id=101 + index) for index, seed in enumerate(SEEDS)]


class DedicatedMatchTests(unittest.TestCase):
    def check(self, expected, description, size="", uom="EA", item_no=""):
        row = dict(description=description, size=size, uom=uom, item_no=item_no)
        with self.subTest(**row):
            self.assertEqual(match_component(row, LIBRARY), expected)

    def test_full_names_and_embedded_sizes(self):
        for entry in LIBRARY:
            name, size, unit = entry["description"], entry["size"], entry["uom"]
            self.check(entry["id"], name.lower(), size.upper(), unit.lower())
            self.check(entry["id"], f"{name}; {size}", uom=unit)
            self.check(entry["id"], f"{size} — {name}", uom=unit)
            self.check(entry["id"], name, item_no=size, uom=unit)
            self.check(entry["id"], entry["short_name"], size, unit)
            self.check(None, name, uom=unit)
        self.check(101, " 450/750V  TPS FLAT CU CABLE 2C ", "1.0 mm²", "Metres")
        self.check(102, "450/750 V TPS FLAT CU CABLE 2C + E (2.50 mm2)", uom="lm")
        self.check(103, "BLACK UV STANDARD CABLE TIES", "188 mm", "Nos.")
        self.check(104, "Mushroom Head Nylon Nail-in Anchor", "6.5 mm × 75 mm", "PCS")

    def test_short_names(self):
        self.check(101, "2C DALI - 1mm", uom="m")
        self.check(102, "2C&E-2.5mm", uom="M")
        self.check(103, "Cable Ties–188mm")
        self.check(104, "MUSHROOM HEAD", "6.5X75MM")
        self.check(None, "MUSHROOM HEAD")
        self.check(101, SEEDS[0]["description"], uom="M", item_no="2C Dali-1mm")

    def test_identity_conflicts_and_partial_labels(self):
        cable, earth, ties, anchor = [s["description"] for s in SEEDS]
        self.check(None, cable, "1.5MM", "M")
        self.check(None, cable, "2.5MM", "M")
        self.check(None, earth, "1MM", "M")
        self.check(None, earth, "25MM", "M")
        self.check(None, earth, "2.5-4MM", "M")
        self.check(None, f"{earth}; 2.5mm", "4MM", "M")
        self.check(None, "2C Dali-1mm", "2.5mm", "M")
        self.check(None, "450/750V CU PVC/PVC V90 CABLE 2C&E", "2.5MM", "M")
        self.check(None, "450/750V TPS FLAT CU CABLE 4C&E", "2.5MM", "M")
        self.check(None, ties, "368MM")
        self.check(None, ties, "18-8MM")
        self.check(None, ties, "188MM", item_no="368mm")
        self.check(None, ties, item_no="188")
        self.check(None, "Cable ties / fixings", "188mm")
        self.check(None, "RAMSET MULTI PURPOSE CABLE TIE MOUNT", "188mm")
        for size in ("6.5X25MM", "6.5X38MM", "6.5X50MM", "65X75MM", "6.5X75MM PACK 50"):
            self.check(None, anchor, size)

    def test_reused_conest_part_numbers_do_not_determine_variant(self):
        # Some historical copies left the original item number on an edited row.
        for size in ("10", "4MM", "6MM", ""):
            self.check(None, SEEDS[1]["description"], size, "M", item_no="70095")
        self.check(None, "Black U/V Cable Ties", "188MM", "M", item_no="70095")
        self.check(102, SEEDS[1]["description"], "2.5MM", "M", item_no="100003")
        self.check(None, "IPLEX PVC MD GREY RIGID CONDUIT", "32MM", "M", item_no="100003")

    def test_units_and_ambiguous_matches(self):
        self.check(None, SEEDS[0]["description"], "1mm", "EA")
        self.check(None, SEEDS[2]["description"], "188MM", "PACK")
        self.assertFalse(compatible_unit(None, "M"))
        self.assertFalse(compatible_unit("", ""))
        self.assertFalse(compatible_unit("Set", "EA"))
        self.assertFalse(compatible_unit("100m", "M"))
        self.assertTrue(compatible_unit("Each", "EA"))
        self.assertTrue(compatible_unit("box", "BOX"))
        entries = LIBRARY + [dict(LIBRARY[2], id=65)]
        self.assertIsNone(match_component(SEEDS[2], entries))

    def test_user_defined_product(self):
        product = dict(id=88, short_name="PVC25", description="Grey PVC conduit", size="25mm", uom="M")
        library = {88: product}
        row = dict(description="Grey  PVC CONDUIT", size="25mm", uom="metre")
        self.assertEqual(match_component(row, library), 88)
        self.assertEqual(match_component(dict(row, size="25 MM"), library), 88)
        self.assertEqual(match_component(dict(description="PVC25", uom="m"), library), 88)
        self.assertIsNone(match_component(dict(row, size="20mm"), library))
        self.assertIsNone(match_component(dict(row, description="Orange PVC conduit"), library))
