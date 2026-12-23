import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeEaGateway, makeServer, proxyFromEnv} from '../services/ea-connect/index.mjs';

const query = (club = '18360', count = 50) => new URLSearchParams({clubIds: club, platform: 'common-gen5', matchType: 'friendlyMatch', maxResultCount: String(count)});
const match = (id = '1001') => ({matchId: id, timestamp: Math.floor(Date.now()/1000)-120, clubs: {'18360': {goals: '2'}, '200': {goals: '1'}}, players: {'18360': {p1: {rating: '8.5', goals: '2'}}, '200': {p2: {rating: '7'}}}});
async function temp(t) {const dir = await mkdtemp(join(tmpdir(), 'ea-connect-')); t.after(() => rm(dir, {recursive: true, force: true})); return dir;}

test('separate proxy credentials are encoded safely, incomplete credentials are rejected', () => {
  const url = new URL(proxyFromEnv({EA_PROXY_USERNAME:'user@name',EA_PROXY_PASSWORD:'p@ss:#?/%',EA_PROXY_HOST:'geo.iproyal.com',EA_PROXY_PORT:'12321'}));
  assert.equal(decodeURIComponent(url.username), 'user@name');
  assert.equal(decodeURIComponent(url.password), 'p@ss:#?/%');
  assert.equal(url.host, 'geo.iproyal.com:12321');
  assert.throws(() => proxyFromEnv({EA_PROXY_USERNAME:'user'}), /Both/);
});

test('member statistics use singular clubId and proxy rejection is distinct from an EA response', async t => {
  const dataDir = await temp(t); let called;
  const gateway = makeEaGateway({dataDir,gapMs:0,fetchImpl:async url=>{called=url;return Response.json({members:[{name:'Test',proHeight:'180'}]});}});
  const result = await gateway.request('members/stats',new URLSearchParams({clubId:'20835'}));
  assert.equal(result.data.members[0].name,'Test');assert.equal(called.searchParams.get('clubId'),'20835');assert.equal(called.searchParams.has('clubIds'),false);
  const denied = makeEaGateway({dataDir,gapMs:0,fetchImpl:async()=>{throw Object.assign(new Error('Proxy denied'),{code:'ERR_PROXY_TUNNEL',status:403});}});
  await assert.rejects(denied.request('clubs/matches',query()),e=>e.status===502&&e.upstreamStatus===null&&e.code==='EA_PROXY_TUNNEL_DENIED'&&e.proxyStatus===403);
});

test('prepared Python transport uses private authenticated calls and retains gateway caching and archive', async t => {
  const dataDir = await temp(t), calls=[];
  const gateway=makeEaGateway({dataDir,gapMs:0,transportUrl:'http://ea-python-transport.railway.internal:8080',transportToken:'r'.repeat(32),proxyUrl:'http://user:password@proxy.example:12321',fetchImpl:async(url,options)=>{calls.push({url,options});return Response.json([match()]);}});
  const result=await gateway.request('clubs/matches',query());
  assert.equal(result.data[0].matchId,'1001');
  assert.equal(calls[0].url.origin,'http://ea-python-transport.railway.internal:8080');
  assert.equal(calls[0].options.headers.authorization,'Bearer '+'r'.repeat(32));
  assert.equal(calls[0].options.proxy,undefined);
  assert.equal(gateway.status().transport,'python-proxy');
  await gateway.request('clubs/matches',query());assert.equal(calls.length,1);
  assert.throws(()=>makeEaGateway({dataDir,transportUrl:'http://public.example',transportToken:'r'.repeat(32)}),/private Railway/);
});

test('gateway coalesces concurrent match reads, caches, archives and preserves per-club player data', async t => {
  const dataDir = await temp(t); let calls = 0; let clock = Date.now();
  const gateway = makeEaGateway({dataDir, gapMs: 0, now: () => clock, fetchImpl: async () => {calls++; return Response.json([match(String(calls))]);}});
  const results = await Promise.all([gateway.request('clubs/matches', query()), gateway.request('clubs/matches', query('18360', 5))]);
  assert.equal(calls, 1); assert.equal(results[0].data[0].players['18360'].p1.rating, '8.5');
  assert.equal((await gateway.request('clubs/matches', query())).cached, true);
  clock += 45001;
  assert.equal((await gateway.request('clubs/matches', query())).data.length, 2);
  assert.equal((await readdir(dataDir)).length, 1);
  assert.equal(calls, 2);
});

test('403 pauses the queue, reports upstream status and does not rotate or retry', async t => {
  const dataDir = await temp(t); let calls = 0;
  const gateway = makeEaGateway({dataDir, gapMs: 0, fetchImpl: async () => {calls++; return new Response('denied', {status: 403, headers: {'Retry-After':'600'}});}});
  const results = await Promise.allSettled([gateway.request('clubs/matches', query()), gateway.request('allTimeLeaderboard/search', new URLSearchParams({clubName: 'Loco Squad'}))]);
  assert.equal(calls, 1);
  assert.ok(results.every(r => r.status === 'rejected' && r.reason.upstreamStatus === 403 && r.reason.retryAt > Date.now()+590000));
  assert.equal(gateway.status().lastFailure.upstreamStatus, 403);
});

test('429 retry-after and proxy failures remain distinct from an empty match list', async t => {
  const dataDir = await temp(t);
  for (const status of [429, 407]) {
    const gateway = makeEaGateway({dataDir, gapMs: 0, fetchImpl: async () => new Response('', {status, headers: {'Retry-After':'60'}})});
    await assert.rejects(gateway.request('clubs/matches', query()), e => e.upstreamStatus === status);
  }
});

test('explicit proxy is only used for fixed EA routes; unsafe queries and malformed payloads fail', async t => {
  const dataDir = await temp(t); const calls = [];
  const gateway = makeEaGateway({dataDir, proxyUrl: 'http://user:secret@proxy.example:1234', gapMs: 0, fetchImpl: async (url, opts) => {calls.push({url, opts}); return Response.json({error:'not a match array'});}});
  await assert.rejects(gateway.request('https://other.example', query()), e => e.status === 404);
  await assert.rejects(gateway.request('clubs/matches', query('../bad')), e => e.status === 400);
  await assert.rejects(gateway.request('clubs/matches', query()), e => e.code === 'INVALID_EA_RESPONSE');
  assert.equal(calls.length, 1); assert.equal(calls[0].url.origin, 'https://proclubs.ea.com');
  assert.equal(calls[0].opts.proxy, 'http://user:secret@proxy.example:1234');
  assert.equal(calls[0].opts.headers.authorization, undefined);
});

test('authenticated search and matches work while legacy import/read and sync scope stay compatible', async t => {
  const dataDir = await temp(t), readToken = 'r'.repeat(32), writeToken = 'w'.repeat(32), syncToken = 's'.repeat(32);
  let upstreamCalls = 0;
  const server = makeServer({dataDir, readToken, writeToken, syncToken, gapMs: 0, fetchImpl: async url => {upstreamCalls++; return Response.json(url.pathname.endsWith('/search') ? [{clubId:'18360',clubInfo:{name:'Loco Squad'}}] : [match()]);}});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {server.closeAllConnections(); return new Promise(resolve => server.close(resolve));});
  const base = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await fetch(base+'/v1/ea/clubs/matches?'+query())).status, 401);
  assert.equal(upstreamCalls, 0);
  const headers = {authorization: 'Bearer '+readToken};
  const search = await (await fetch(base+'/v1/ea/allTimeLeaderboard/search?clubName=Loco%20Squad', {headers})).json();
  assert.equal(search.data[0].clubId, '18360');
  const games = await (await fetch(base+'/v1/ea/clubs/matches?'+query(), {headers})).json();
  assert.equal(games.data[0].players['18360'].p1.goals, '2');
  const params = '?clubId=18360&platform=common-gen5&matchType=friendlyMatch';
  const imported = await fetch(base+'/v1/import'+params, {method: 'POST', headers: {authorization: 'Bearer '+writeToken, 'content-type':'application/json'}, body: JSON.stringify({source:'authorized-json',matches:[match()]})});
  assert.equal(imported.status, 200);
  assert.equal((await (await fetch(base+'/v1/matches'+params, {headers})).json()).matches.length, 1);
  assert.equal((await fetch(base+'/v1/sync?clubId=999', {method:'POST', headers:{authorization:'Bearer '+syncToken}})).status, 403);
});
