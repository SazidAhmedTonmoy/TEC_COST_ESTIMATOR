"""Light Price search, quote provenance and shared drawing annotations over HTTP."""
import unittest
from urllib.parse import urlencode

from conest_app import light_prices
from conest_app.database import connect
import support_http as http


def add_quote(conn, reference, name, *, code='', supplier='South Drawn', qty=2, rate=100,
              accessory=None, cat_no='V-FOLD'):
    rows = [{'Type': code, 'Description': name, 'Supplier': supplier, 'Cat No': cat_no,
             'Qty': qty, 'Unit Ex GST': rate, 'Total Ex GST': qty * rate}]
    if accessory:
        rows.append({'Description': accessory, 'Supplier': supplier, 'Cat No': 'DRIVER',
                     'Qty': qty, 'Unit Ex GST': 10, 'Total Ex GST': qty * 10})
    lines = [light_prices.normal_line(row, i) for i, row in enumerate(rows, 1)]
    quote = dict(reference=reference, project='Project ' + reference, quote_date='2026-11-10',
                 source=reference + '.xlsx', lines=lines, total_ex=sum(r['total_ex'] for r in lines))
    qid, _, _ = light_prices.insert_quote(conn, quote, light_prices.quote_digest(quote))
    return conn.execute('SELECT id FROM groups WHERE quote_id=?', (qid,)).fetchone()[0]


class LightPriceLibraryTests(unittest.TestCase):
    setUp = http.HttpPatchTests.setUp
    tearDown = http.HttpPatchTests.tearDown
    request = http.HttpPatchTests.request

    def get(self, suffix):
        status, data = self.request('GET', '/api/light-prices' + suffix)
        self.assertEqual(status, 200, data)
        return data

    def search(self, **filters):
        return self.get('?' + urlencode(filters))

    def detail(self, ident):
        return self.get(f'/{ident}')['item']

    def edit(self, item, status=200, **fields):
        payload = dict(expected_revision=item['revision'], labels_revision=item['labels_revision'],
                       components=item['components'], **fields)
        code, data = self.request('PATCH', f"/api/light-prices/{item['id']}", payload)
        self.assertEqual(code, status, data)
        return data.get('item')

    def test_grouped_prices_retain_source_quotes_and_distinct_variants(self):
        name = 'V Fold Linear 1860mm Cord Colour: (Select One) Black White'
        with connect() as conn:
            first = add_quote(conn, 'Q1', 'LT11 ' + name)
            second = add_quote(conn, 'Q2', 'D1 ' + name, qty=5)
            add_quote(conn, 'Q3', 'LT12 ' + name.replace('1860mm', '1560mm'))
            add_quote(conn, 'Q4', 'LT11 ' + name, rate=110)
            add_quote(conn, 'Q5', 'LT11 ' + name, supplier='Other supplier')
            add_quote(conn, 'Q6', name, code='LT11', rate=90, accessory='DALI driver')
            add_quote(conn, 'Q7', name, code='LT11', rate=90, accessory='Phase dimming driver')
            gpo = add_quote(conn, 'Q8', 'MFL FORGE HERITAGE TWIN GPO WH', supplier='Beacon')

        prices = self.search()
        self.assertEqual(prices['total'], 6)
        grouped = [row for row in prices['results'] if row['source_count'] == 2]
        self.assertEqual(len(grouped), 1)
        row = grouped[0]
        self.assertIn('V Fold Linear 1860mm', row['display_name'])
        self.assertNotIn('Select One', row['display_name'])
        self.assertEqual(row['light_type'], 'Linear')
        self.assertCountEqual(row['symbols'], ['D1', 'LT11'])
        self.assertEqual(row['connected_unit_ex'], 100)
        self.assertEqual(self.search(q='1560mm')['results'][0]['symbols'], ['LT12'])
        self.assertEqual(self.search(supplier='Other supplier')['total'], 1)
        self.assertEqual(self.search(q='GPO')['total'], 0)
        other = self.search(q='GPO', include_hidden=1)['results']
        self.assertEqual([r['id'] for r in other], [gpo])
        self.assertTrue(other[0]['hidden'])

        for ident, tag, qty in [(first, 'LT11', 2), (second, 'D1', 5)]:
            item = self.detail(ident)
            self.assertCountEqual([s['id'] for s in item['sources']], [first, second])
            self.assertEqual(item['connected_total_ex'], 100 * qty)
            self.assertEqual(item['components'][0]['original']['Description'], tag + ' ' + name)

    def test_shared_symbols_and_type_edits_leave_each_quote_intact(self):
        with connect() as conn:
            first = add_quote(conn, 'West', 'Recessed LED Downlight', code='D1')
            second = add_quote(conn, 'East', 'Recessed LED Downlight', code='LT12', rate=120)
        original, stale = self.detail(first), self.detail(second)
        self.assertCountEqual(original['detected_symbols'], ['LT12', 'D1'])
        self.assertEqual(original['detected_type'], 'Downlight')
        edited = self.edit(original, symbols=['d1', 'LT12', ' dl9 ', 'DL9'], light_type='Wall washer')
        self.assertCountEqual(edited['symbols'], ['D1', 'LT12', 'DL9'])
        self.assertEqual(self.search(q='dl9')['total'], 2)
        self.assertEqual(self.search(q='wall washer')['total'], 2)
        self.edit(stale, status=409, symbols=['XX1'])
        current = self.detail(second)
        self.assertEqual(current['light_type'], 'Wall washer')
        self.assertCountEqual(current['symbols'], edited['symbols'])
        self.assertEqual(current['connected_unit_ex'], 120)
        self.assertEqual(current['components'][0]['original'], stale['components'][0]['original'])
        self.edit(current, status=400, symbols='not an array')
        self.edit(current, symbols=['LT12', 'D1'], light_type='')
        self.assertEqual(self.search(q='DL9')['total'], 0)
        self.assertEqual(self.detail(first)['light_type'], 'Downlight')
        self.assertEqual(self.detail(first)['connected_unit_ex'], 100)

    def test_adding_a_missing_catalog_number_preserves_shared_label_edits(self):
        with connect() as conn:
            first = add_quote(conn, 'Q1', 'LT13 V Fold Linear 1260mm', cat_no='')
            second = add_quote(conn, 'Q2', 'L4 V Fold Linear 1260mm', cat_no='')
        item = self.detail(first)
        item['components'][0]['cat_no'] = 'VF1260'
        saved = self.edit(item, symbols=['LT13', 'L4', 'FN1'], light_type='Linear pendant')
        self.assertEqual(saved['cat_no'], 'VF1260')
        self.assertEqual(saved['components'][0]['original']['Cat No'], '')
        for record in (saved, self.detail(second)):
            self.assertCountEqual(record['symbols'], ['LT13', 'L4', 'FN1'])
            self.assertEqual(record['light_type'], 'Linear pendant')
        self.assertEqual(self.detail(second)['cat_no'], '')

    def test_symbols_survive_later_imports_and_component_codes_remain_searchable(self):
        with connect() as conn:
            first = add_quote(conn, 'HQ', 'D1 Linear 1200mm', code='D1', accessory='Driver DALI IP67')
            add_quote(conn, 'South', 'D10 Linear 1800mm', code='D10')
        self.assertEqual(self.search(q='D1')['total'], 1)
        self.assertEqual(self.search(q='IP67')['total'], 1)
        self.edit(self.detail(first), symbols=['MAN5'])
        with connect() as conn:
            add_quote(conn, 'West', 'LT12 Linear 1200mm', code='LT12', accessory='Driver DALI IP67')
        self.assertEqual(self.search(q='D1')['total'], 0)
        row = self.search(q='MAN5')['results'][0]
        self.assertEqual(row['source_count'], 2)
        self.assertCountEqual(row['symbols'], ['MAN5','LT12'])
        self.assertEqual(self.search(q='D10')['total'], 1)

    def test_pagination_counts_distinct_prices_before_slicing(self):
        with connect() as conn:
            for i in range(41):
                for source in ('A', 'B'):
                    add_quote(conn, f'{source}-{i}', f'Linear profile {1000+i}mm', code='LT12')
        first = self.search(q='LT12')
        second = self.search(q='LT12', offset=40)
        self.assertEqual((first['total'], second['total']), (41, 41))
        self.assertEqual((len(first['results']), len(second['results'])), (40, 1))
        combined = first['results'] + second['results']
        self.assertEqual(len({r['display_name'] for r in combined}), 41)
        self.assertTrue(all(r['source_count'] == 2 for r in combined))
