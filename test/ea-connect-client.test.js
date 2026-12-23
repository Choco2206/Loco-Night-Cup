'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../src/domain/team-of-the-tournament/ea-clubs-client.js'), 'utf8');
function client(fetchImpl, env = {}) {
  const context = {module:{exports:{}}, URL, AbortController, setTimeout, clearTimeout, fetch:fetchImpl, console, process:{env:{LOCO_EA_CONNECT_URL:'https://connect.example',LOCO_EA_CONNECT_READ_TOKEN:'read-secret',...env}}};
  vm.runInNewContext(source, context); return context.module.exports;
}
test('registration search and tracker match queries use EA Connect exclusively', async () => {
  const calls = [];
  const api = client(async (url, opts) => {
    calls.push({url, opts});
    return {ok:true,json:async()=>({source:'ea-api',stale:false,updatedAt:new Date().toISOString(),data:url.pathname.endsWith('/search') ? [{clubId:'18360',clubInfo:{name:'Loco Squad'}}] : [{matchId:'100',players:{'18360':{p1:{rating:'8'}}}}]})};
  });
  assert.equal((await api.resolveClub('Loco Squad')).clubId, '18360');
  assert.equal((await api.getFriendlyMatches('18360'))[0].players['18360'].p1.rating, '8');
  assert.equal(calls.length, 2);
  assert.ok(calls.every(c => c.url.origin === 'https://connect.example' && c.opts.headers.authorization === 'Bearer read-secret'));
});
test('upstream 403 and retry deadline survive transport through Connect without direct fallback', async () => {
  let calls = 0; const retryAt = Date.now()+300000;
  const api = client(async () => {calls++; return {ok:false,status:502,json:async()=>({upstreamStatus:403,retryAt,code:'EA_HTTP_ERROR'})};});
  await assert.rejects(api.getFriendlyMatches('18360'), e => e.status===403 && e.retryAt===retryAt);
  assert.equal(calls, 1);
});
test('partial configuration and stale or malformed responses are explicit errors', async () => {
  const api = client(async()=>{throw Error('must not fetch');}, {LOCO_EA_CONNECT_READ_TOKEN:''});
  await assert.rejects(api.searchClubs('Example'), /unvollständig/);
  const stale = client(async()=>({ok:true,json:async()=>({source:'ea-api',stale:true,data:[]})}));
  await assert.rejects(stale.getFriendlyMatches('18360'), /keine aktuellen/);
});
