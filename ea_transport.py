"""One direct EA request per invocation. No proxy credentials or service dependencies."""
import json
import re
import socket
import sys
import urllib.error
import urllib.parse
import urllib.request

HEADERS = {
    'accept': 'application/json',
    'accept-language': 'en-US,en;q=0.9',
    'sec-ch-ua': '"Google Chrome";v="141", "Not?A_Brand";v="8", "Chromium";v="141"',
    'sec-fetch-site': 'same-origin',
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
}
PLATFORMS = {'common-gen5', 'common-gen4', 'ps5', 'ps4', 'pc', 'xbox-series-xs', 'xboxone'}


def build_request(job):
    endpoint = job.get('endpoint')
    params = job.get('params', {})
    if not isinstance(params, dict):
        raise ValueError('Invalid parameters')
    platform = params.get('platform', 'common-gen5')
    if platform not in PLATFORMS:
        raise ValueError('Invalid platform')
    clean = {'platform': platform}
    if endpoint in {'allTimeLeaderboard/search', 'currentSeasonLeaderboard/search'}:
        name = str(params.get('clubName', '')).strip()
        if not name or len(name) > 100:
            raise ValueError('Invalid club name')
        clean['clubName'] = name
        count = int(params.get('maxResultCount', 100))
        if not 1 <= count <= 100:
            raise ValueError('Invalid search count')
        clean['maxResultCount'] = count
    elif endpoint in {'clubs/matches', 'members/stats'}:
        key = 'clubId' if endpoint == 'members/stats' else 'clubIds'
        club = str(params.get(key, ''))
        if not re.fullmatch(r'[0-9]{1,20}', club):
            raise ValueError('Invalid club ID')
        clean[key] = club
        if endpoint == 'clubs/matches':
            if params.get('matchType', 'friendlyMatch') != 'friendlyMatch':
                raise ValueError('Invalid match type')
            count = int(params.get('maxResultCount', 10))
            if not 1 <= count <= 10:
                raise ValueError('Invalid match count')
            clean.update(matchType='friendlyMatch', maxResultCount=count)
    else:
        raise ValueError('Unsupported endpoint')
    return urllib.request.Request('https://proclubs.ea.com/api/fc/' + endpoint + '?' + urllib.parse.urlencode(clean), headers=HEADERS)


def run(job, opener=None):
    if isinstance(job, dict) and job.get('endpoint') == 'health':
        import platform
        return {'ok': True, 'status': 200, 'data': {'python': platform.python_version(), 'proxyEnabled': False}}
    try:
        request = build_request(job)
    except (ValueError, TypeError, AttributeError, OverflowError):
        return {'ok': False, 'status': 400, 'error': 'Invalid EA request'}
    opener = opener or urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(request, timeout=20) as response:
            body = response.read(8 * 1024 * 1024 + 1)
            if len(body) > 8 * 1024 * 1024:
                return {'ok': False, 'status': 502, 'error': 'Response too large'}
            data = json.loads(body)
            if data is None and job['endpoint'] in {'clubs/matches', 'allTimeLeaderboard/search', 'currentSeasonLeaderboard/search'}:
                data = []
            return {'ok': True, 'status': response.status, 'data': data}
    except urllib.error.HTTPError as error:
        return {'ok': False, 'status': error.code, 'error': 'EA HTTP error', 'retryAfter': error.headers.get('Retry-After')}
    except (TimeoutError, socket.timeout):
        return {'ok': False, 'status': 504, 'error': 'EA timeout'}
    except urllib.error.URLError:
        return {'ok': False, 'status': 502, 'error': 'EA connection failed'}
    except (json.JSONDecodeError, UnicodeDecodeError):
        return {'ok': False, 'status': 502, 'error': 'EA response is not JSON'}


if __name__ == '__main__':
    try:
        raw = sys.stdin.buffer.read(8193)
        result = run(json.loads(raw)) if len(raw) <= 8192 else {'ok': False, 'status': 400, 'error': 'Request too large'}
    except (ValueError, TypeError):
        result = {'ok': False, 'status': 400, 'error': 'Invalid JSON request'}
    print(json.dumps(result, separators=(',', ':')))

