import io
import json
import unittest
from unittest.mock import patch
import ea_transport


class Response(io.BytesIO):
    status = 200


class TransportTest(unittest.TestCase):
    def test_fixed_host_and_query_parameters(self):
        request = ea_transport.build_request({'endpoint':'members/stats','params':{'clubId':'20835'}})
        self.assertIn('https://proclubs.ea.com/api/fc/members/stats?',request.full_url)
        self.assertIn('clubId=20835',request.full_url)
        self.assertEqual(request.get_header('Sec-fetch-site'),'same-origin')
        for endpoint, params in [('https://other.example',{}),('clubs/matches',{'clubIds':'../bad'}),('clubs/matches',{'clubIds':'1','maxResultCount':50})]:
            self.assertFalse(ea_transport.run({'endpoint':endpoint,'params':params})['ok'])

    def test_current_season_search_is_allowed_and_search_count_is_bounded(self):
        request = ea_transport.build_request({'endpoint':'currentSeasonLeaderboard/search','params':{'clubName':'Legacy x','maxResultCount':100}})
        self.assertIn('currentSeasonLeaderboard/search?', request.full_url)
        self.assertIn('maxResultCount=100', request.full_url)
        for count in [0, 101, 'bad']:
            self.assertFalse(ea_transport.run({'endpoint':'currentSeasonLeaderboard/search','params':{'clubName':'Legacy x','maxResultCount':count}})['ok'])

    def test_proxy_is_explicitly_disabled(self):
        class Opener:
            def open(self, request, timeout):
                return Response(json.dumps([{'clubId':'20835'}]).encode())
        with patch.object(ea_transport.urllib.request,'build_opener',return_value=Opener()) as build:
            result = ea_transport.run({'endpoint':'allTimeLeaderboard/search','params':{'clubName':'Rote Teufel eC'}})
            self.assertTrue(result['ok'])
            self.assertEqual(build.call_args.args[0].proxies,{})

    def test_invalid_json_and_timeouts_are_errors_not_empty_lists(self):
        class Opener:
            def open(self, request, timeout):
                return Response(b'<html>denied</html>')
        self.assertEqual(ea_transport.run({'endpoint':'members/stats','params':{'clubId':'20835'}},Opener())['status'],502)
        class Timeout:
            def open(self, request, timeout):
                raise TimeoutError()
        self.assertEqual(ea_transport.run({'endpoint':'members/stats','params':{'clubId':'20835'}},Timeout())['status'],504)


if __name__ == '__main__':
    unittest.main()
