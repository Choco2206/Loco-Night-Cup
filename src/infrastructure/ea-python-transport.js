'use strict';
const {spawn}=require('node:child_process');
const path=require('node:path');

function runJob(job,signal){
 return new Promise((resolve,reject)=>{
  if(signal?.aborted)return reject(Object.assign(new Error('EA request aborted'),{name:'AbortError'}));
  const env={};
  for(const key of ['PATH','LANG','LC_ALL','HOME','SSL_CERT_FILE','SSL_CERT_DIR'])if(process.env[key])env[key]=process.env[key];
  env.PYTHONUNBUFFERED='1';env.PYTHONDONTWRITEBYTECODE='1';
  const child=spawn(process.env.EA_PYTHON_BIN||'python3',[path.resolve(__dirname,'../../ea_transport.py')],{env,stdio:['pipe','pipe','pipe']});
  let output='',bytes=0,settled=false;
  const finish=(error,result)=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);error?reject(error):resolve(result);};
  const abort=()=>{child.kill('SIGKILL');finish(Object.assign(new Error('EA request aborted'),{name:'AbortError'}));};
  const timer=setTimeout(()=>{child.kill('SIGKILL');finish(Object.assign(new Error('EA Python request timed out'),{name:'AbortError'}));},25000);
  signal?.addEventListener('abort',abort,{once:true});
  child.on('error',()=>finish(new Error('Der Python-Abruf konnte nicht gestartet werden. Bitte Deployment prüfen.')));
  child.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes>8*1024*1024){child.kill('SIGKILL');finish(new Error('EA-Antwort ist zu groß.'));}else output+=chunk;});
  child.stderr.resume();
  child.on('close',code=>{
   if(settled)return;
   if(code!==0)return finish(new Error('Der Python-Abruf wurde unerwartet beendet.'));
   let result;try{result=JSON.parse(output);}catch{return finish(new Error('Python lieferte keine gültige EA-Antwort.'));}
   if(typeof result?.ok!=='boolean')return finish(new Error('Python lieferte ein ungültiges Antwortformat.'));
   finish(null,result);
  });
  child.stdin.on('error',()=>{});
  child.stdin.end(JSON.stringify(job));
 });
}

async function fetchWithPython(url,options={}){
 const allowed=new Set(['allTimeLeaderboard/search','currentSeasonLeaderboard/search','clubs/matches','members/stats']);
 const endpoint=url.pathname.replace(/^\/api\/fc\//,'');
 if(url.origin!=='https://proclubs.ea.com'||!allowed.has(endpoint))throw new Error('Unzulässige EA-Adresse.');
 const result=await runJob({endpoint,params:Object.fromEntries(url.searchParams)},options.signal);
 return {ok:result.ok,status:Number(result.status)||502,headers:{get:name=>name.toLowerCase()==='retry-after'?result.retryAfter||null:null},json:async()=>result.data};
}
async function checkPython(){
 const result=await runJob({endpoint:'health',params:{}});
 if(!result.ok||result.data?.proxyEnabled!==false)throw new Error('EA-Python-Laufzeit nicht verfügbar.');
 console.log('[ea-clubs] Python '+result.data.python+' bereit · direkter Abruf ohne Proxy');
 return result.data;
}
module.exports={fetchWithPython,checkPython};
