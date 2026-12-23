# Loco EA Connect

`index.mjs` is the complete source of the existing Railway Bun function. Deploy
the complete file with Railway's update-function-source-code operation. It keeps
the existing import UI, import/read routes and restricted secretary sync route.
The `/data` volume remains the persistent store.

## Variables

- Keep `CONNECT_READ_TOKEN`, `CONNECT_WRITE_TOKEN`, `CONNECT_SECRETARY_SYNC_TOKEN`
  and `DATA_DIR` unchanged.
- Set `EA_PROXY_HOST=geo.iproyal.com` and `EA_PROXY_PORT=12321` for the configured
  IPRoyal HTTP gateway.
- Enter `EA_PROXY_USERNAME` and `EA_PROXY_PASSWORD` directly in Railway. The
  service encodes them as URL credentials. Do not commit credentials.
- Alternatively, `EA_PROXY_URL` accepts a complete HTTP(S) proxy URL and takes
  precedence over the separate fields.
- Without either credential form, EA requests use the direct connection.
  Incomplete separate credentials cause a clear startup error.

On the Night Cup service keep `LOCO_EA_CONNECT_URL` and
`LOCO_EA_CONNECT_READ_TOKEN` (matching `CONNECT_READ_TOKEN`). The bot routes both
registration searches and TOTT match queries through Connect when configured.
It does not retry failures through a different/direct connection.

## API

`GET /health` reports the gateway version and whether the transport is direct or
proxy. It does not expose credentials. The following routes require
`Authorization: Bearer <CONNECT_READ_TOKEN>`:

- `/v1/ea/allTimeLeaderboard/search?platform=common-gen5&clubName=...`
- `/v1/ea/clubs/info?platform=common-gen5&clubIds=...`
- `/v1/ea/clubs/matches?platform=common-gen5&clubIds=...&matchType=friendlyMatch&maxResultCount=50`
- `/v1/ea/status`

Successful data responses are `{source:"ea-api",stale:false,updatedAt,data}`.
Only fixed EA routes are allowed. Calls are serialized with a one-second gap;
concurrent identical requests share one call. Searches/info are cached for five
minutes, match responses for 45 seconds. Counts share a cache entry. Match
reports are merged by EA match ID and retained per club on the existing volume
(up to 2,000 records), including complementary player records. There is no
background polling: existing Night Cup registration and capture jobs trigger
the requests automatically.

403 and 429 responses pause all new uncached EA requests, respecting Retry-After
with minimums of five minutes and one minute. Errors contain `upstreamStatus`,
`code` and `retryAt`; logs never include proxy credentials or tokens. Transport
failures, invalid JSON and unavailable data are errors, never empty histories.
Fresh empty EA lists are valid; prior archived reports are retained.

## Validation and club identities

Run `npm run test:ea`. The suite covers real HTTP routes with mocked EA responses,
proxy credentials, authentication, coalescing, archiving, denied requests and
the client paths used by registration and TOTT. Run a deployed Railway verifier
with `CONNECT_READ_TOKEN` to test actual club search and per-player match data.
Health alone does not prove EA connectivity.

Transport changes do not repair stale team-to-EA club links. If a tracker shows
another EA name or the opponent's actual club ID differs from the stored link,
use the existing EA-club linking flow to select the current club. Do not match
by score alone, bypass club ID checks or silently replace ambiguous links.
