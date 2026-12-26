'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('fs');
const vm=require('vm');
const {EmbedBuilder,Collection}=require('discord.js');
const {status,winnerSide}=require('../utils/knockout-dashboard-renderer');
test('only confirmed matches highlight a winner; explicit winner resolves drawn scores',()=>{
  const m={home:{teamId:'h'},away:{teamId:'a'},status:'pending_confirmation',result:{homeGoals:3,awayGoals:1},winner:{teamId:'h'}};
  assert.equal(winnerSide(m),null);assert.match(status(m)[0],/ausstehend/);
  m.status='confirmed';assert.equal(winnerSide(m),'home');m.result={homeGoals:1,awayGoals:1};m.winner={teamId:'a'};assert.equal(winnerSide(m),'away');
  m.status='admin_decision_required';assert.equal(winnerSide(m),null);assert.match(status(m)[0],/Admin/);
});
function harness(fails=false){
  let state={liveSchedule:{publicRebuildKey:'friday:cycle:v1',currentEventKey:'friday',cycleKey:'cycle',headerMessageId:'header',groupMessageIds:{},knockoutMessageIds:{final:'final'}}};
  const edits=[],sends=[]; const event={eventKey:'friday',label:'Freitag',cycle:{cycleKey:'cycle'},knockout:{status:'active',rounds:{final:{matches:[{home:{displayName:'A'},away:{displayName:'B'},status:'open'}]}}}};
  const messages=new Collection(['header','final'].map(id=>[id,{id,edit:async payload=>{edits.push({id,payload});return{id};}}]));
  const channel={id:'live',messages:{fetch:async id=>messages.get(id)},send:async payload=>{sends.push(payload);return{id:'sent'};}};
  const deps={
    'discord.js':{EmbedBuilder},'../../app/constants':{EVENT_KEYS:['friday'],GROUP_KEYS:[]},
    '../../storage':{FILES:{messages:'messages'},readJson:f=>f==='messages'?state:{channels:{liveScheduleChannelId:'live'}},updateJson:(_,d,fn)=>{state=fn(state);}},
    '../../storage/defaults':{createSettingsDefault:()=>({}),createMessagesDefault:()=>({})},'../../app/async-coalescer':{enqueueCoalesced:(_,fn)=>fn()},
    '../events/bomber-x-loco-config':{isBomberXLocoEvent:()=>false},'../events/event-repository':{readEventData:()=>event},'../groups/group-results':{},'../teams/team-service':{},'../groups/group-embeds':{},'../../../utils/league-phase-renderer':{},'../groups/group-dashboard':{},'../checkins/checkin-schedule':{},
    '../knockout/knockout-dashboard':{buildKnockoutDashboardPayload:async(e,k,r)=>{if(fails)throw Error('offline');const p={attachments:[],files:[{attachment:Buffer.from('image'),name:'ko-final.jpg'}]};Object.defineProperty(p,'dashboardKey',{value:JSON.stringify(r.matches)});return p;}},
  };
  const ctx={module:{exports:{}},require:id=>{if(!deps[id])throw Error(id);return deps[id];},console:{warn(){},log(){}},Date,setTimeout,clearTimeout};
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/domain/live-schedule/live-schedule-service'),'utf8'),ctx);
  return{event,edits,sends,refresh:()=>ctx.module.exports.refreshLiveSchedule({channels:{fetch:async()=>channel}},'friday',event)};
}
test('KO graphics update in place, skip identical snapshots and refresh after confirmation',async()=>{
  const h=harness();await h.refresh();await h.refresh();assert.equal(h.edits.filter(e=>e.id==='final').length,1);assert.equal(h.sends.length,0);
  const payload=h.edits.find(e=>e.id==='final').payload;assert.equal(payload.embeds[0].toJSON().description,undefined);assert.equal(payload.embeds[0].toJSON().image.url,'attachment://ko-final.jpg');assert.equal(payload.attachments.length,0);
  Object.assign(h.event.knockout.rounds.final.matches[0],{status:'confirmed',result:{homeGoals:2,awayGoals:1}});await h.refresh();assert.equal(h.edits.filter(e=>e.id==='final').length,2);
});
test('renderer failure keeps results available as text and clears old attachments',async()=>{
  const h=harness(true);await h.refresh();const payload=h.edits.find(e=>e.id==='final').payload;assert.match(payload.embeds[0].toJSON().description,/A vs B/);assert.equal(payload.attachments.length,0);assert.equal(h.sends.length,0);
});
