import { createServer } from 'node:http';
import { createHash, timingSafeEqual, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_STORED = 2000;
const MAX_BATCH = 100;
const platforms = new Set(['common-gen5','common-gen4','ps5','ps4','xbox-series-xs','xboxone','pc']);
const types = new Set(['friendlyMatch','leagueMatch','playoffMatch']);
export function proxyFromEnv(env) {
  if (env.EA_PROXY_URL) return env.EA_PROXY_URL;
  if (!env.EA_PROXY_USERNAME && !env.EA_PROXY_PASSWORD) return '';
  if (!env.EA_PROXY_USERNAME || !env.EA_PROXY_PASSWORD) throw new Error('Both EA_PROXY_USERNAME and EA_PROXY_PASSWORD are required');
  const host = env.EA_PROXY_HOST || 'geo.iproyal.com';
  const port = env.EA_PROXY_PORT || '12321';
  if (!/^[a-zA-Z0-9.-]+$/.test(host) || !/^[0-9]{1,5}$/.test(port) || Number(port)<1 || Number(port)>65535) throw new Error('Invalid EA proxy host or port');
  const url = new URL('http://' + host + ':' + port);
  url.username = encodeURIComponent(env.EA_PROXY_USERNAME); url.password = encodeURIComponent(env.EA_PROXY_PASSWORD);
  return url.href;
}
const digest = s => createHash('sha256').update(s).digest();
function authorized(header, token) {
  return typeof token === 'string' && token.length >= 32 && typeof header === 'string' && timingSafeEqual(digest(header), digest('Bearer '+ token));
}
function key(club, platform, type) {
  if (!/^\d{1,20}$/.test(club) || !platforms.has(platform) || !types.has(type)) throw Object.assign(new Error('Invalid clubId, platform or matchType'), {status:400});
  return `${platform}-${club}-${type}.json`;
}
function validate(m, clubId) {
  return m && typeof m === 'object' && typeof m.matchId === 'string' && /^\d{1,30}$/.test(m.matchId) && Number.isSafeInteger(Number(m.timestamp)) && Number(m.timestamp)>0 && Number(m.timestamp)<Date.now()/1000+3600 && m.clubs && Object.hasOwn(m.clubs,clubId) && m.players && Object.hasOwn(m.players,clubId) && typeof m.players[clubId] === 'object' && m.players[clubId]!==null;
}
async function readBody(req) {
  const chunks=[]; let bytes=0;
  for await (const chunk of req) { bytes+=chunk.length; if(bytes>MAX_BYTES) throw Object.assign(new Error('Import exceeds 5 MiB'),{status:413}); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {throw Object.assign(new Error('Invalid JSON'),{status:400});}
}
function send(res,status,value,headers={}) { res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers});res.end(JSON.stringify(value)); }
const importAssets = {"/":{"content":"<!doctype html><html lang=\"de\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Loco EA Connect</title><link rel=\"stylesheet\" href=\"/import.css\"><main><h1>Loco EA Connect</h1><p>Freigegebene Spielberichte importieren</p><form id=\"import\"><label>Club-ID<input id=\"club\" required pattern=\"[0-9]{1,20}\" inputmode=\"numeric\" placeholder=\"20835\"></label><label>Plattform<select id=\"platform\"><option value=\"common-gen5\">PS5 / Xbox Series / PC</option><option value=\"common-gen4\">PS4 / Xbox One</option></select></label><label>Spieltyp<select id=\"type\"><option value=\"friendlyMatch\">Freundschaft / Liga / Cup</option><option value=\"leagueMatch\">EA-Liga</option><option value=\"playoffMatch\">EA-Playoff</option></select></label><label>Schreibschlüssel (CONNECT_WRITE_TOKEN aus Railway)<input id=\"token\" type=\"password\" required autocomplete=\"off\"></label><label>JSON-Datei<input id=\"file\" type=\"file\" accept=\".json,application/json\"></label><label>Oder JSON-Text<textarea id=\"json\" rows=\"7\" placeholder=\"Vollständige Spielberichte als JSON\"></textarea></label><label class=\"check\"><input id=\"authorized\" type=\"checkbox\" required> Ich bin zur Verwendung und Speicherung dieser Daten berechtigt.</label><button>Spielberichte importieren</button><output id=\"result\" aria-live=\"polite\"></output></form></main><script src=\"/import.js\" defer></script></html>","type":"text/html; charset=utf-8"},"/import.css":{"content":"*{box-sizing:border-box}body{margin:0;background:#111014;color:#f5f2f4;font:16px system-ui,sans-serif}main{max-width:660px;margin:32px auto;padding:24px}h1{font-size:30px;margin:0;color:#e3b758}p{color:#bdb8c1;margin:8px 0 24px}form{display:grid;gap:14px}label{display:grid;gap:6px}input,select,textarea,button{font:inherit;color:inherit;background:#211e25;border:1px solid #554f58;border-radius:8px;padding:12px;width:100%}textarea{resize:vertical}.check{display:flex;align-items:flex-start;gap:10px}.check input{width:auto;margin-top:5px}button{background:#e3b758;color:#13100b;font-weight:700;cursor:pointer}button:disabled{opacity:.5}output{white-space:pre-wrap;overflow-wrap:anywhere}","type":"text/css; charset=utf-8"},"/import.js":{"content":"'use strict';const el=id=>document.getElementById(id);el('import').addEventListener('submit',async e=>{e.preventDefault();const button=e.target.querySelector('button');const result=el('result');button.disabled=true;result.textContent='Import läuft …';try{const file=el('file').files[0];if(file&&file.size>5*1024*1024)throw Error('Datei ist größer als 5 MiB.');const input=file?await file.text():el('json').value;const value=JSON.parse(input);const matches=Array.isArray(value)?value:value.matches;if(!Array.isArray(matches)||!matches.length)throw Error('Keine Spielberichte in der JSON-Datei.');if(matches.some(m=>m.manualImport))throw Error('Unvollständige Testberichte sind nicht zulässig.');const clubId=el('club').value.trim();const url=new URL('/v1/import',location.origin);for(const [k,v] of Object.entries({clubId,platform:el('platform').value,matchType:el('type').value}))url.searchParams.set(k,v);const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+el('token').value},body:JSON.stringify({source:'authorized-json',matches}),redirect:'error'});const body=await response.json();if(!response.ok)throw Error(body.error||'HTTP '+response.status);result.textContent='Erfolgreich: '+body.added+' neue, '+(body.replaced||0)+' vervollständigte, '+body.total+' gespeicherte Spiele.';el('token').value='';}catch(err){result.textContent='Import fehlgeschlagen: '+err.message;}finally{button.disabled=false;}});","type":"application/javascript; charset=utf-8"}};
export function makeEaGateway({dataDir, proxyUrl = '', transportUrl = '', transportToken = '', fetchImpl = globalThis.fetch, gapMs = 1000, now = Date.now}) {
  if (transportUrl) {
    const url = new URL(transportUrl);
    if (url.protocol !== 'http:' || !url.hostname.endsWith('.railway.internal') || url.username || url.password || transportToken.length < 32) throw new Error('Python transport requires a private Railway URL and an authentication token');
  }
  if (proxyUrl) {
    let proxy; try { proxy = new URL(proxyUrl); } catch { throw new Error('EA_PROXY_URL is invalid'); }
    if (!['http:', 'https:'].includes(proxy.protocol) || !proxy.hostname) throw new Error('EA_PROXY_URL must use HTTP or HTTPS');
  }
  const cache = new Map(), inFlight = new Map();
  let tail = Promise.resolve(), nextAt = 0, blockedUntil = 0, blockedStatus = 0;
  let lastSuccessAt = null, lastFailure = null;
  const failure = (status, upstreamStatus, code, message, retryAt = 0) => Object.assign(new Error(message), {status, upstreamStatus, code, retryAt});
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  function retryAt(response, minimum) {
    const raw = response.headers.get('retry-after');
    const seconds = raw === null ? NaN : Number(raw);
    const until = Number.isFinite(seconds) ? now() + seconds * 1000 : Date.parse(raw || '');
    return Math.max(now() + minimum, Number.isFinite(until) ? until : 0);
  }
  function requestSpec(path, params) {
    const platform = params.get('platform') || 'common-gen5';
    if (!platforms.has(platform)) throw failure(400, null, 'INVALID_PLATFORM', 'Invalid platform');
    if (path === 'allTimeLeaderboard/search') {
      const name = (params.get('clubName') || '').trim();
      if (!name || name.length > 100) throw failure(400, null, 'INVALID_CLUB_NAME', 'Club name must contain 1–100 characters');
      return {params: {platform, clubName: name}, ttl: 300000};
    }
    if (path === 'members/stats') {
      const clubId = params.get('clubId') || '';
      if (!/^[0-9]{1,20}$/.test(clubId)) throw failure(400, null, 'INVALID_CLUB_ID', 'One numeric clubId value is required');
      return {params: {platform, clubId}, ttl: 300000};
    }
    if (path === 'clubs/info' || path === 'clubs/matches') {
      const clubId = params.get('clubIds') || '';
      if (!/^\d{1,20}$/.test(clubId)) throw failure(400, null, 'INVALID_CLUB_ID', 'One numeric clubIds value is required');
      if (path === 'clubs/info') return {params: {platform, clubIds: clubId}, ttl: 300000};
      const type = params.get('matchType') || 'friendlyMatch';
      const count = Number(params.get('maxResultCount') || 50);
      if (!types.has(type) || !Number.isInteger(count) || count < 1 || count > 200) throw failure(400, null, 'INVALID_MATCH_QUERY', 'Invalid match type or count');
      return {params: {platform, clubIds: clubId, matchType: type, maxResultCount: 50}, count, ttl: 45000};
    }
    throw failure(404, null, 'UNKNOWN_EA_ROUTE', 'EA route is not supported');
  }
  async function archive(spec, matches) {
    const clubId = spec.params.clubIds;
    if (!matches.every(m => validate(m, clubId) && Object.keys(m.clubs).length === 2)) throw failure(502, null, 'INVALID_EA_MATCHES', 'EA returned invalid match reports');
    const file = join(dataDir, 'ea-' + key(clubId, spec.params.platform, spec.params.matchType));
    let old = {matches: []};
    try { old = JSON.parse(await readFile(file, 'utf8')); } catch(e) { if (e.code !== 'ENOENT') throw e; }
    const byId = new Map(old.matches.map(m => [m.matchId, m]));
    for (const match of matches) {
      const previous = byId.get(match.matchId);
      const players = {...previous?.players};
      for (const [id, rows] of Object.entries(match.players || {})) players[id] = {...players[id], ...rows};
      byId.set(match.matchId, {...previous, ...match, players});
    }
    const merged = [...byId.values()].sort((a,b) => Number(b.timestamp)-Number(a.timestamp)).slice(0, MAX_STORED);
    await mkdir(dataDir, {recursive: true});
    const tmp = file + '.' + randomUUID() + '.tmp';
    await writeFile(tmp, JSON.stringify({source: 'ea-api', updatedAt: new Date(now()).toISOString(), matches: merged}), {mode: 0o600});
    await rename(tmp, file);
    return merged;
  }
  async function upstream(path, spec) {
    const run = async () => {
      if (now() < blockedUntil) throw failure(503, blockedStatus, 'EA_ACCESS_PAUSED', 'EA access is paused after a rejected request', blockedUntil);
      if (nextAt > now()) await pause(nextAt - now());
      if (now() < blockedUntil) throw failure(503, blockedStatus, 'EA_ACCESS_PAUSED', 'EA access is paused after a rejected request', blockedUntil);
      const url = transportUrl ? new URL('/v1/ea/' + path, transportUrl) : new URL('https://proclubs.ea.com/api/fc/' + path);
      for (const [key, value] of Object.entries(spec.params)) url.searchParams.set(key, String(value));
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), transportUrl ? 30000 : 20000);
      try {
        const response = await fetchImpl(url, {headers: {accept: 'application/json', ...(transportUrl ? {authorization:'Bearer '+transportToken} : {})}, signal: controller.signal, redirect: 'error', ...(!transportUrl && proxyUrl ? {proxy: proxyUrl} : {})});
        if (!response.ok) {
          if (response.status === 403 || response.status === 429) {
            blockedStatus = response.status;
            blockedUntil = retryAt(response, response.status === 403 ? 300000 : 60000);
          }
          throw failure(502, response.status, 'EA_HTTP_ERROR', 'EA returned HTTP ' + response.status, blockedUntil > now() ? blockedUntil : 0);
        }
        let payload; try { payload = await response.json(); } catch { throw failure(502, null, 'INVALID_EA_JSON', 'EA did not return valid JSON'); }
        if ((path === 'clubs/matches' || path === 'allTimeLeaderboard/search') && !Array.isArray(payload)) throw failure(502, null, 'INVALID_EA_RESPONSE', 'EA returned an unexpected response');
        if (path === 'clubs/info' && (!payload || Array.isArray(payload) || typeof payload !== 'object' || !payload[spec.params.clubIds])) throw failure(404, null, 'EA_CLUB_NOT_FOUND', 'EA club ID was not found');
        if (path === 'members/stats' && (!payload || !Array.isArray(payload.members))) throw failure(502, null, 'INVALID_EA_RESPONSE', 'EA returned an unexpected members response');
        if (path === 'clubs/matches') payload = await archive(spec, payload);
        lastSuccessAt = new Date(now()).toISOString(); lastFailure = null;
        return {source: 'ea-api', updatedAt: lastSuccessAt, stale: false, data: payload};
      } catch(error) {
        const safe = error?.status && error?.code && Object.hasOwn(error, 'upstreamStatus') ? error
          : error?.code === 'ERR_PROXY_TUNNEL' ? Object.assign(failure(502, null, 'EA_PROXY_TUNNEL_DENIED', 'IPRoyal refused the HTTPS tunnel (HTTP ' + (Number(error.status)||'unknown') + ')'), {proxyStatus:Number(error.status)||null})
          : failure(502, null, error?.name === 'AbortError' ? 'EA_TIMEOUT' : 'EA_TRANSPORT_ERROR', error?.name === 'AbortError' ? 'EA request timed out' : 'EA connection failed; check proxy settings and credentials');
        lastFailure = {at: new Date(now()).toISOString(), code: safe.code, upstreamStatus: safe.upstreamStatus, retryAt: safe.retryAt};
        console.warn('[ea-connect]', JSON.stringify({path, ...lastFailure}));
        throw safe;
      } finally { clearTimeout(timer); nextAt = now() + gapMs; }
    };
    const task = tail.then(run, run); tail = task.catch(() => {}); return task;
  }
  return {
    status: () => ({transport: transportUrl ? 'python-proxy' : proxyUrl ? 'proxy' : 'direct', lastSuccessAt, lastFailure, retryAt: blockedUntil > now() ? blockedUntil : null, cacheEntries: cache.size}),
    async request(path, params) {
      const spec = requestSpec(path, params), cacheKey = path + '?' + new URLSearchParams(spec.params);
      let result;
      const hit = cache.get(cacheKey);
      if (hit && now() - hit.at < spec.ttl) result = {...hit.result, cached: true};
      else {
        if (!inFlight.has(cacheKey)) {
          const task = upstream(path, spec).then(value => {
            cache.delete(cacheKey); cache.set(cacheKey, {at: now(), result: value});
            if (cache.size > 1000) cache.delete(cache.keys().next().value);
            return value;
          }).finally(() => inFlight.delete(cacheKey));
          inFlight.set(cacheKey, task);
        }
        result = await inFlight.get(cacheKey);
      }
      return spec.count ? {...result, data: result.data.slice(0, spec.count)} : result;
    },
  };
}

export function makeServer({dataDir,readToken,writeToken,syncToken,proxyUrl = '',transportUrl = '',fetchImpl = globalThis.fetch, gapMs = 1000}) {
  const ea = makeEaGateway({dataDir, proxyUrl, transportUrl, transportToken:readToken, fetchImpl, gapMs});
  const queue=new Map(), buckets=new Map();
  function limit(name,max) {const now=Date.now(); let b=buckets.get(name);if(!b||now-b.start>=60000){b={start:now,count:0};buckets.set(name,b);}return ++b.count<=max;}
  async function load(file) {try{return JSON.parse(await readFile(file,'utf8'));}catch(e){if(e.code==='ENOENT')return {updatedAt:null,matches:[]};throw e;}}
  function serialize(file,fn){const prior=queue.get(file)||Promise.resolve();const task=prior.catch(()=>{}).then(fn);queue.set(file,task);task.finally(()=>{if(queue.get(file)===task)queue.delete(file);}).catch(()=>{});return task;}
  return createServer(async(req,res)=>{try{
    const url=new URL(req.url,'http://localhost');
    if(req.method==='GET' && Object.hasOwn(importAssets,url.pathname)){const a=importAssets[url.pathname];res.writeHead(200,{'Content-Type':a.type,'Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});return res.end(a.content);}
    if(req.method==='GET'&&url.pathname==='/health')return send(res,200,{ok:true,mode:'ea-gateway',version:3,transport:ea.status().transport,syncConfigured:!!syncToken,configured:!!readToken&&!!writeToken});
    if(url.pathname.startsWith('/v1/ea/')) {
      if(req.method!=='GET')return send(res,405,{error:'Method not allowed'});
      if(!authorized(req.headers.authorization,readToken))return send(res,401,{error:'Unauthorized'});
      if(!limit('ea',120))return send(res,429,{error:'Rate limit'}, {'Retry-After':'60'});
      if(url.pathname==='/v1/ea/status')return send(res,200,ea.status());
      return send(res,200,await ea.request(url.pathname.slice('/v1/ea/'.length),url.searchParams));
    }
    if(!['/v1/matches','/v1/import','/v1/sync'].includes(url.pathname))return send(res,404,{error:'Not found'});
    const sync=url.pathname==='/v1/sync'; const write=sync||url.pathname==='/v1/import';
    if(req.method!==(write?'POST':'GET'))return send(res,405,{error:'Method not allowed'});
    if(!authorized(req.headers.authorization,sync?syncToken:write?writeToken:readToken))return send(res,401,{error:'Unauthorized'});
    if(!limit(sync?'sync':write?'write':'read',sync?30:write?12:120))return send(res,429,{error:'Rate limit'}, {'Retry-After':'60'});
    const clubId=url.searchParams.get('clubId')||'',platform=url.searchParams.get('platform')||'common-gen5',type=url.searchParams.get('matchType')||'friendlyMatch';
    const file=join(dataDir,key(clubId,platform,type));
    if(sync && (!['18360','492736'].includes(clubId)||platform!=='common-gen5'||type!=='friendlyMatch'))return send(res,403,{error:'Sync scope denied'});
    if(write){
      if(!String(req.headers['content-type']||'').includes('application/json'))return send(res,415,{error:'JSON expected'});
      const body=await readBody(req);
      if(!body||!Array.isArray(body.matches)||!body.matches.length||body.matches.length>MAX_BATCH||!body.matches.every(m=>validate(m,clubId)))return send(res,400,{error:'Invalid match batch or club mismatch'});
      if(sync && (body.source!=='authorized-json'||!body.matches.every(m=>!m.manualImport&&Object.keys(m.clubs).length===2&&Object.keys(m.clubs).every(c=>m.players?.[c]&&Object.keys(m.players[c]).length>0))))return send(res,400,{error:'Complete match reports required'});
      if(!['authorized-json','licensed-provider'].includes(body.source))return send(res,400,{error:'Approved source label required'});
      const result=await serialize(file,async()=>{
        const existing=await load(file);const map=new Map(existing.matches.map(m=>[m.matchId,m]));let added=0,replaced=0;
        for(const m of body.matches){if(!map.has(m.matchId)){map.set(m.matchId,m);added++;}else if(map.get(m.matchId).manualImport&&!m.manualImport&&Object.keys(m.clubs).length===2&&Object.keys(m.clubs).every(c=>m.players?.[c]&&Object.keys(m.players[c]).length>0)){map.set(m.matchId,m);replaced++;}}
        const matches=[...map.values()].sort((a,b)=>Number(b.timestamp)-Number(a.timestamp)||String(b.matchId).localeCompare(String(a.matchId))).slice(0,MAX_STORED);
        const next={updatedAt:new Date().toISOString(),source:body.source,matches};
        await mkdir(dataDir,{recursive:true});const tmp=file+'.'+randomUUID()+'.tmp';await writeFile(tmp,JSON.stringify(next),{mode:0o600});await rename(tmp,file);return {added,replaced,total:matches.length,updatedAt:next.updatedAt};
      });
      return send(res,200,result);
    }
    const requested=Number(url.searchParams.get('limit')||10);if(!Number.isInteger(requested)||requested<1||requested>200)return send(res,400,{error:'Invalid limit (1–200)'});
    const stored=await load(file);if(!stored.updatedAt)return send(res,503,{error:'No imported data',matches:[],updatedAt:null});
    return send(res,200,{clubId,platform,matchType:type,updatedAt:stored.updatedAt,source:stored.source,stale:Date.now()-Date.parse(stored.updatedAt)>30*60*1000,matches:stored.matches.slice(0,requested)});
  }catch(e){const status=e.status||500;if(status===500)console.error('Storage/server error:',e.name,e.code||'');if(!res.headersSent)send(res,status,{error:status===500?'Internal error':e.message,...(e.code?{code:e.code,upstreamStatus:e.upstreamStatus,retryAt:e.retryAt||null}:{})},e.retryAt?{'Retry-After':String(Math.max(1,Math.ceil((e.retryAt-Date.now())/1000)))}:{});else res.end();}});
}
if(import.meta.main || (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)){
 const server=makeServer({dataDir:process.env.DATA_DIR||'/data',readToken:process.env.CONNECT_READ_TOKEN,writeToken:process.env.CONNECT_WRITE_TOKEN,syncToken:process.env.CONNECT_SECRETARY_SYNC_TOKEN,proxyUrl:proxyFromEnv(process.env),transportUrl:process.env.EA_PYTHON_TRANSPORT_URL||''});
 server.listen(Number(process.env.PORT||3000),'0.0.0.0',()=>console.log('Loco EA Connect ready: ea-gateway'));
}

