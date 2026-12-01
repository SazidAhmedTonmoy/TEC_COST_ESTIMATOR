"""Compatibility regression for source trees updated by copying release files.

The assistant was retired in v3.8.13. Keep this filename so overlay updates
replace the former assistant tests.
"""
import unittest
import support_http as support


class RetiredAssistantTests(unittest.TestCase):
    setUp = support.HttpPatchTests.setUp
    tearDown = support.HttpPatchTests.tearDown
    request = support.HttpPatchTests.request

    def test_assistant_endpoints_are_removed(self):
        for path in (
            '/api/assistant/help', '/api/assistant/interpret',
            '/api/assistant/chat', '/api/assistant/document',
            '/api/assistant/action', '/api/settings/test-llm',
        ):
            with self.subTest(path=path):
                self.assertEqual(self.request('POST', path, {})[0], 404)

    def test_user_guide_replaces_assistant(self):
        status, result = self.request('GET', '/api/help/guide')
        self.assertEqual(status, 200)
        topics = {article['id'] for section in result['sections']
                  for article in section['articles']}
        self.assertIn('first-estimate', topics)
        self.assertIn('first-follow-up', topics)
        self.assertNotIn('assistant', topics)
