import assert from 'node:assert/strict';
import {createRecordedExpiryClock,pruneExpiredRecorded,recordedExpiryDeadlines,scheduleRecordedExpiry,RECORDED_EXPIRY_RECHECK_MS} from '../src/features/p2p/recordedExpiry.ts';
const MAX=253_402_300_799_999;const ordinary={id:'ordinary',viewOnce:false,expiresAt:MAX};const once=(id,deadline)=>({id,viewOnce:true,expiresAt:deadline});
function fake(initial=1000){let now=initial,visible=true,id=0,scheduled=0,cleared=0;const timers=new Map();const clock={now:()=>now,visible:()=>visible,set(fn,delay){scheduled++;const key=++id;timers.set(key,{at:now+delay,fn});return key;},clear(key){if(timers.delete(key))cleared++;}};return {clock,timers,get scheduled(){return scheduled;},get cleared(){return cleared;},setVisible(value){visible=value;},jump(value){now=value;},advance(ms){const end=now+ms;while(true){const next=[...timers].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;now=next[1].at;timers.delete(next[0]);next[1].fn();}now=end;}};}
let count=0;const pass=(ok,label)=>{assert.ok(ok,label);count++;console.log('PASS '+label);};
{
 const clock=fake(),calls=[];const rows=[ordinary];const expiry=scheduleRecordedExpiry(recordedExpiryDeadlines(rows),now=>calls.push(now),clock.clock);clock.advance(120000);pass(clock.scheduled===0&&clock.timers.size===0&&calls.length===0,'ordinary-only receives no timer and no updates after two minutes');pass(pruneExpiredRecorded(rows,clock.clock.now())===rows,'unchanged array identity retained');expiry.dispose();
}
{
 const clock=fake(),calls=[];let rows=[ordinary,once('first',1500),once('second',2500)];const expiry=scheduleRecordedExpiry(recordedExpiryDeadlines(rows),now=>{calls.push(now);rows=pruneExpiredRecorded(rows,now);},clock.clock);
 pass(clock.timers.size===1&&[...clock.timers.values()][0].at===1500,'one nearest-deadline timer');clock.advance(499);pass(calls.length===0,'nothing updates before expiry');clock.advance(1);pass(calls.join(',')==='1500'&&rows.length===2&&rows[0]===ordinary,'first exact expiry prunes one entry only');clock.advance(1000);pass(calls.join(',')==='1500,2500'&&rows.length===1&&clock.timers.size===0,'second expiry stops timer, ordinary stays');expiry.dispose();
}
{
 const clock=fake(),calls=[];const expiry=scheduleRecordedExpiry(recordedExpiryDeadlines([ordinary,once('far',1000000)]),now=>calls.push(now),clock.clock);clock.advance(RECORDED_EXPIRY_RECHECK_MS*2);pass(calls.length===0&&clock.timers.size===1&&clock.scheduled===3,'far bounded rechecks do not trigger renders');clock.setVisible(false);expiry.recheck();pass(clock.timers.size===0,'hiding cancels timeout immediately');clock.advance(2000000);pass(calls.length===0,'hidden surface has no timer or updates');clock.setVisible(true);expiry.recheck();pass(calls.length===1&&clock.timers.size===0,'restore synchronously prunes expired finite media');expiry.dispose();
}
{
 const clock=fake(),calls=[];clock.setVisible(false);const open=once('dialog',1100),viewer=once('viewer',1200);const expiry=scheduleRecordedExpiry(recordedExpiryDeadlines([ordinary],open,viewer),n=>calls.push(n),clock.clock);pass(clock.scheduled===0,'initially hidden surface schedules nothing even with viewer');clock.jump(1300);clock.setVisible(true);expiry.recheck();pass(calls.join(',')==='1300'&&clock.timers.size===0,'masked dialog/viewer expiry checked immediately on restore');expiry.dispose();expiry.recheck();pass(clock.scheduled===0,'disposed timer cannot restart');
}
{
 let wall=10000,mono=0;const now=createRecordedExpiryClock(()=>wall,()=>mono);wall=5000;mono=100;pass(now()===10100,'wall rollback cannot extend existing view');wall=20000;mono=105;pass(now()===20000,'forward wall jump wins');const bad=once('invalid',MAX);pass(recordedExpiryDeadlines([bad])[0]===0&&pruneExpiredRecorded([bad],0).length===0,'invalid protected sentinel fails closed');
}
console.log('Recorded expiry instrumented: '+count+' checks passed');
