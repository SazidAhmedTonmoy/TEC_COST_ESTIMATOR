"""HTTP coverage for shared mappings and catalog status across cached lookups."""
import unittest

import support_http_access as http


class TakeoffCatalogStatusTests(unittest.TestCase):
    setUp = http.Http232Tests.setUp
    tearDown = http.Http232Tests.tearDown
    request = http.Http232Tests.request
    login_as = http.Http232Tests.login_as

    def api(self, method, path, data=None):
        status, result = self.request(method, path, data)
        self.assertEqual(status, 200, result)
        return result

    def assert_status(self, expected):
        cid = self.data['catalog_id']
        search = self.api('GET', f'/api/catalog/search?q=CAT-{cid:06d}')['results']
        detail = self.api('GET', f'/api/catalog/{cid}')['item']
        matches = self.api('POST', '/api/catalog/match', {'text':'LED Batten'})['candidates']
        for items in (search, [detail], matches):
            item = next(x for x in items if x['id'] == cid)
            self.assertIs(item['has_takeoff_mapping'], expected)
        self.assertEqual(cid in self.api('GET', '/api/catalog/mapped-ids')['ids'], expected)

    def test_id_and_name_mappings_share_status_until_last_deletion(self):
        self.login_as('owner')
        path = f"/api/projects/{self.data['project_id']}/takeoff"
        space = self.api('POST', path, {})['space']
        cid = self.data['catalog_id']
        self.assert_status(False)
        rule = dict(space=space, keywords=['Batten a', 'Batten b'], catalog=cid, target='LED Batten',
                    scope='lighting', mode='item')
        first = self.api('POST', path + '/rules', rule)['id']
        self.assert_status(True)
        second = self.api('POST', path + '/rules', dict(rule, catalog=None, keywords=['Batten c']))['id']
        preview = self.api('GET', path)
        self.assertFalse(preview['files'])
        mapping = {r['id']:r for r in preview['rules']}
        item = mapping[first]['resolved_item']
        self.assertEqual(item, mapping[second]['resolved_item'])
        self.assertEqual((item['id'], item['name']), (cid, 'LED Batten'))
        self.assertIn('description', item)
        self.api('POST', path + '/rules', dict(rule, id=first, expected_revision=mapping[first]['revision'],
                                               keywords=['Batten b']))
        self.api('DELETE', f'{path}/rules/{first}', dict(space=space, expected_revision=mapping[first]['revision']+1))
        self.assert_status(True)
        self.api('DELETE', f'{path}/rules/{second}', dict(space=space, expected_revision=mapping[second]['revision']))
        self.assert_status(False)
