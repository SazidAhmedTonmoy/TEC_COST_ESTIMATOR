"""Supplier descriptions must keep real fitting specifications and valid symbols."""
import unittest

from conest_app.light_labels import clean_name, detect_symbols, detect_type, is_clutter, normalize_symbols


class LightLabelTests(unittest.TestCase):
    def test_v_fold_options_leave_model_size_and_selected_finish(self):
        menu = ('Cord Colour: (Select One) * Black * White Cord Length: (Select One) * 2m * 3m * 4m '
                'Canopy Colour: (Select One) Black White LED Temperature: (Select One) '
                '2700K Warm White 3000K Natural White 4000K Cool White '
                'Driver: (Select One) Phase (Dimmable and non Dimmable) Dali')
        for symbol, size in [('LT11', 1860), ('LT12', 1560), ('LT13', 1260), ('LT14', 2160)]:
            name = f'{symbol} V Fold Linear {size}mm Powder Coat: *Silver Grey {menu}'
            self.assertEqual(detect_symbols(name, '__untyped_0'), [symbol])
            title = clean_name(name, [symbol])
            self.assertEqual(title, f'V Fold Linear {size}mm Powder Coat: Silver Grey')
            self.assertEqual(detect_type(title), 'Linear')
        base = 'Recessed downlight 3000K Driver: DALI'
        self.assertEqual(clean_name(base, []), base)
        self.assertEqual(clean_name(base + ' Finish: (Select One) Black White 12W IP44', []),
                         base + ' 12W IP44')

    def test_drawings_can_use_several_codes_for_one_light(self):
        text = '[LT12] d1/D2, D10 - V Fold Linear 1200mm'
        self.assertEqual(detect_symbols(text, 'd1 / LT12'), ['D1', 'LT12', 'D2', 'D10'])
        self.assertEqual(clean_name(text, detect_symbols(text)), 'V Fold Linear 1200mm')
        self.assertEqual(detect_symbols('Batten body | Type B3M'), ['B3M'])
        self.assertEqual(detect_symbols('Batten (B1)'), ['B1'])
        self.assertEqual(clean_name('Batten body | Type B3M', ['B3M']), 'Batten body')
        self.assertEqual(clean_name('Batten body (B1)', ['B1']), 'Batten body')
        self.assertEqual(clean_name('Batten body | Type (B1)', ['B1']), 'Batten body')
        self.assertEqual(clean_name('Batten body (B1 IP65)', ['B1']), 'Batten body (B1 IP65)')
        self.assertEqual(clean_name('Batten body | Type B3M 30W', ['B3M']), 'Batten body | Type B3M 30W')
        self.assertEqual(detect_symbols('Type: DL2A LED downlight'), ['DL2A'])
        self.assertEqual(detect_symbols('Emergency light', 'EM-1, EX1'), ['EM-1', 'EX1'])
        self.assertEqual(detect_symbols('LED1-2.50m Strip'), ['LED1'])
        self.assertEqual(clean_name('D10 Downlight', ['D1']), 'D10 Downlight')
        self.assertEqual(clean_name('D1', ['D1']), 'D1')

    def test_specs_and_model_numbers_are_not_drawing_symbols(self):
        for spec in ('IP65', 'IK08', 'G9', 'GU10', 'MR16', 'E27', 'B22', 'T8', 'CRI90',
                     'CCT3000', 'DALI2', 'LED-12W', '12V', 'DL-100', 'MFL120', '1200mm'):
            with self.subTest(spec=spec):
                name = f'{spec} LED fitting'
                self.assertEqual(detect_symbols(name, '__untyped_12'), [])
                self.assertEqual(clean_name(name, []), name)
        self.assertEqual(detect_symbols('Linear profile', 'LINEAR'), [])
        self.assertEqual(detect_symbols('Downlight', 'IP65'), [])

    def test_type_is_derived_from_description_only(self):
        for name, expected in [
            ('LT1 V Fold Linear 1560mm', 'Linear'), ('Recessed LED extrusion', 'Linear'),
            ('Linear profile / strip light', 'Strip light'), ('SM LED BATTEN with 3m cable', 'Batten'),
            ('D1 recessed down light', 'Downlight'), ('LED track spotlight', 'Track light'),
            ('Running man LED exit sign', 'Exit sign'), ('Emergency twin spot', 'Emergency light'),
            ('IP65 high-bay', 'High bay'), ('D1 unknown 2700K', ''),
        ]:
            with self.subTest(name=name):
                self.assertEqual(detect_type(name), expected)

    def test_manual_tags_support_project_conventions_and_clear(self):
        self.assertEqual(normalize_symbols(['lt12', ' D1 ', 'd1', 'MLN1.1', 'custom-S_A', 'EX / EM']),
                         ['LT12', 'D1', 'MLN1.1', 'CUSTOM-S_A', 'EX / EM'])
        self.assertEqual(normalize_symbols([]), [])
        for bad in ('D1,D2', [None], [''], ['<D1>'], ['LED\nD1'], ['X' * 41], [f'D{i}' for i in range(101)]):
            with self.assertRaises(ValueError):
                normalize_symbols(bad)

    def test_only_clear_non_lighting_descriptions_are_flagged(self):
        for text in ['MFL FORGE HERITAGE TWIN GPO WH', '10A power point', 'Freight and delivery',
                     'GST', 'Grand total', 'Total ex GST', 'Note: all amounts are exclusive of tax']:
            self.assertTrue(is_clutter(text), text)
        for text in ['LED batten supplied with GPO', 'DALI driver', 'Track mounting clip',
                     'Ceiling rose', 'Unspecified brass fitting', 'Power supply', 'Total Lighting Downlight']:
            self.assertFalse(is_clutter(text), text)
