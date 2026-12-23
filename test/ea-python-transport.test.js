'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const {EventEmitter}=require('node:events');
const transportPath=path.join(__dirname,'../src/infrastructure/ea-python-transport.js');
const transportSource=fs.readFileSync(transportPath,'utf8');
const clientSource=fs.readFileSync(path.join(__dirname,'../src/domain/team-of-the-tournament/ea-clubs-client.js'),'utf8');
function transport(result){
 const calls=[];
 const spawn=(bin,args,options)=>{
  const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr={resume(){}};child.kill=()=>{};
  child.stdin=new EventEmitter();child.stdin.end=input=>{calls.push({bin,args,options,job:JSON.parse(input)});process.nextTick(()=>{child.stdout.emit('data',Buffer.from(typeof result==='string'?result:JSON.stringify(result)));child.emit('close',0);});};return child;
 };
 const context={module:{exports:{}},require:n=>n==='node:child_process'?{spawn}:require(n),__dirname:path.dirname(transportPath),process:{env:{PATH:'/bin',HTTP_PROXY:'secret',EA_PROXY_URL:'secret',LOCO_EA_CONNECT_READ_TOKEN:'secret',DISCORD_TOKEN:'secret'}},setTimeout,clearTimeout,Buffer,console};
 vm.runInNewContext(transportSource,context);return {api:context.module.exports,calls};
}
function client(response){
 const calls=[];
 const context={module:{exports:{}},require:n=>{assert.ok(n.includes('ea-python-transport'));return {checkPython:async()=>({proxyEnabled:false}),fetchWithPython:async(url)=>{calls.push(url);return {ok:true,json:async()=>typeof response==='function'?response(url):response};}};},URL,AbortController,setTimeout,clearTimeout,console:{warn(){}},fetch:()=>{throw Error('JavaScript HTTP fallback is forbidden');},process:{env:{LOCO_EA_CONNECT_URL:'https://old-connect.example',LOCO_EA_CONNECT_READ_TOKEN:'unused'}}};
 vm.runInNewContext(clientSource,context);return {api:context.module.exports,calls};
}
test('Python transport uses fixed endpoints, passes no service credentials and preserves EA status',async()=>{
 const {api,calls}=transport({ok:false,status:403,retryAfter:'600',error:'EA denied'});
 const response=await api.fetchWithPython(new URL('https://proclubs.ea.com/api/fc/clubs/matches?clubIds=18360&platform=common-gen5&matchType=friendlyMatch&maxResultCount=10'));
 assert.equal(response.status,403);assert.equal(response.headers.get('retry-after'),'600');
 assert.equal(calls[0].bin,'python3');assert.ok(calls[0].args[0].endsWith('ea_transport.py'));
 assert.equal(calls[0].job.params.clubIds,'18360');
 assert.equal(Object.keys(calls[0].options.env).some(k=>/proxy|token|connect/i.test(k)),false);
 await assert.rejects(api.fetchWithPython(new URL('https://other.example/api/fc/clubs/matches')),/Unzulässige/);
});
test('aborted and malformed Python responses fail without a JavaScript fallback',async()=>{
 const t=transport('not-json');
 await assert.rejects(t.api.fetchWithPython(new URL('https://proclubs.ea.com/api/fc/allTimeLeaderboard/search?clubName=Test')),/gültige/);
 const c=new AbortController();c.abort();
 await assert.rejects(t.api.fetchWithPython(new URL('https://proclubs.ea.com/api/fc/clubs/matches'),{signal:c.signal}),e=>e.name==='AbortError');
 assert.equal(t.calls.length,1);
});
test('team registration resolves the current club through Python even with legacy Connect variables',async()=>{
 const {api,calls}=client([{clubId:'18360',clubInfo:{name:'Loco Squad'}}]);
 const club=await api.resolveClub('Loco Squad');assert.equal(club.clubId,'18360');assert.equal(club.platform,'common-gen5');
 assert.equal(calls[0].pathname,'/api/fc/allTimeLeaderboard/search');assert.equal(calls[0].searchParams.get('clubName'),'Loco Squad');
});
test('TOTT receives raw match IDs and per-player statistics; requests respect EA ten-game limit',async()=>{
 const raw=[{matchId:'123',timestamp:1798030000,clubs:{'18360':{goals:'2'},'2':{goals:'1'}},players:{'18360':{'9':{playername:'Test',rating:'8',goals:'2'}}}}];
 const {api,calls}=client(raw);const matches=await api.getFriendlyMatches('18360','common-gen5',50,{fresh:true});
 assert.equal(matches[0].matchId,'123');assert.equal(matches[0].players['18360']['9'].rating,'8');
 assert.equal(calls[0].searchParams.get('maxResultCount'),'10');
});
