"""Private HTTP transport for EA Connect, using Python's standard-library client."""
import hmac
import json
import os
import re
import socket
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HEADERS = {
    'accept': 'application/json',
    'accept-language': 'en-US,en;q=0.9',
    'sec-ch-ua': '"Google Chrome";v="141", "Not?A_Brand";v="8", "Chromium";v="141"',
    'sec-fetch-site': 'same-origin',
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
}
PLATFORMS = {'common-gen5', 'common-gen4', 'ps5', 'ps4', 'pc', 'xbox-series-xs', 'xboxone'}
TYPES = {'friendlyMatch', 'leagueMatch', 'playoffMatch'}
ROUTES = {'allTimeLeaderboard/search', 'clubs/matches', 'clubs/info', 'members/stats'}


def build_request(path, query):
    if path not in ROUTES:
        raise ValueError('Unsupported endpoint')
    params = {k: v[0] for k, v in urllib.parse.parse_qs(query).items()}
    platform = params.get('platform', 'common-gen5')
    if platform not in PLATFORMS:
        raise ValueError('Invalid platform')
    clean = {'platform': platform}
    if path == 'allTimeLeaderboard/search':
        name = params.get('clubName', '').strip()
        if not name or len(name) > 100:
            raise ValueError('Invalid club name')
        clean['clubName'] = name
    else:
        id_key = 'clubId' if path == 'members/stats' else 'clubIds'
        club = params.get(id_key, '')
        if not re.fullmatch(r'[0-9]{1,20}', club):
            raise ValueError('Invalid club ID')
        clean[id_key] = club
        if path == 'clubs/matches':
            kind = params.get('matchType', 'friendlyMatch')
            if kind not in TYPES:
                raise ValueError('Invalid match type')
            count = int(params.get('maxResultCount', '10'))
            if not 1 <= count <= 200:
                raise ValueError('Invalid count')
            clean.update(matchType=kind, maxResultCount=min(count, 10))
    url = 'https://proclubs.ea.com/api/fc/' + path + '?' + urllib.parse.urlencode(clean)
    return urllib.request.Request(url, headers=HEADERS)


def make_opener(env):
    user, password = env.get('EA_PROXY_USERNAME'), env.get('EA_PROXY_PASSWORD')
    if not user or not password:
        raise ValueError('Both EA proxy credentials are required')
    host, port = env.get('EA_PROXY_HOST', 'geo.iproyal.com'), env.get('EA_PROXY_PORT', '12321')
    if not re.fullmatch(r'[a-zA-Z0-9.-]+', host) or not port.isdecimal() or not 1 <= int(port) <= 65535:
        raise ValueError('Invalid proxy host or port')
    proxy = 'http://' + urllib.parse.quote(user, safe='') + ':' + urllib.parse.quote(password, safe='') + '@' + host + ':' + port
    return urllib.request.build_opener(urllib.request.ProxyHandler({'http': proxy, 'https': proxy}))


def handler_class(opener, token):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            pass  # Never log authorization headers or proxy credentials.

        def send_json(self, status, value, headers=None):
            body = json.dumps(value, separators=(',', ':')).encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            for name, value in (headers or {}).items():
                self.send_header(name, value)
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

        def do_GET(self):
            url = urllib.parse.urlsplit(self.path)
            if url.path == '/health':
                return self.send_json(200, {'ok': True, 'transport': 'python-urllib'})
            auth = self.headers.get('Authorization', '')
            if not hmac.compare_digest(auth.encode(), ('Bearer ' + token).encode()):
                return self.send_json(401, {'error': 'Unauthorized'})
            if not url.path.startswith('/v1/ea/'):
                return self.send_json(404, {'error': 'Not found'})
            endpoint = url.path[len('/v1/ea/'):]
            try:
                request = build_request(endpoint, url.query)
            except (ValueError, OverflowError):
                return self.send_json(400, {'error': 'Invalid EA request'})
            try:
                with opener.open(request, timeout=20) as response:
                    raw = response.read(8 * 1024 * 1024 + 1)
                    if len(raw) > 8 * 1024 * 1024:
                        return self.send_json(502, {'error': 'EA response too large'})
                    data = json.loads(raw)
                    if data is None and endpoint in {'clubs/matches', 'allTimeLeaderboard/search'}:
                        data = []
                return self.send_json(200, data)
            except urllib.error.HTTPError as error:
                retry = error.headers.get('Retry-After')
                return self.send_json(error.code, {'error': 'EA HTTP error', 'upstreamStatus': error.code}, {'Retry-After': retry} if retry else {})
            except (TimeoutError, socket.timeout):
                return self.send_json(504, {'error': 'EA timeout'})
            except urllib.error.URLError:
                return self.send_json(502, {'error': 'EA connection failed'})
            except (json.JSONDecodeError, UnicodeDecodeError):
                return self.send_json(502, {'error': 'EA response is not JSON'})
    return Handler


class Server(ThreadingHTTPServer):
    address_family = socket.AF_INET6
    daemon_threads = True

    def server_bind(self):
        self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        super().server_bind()


if __name__ == '__main__':
    token = os.environ.get('TRANSPORT_TOKEN', '')
    if len(token) < 32:
        raise ValueError('TRANSPORT_TOKEN must contain at least 32 characters')
    opener = make_opener(os.environ)
    server = Server(('::', int(os.environ.get('PORT', '8080'))), handler_class(opener, token))
    print('EA Python transport ready', flush=True)
    server.serve_forever()
