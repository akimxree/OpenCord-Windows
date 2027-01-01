import assert from 'node:assert/strict';
import { RemoteInputPacing } from '../src/components/call/remoteInputPacing.ts';

// Deterministic simulator of the actual one-HTTP-request/ACK-at-a-time path.
// Compare the previous post-ACK interval (duration + 16) with the production
// helper, without treating either simulated duration as a network measurement.
function simulate(duration,count){
 const p=new RemoteInputPacing(),q=[],epoch=1,starts=[],sequences=[];let now=0,seq=0;
 for(let i=0;i<count;i++)p.enqueue(q,{kind:'key',vk:13,up:i%2===1},epoch);
 while(q.length){now+=p.wait(epoch,now);const flight=p.begin(epoch,q[0],now);starts.push(now);sequences.push(seq);
   now+=duration;assert.equal(p.finish(flight,{ok:true,rateLimited:false},now),'sent');assert.strictEqual(q[0],flight.action);q.shift();seq++;}
 assert.deepEqual(sequences,Array.from({length:count},(_,i)=>i));
 return starts.slice(1).map((t,i)=>t-starts[i]);
}
for(const duration of [5,80]){
 const intervals=simulate(duration,10),previous=duration+16,newInterval=Math.max(duration,16);
 assert.ok(intervals.every(t=>t===newInterval&&t>=16));
 console.log(`PASS simulated ${duration}ms ACK: prior ${previous}ms → ${newInterval}ms request-start interval; delta ${previous-newInterval}ms per event`);
}
const p=new RemoteInputPacing(),q=[],epoch=7;
const m1={kind:'mouseMove',x:10,y:20},m2={kind:'mouseMove',x:20,y:30},m3={kind:'mouseMove',x:30,y:40};
const down={kind:'mouseButton',left:true,down:true,x:30,y:40},up={...down,down:false};
const kd={kind:'key',vk:13,up:false},ku={...kd,up:true};
p.enqueue(q,m1,epoch);let flight=p.begin(epoch,q[0],0);
p.enqueue(q,m2,epoch);p.enqueue(q,m3,epoch);p.enqueue(q,down,epoch);p.enqueue(q,up,epoch);p.enqueue(q,kd,epoch);p.enqueue(q,ku,epoch);
assert.deepEqual(q,[m1,m3,down,up,kd,ku]);assert.strictEqual(flight.action,m1);
assert.equal(p.finish(flight,{ok:false,rateLimited:true},80),'retry');assert.equal(p.wait(epoch,80),250);
// Rate-limited and ambiguous ACK failures both pin the exact action/seq.
flight=p.begin(epoch,q[0],330);assert.strictEqual(flight.action,m1);
assert.equal(p.finish(flight,{ok:false,rateLimited:false},410),'retry');assert.equal(p.wait(epoch,410),500);
flight=p.begin(epoch,q[0],910);assert.strictEqual(flight.action,m1);
assert.equal(p.finish(flight,{ok:true,rateLimited:false},990),'sent');assert.strictEqual(q.shift(),m1);
let now=990,sequences=[],seq=1,done=[];
while(q.length){now+=p.wait(epoch,now);flight=p.begin(epoch,q[0],now);done.push(flight.action);sequences.push(seq++);now+=5;assert.equal(p.finish(flight,{ok:true,rateLimited:false},now),'sent');q.shift();}
assert.deepEqual(done,[m3,down,up,kd,ku]);assert.deepEqual(sequences,[1,2,3,4,5]);
console.log('PASS pinned exact retry on 429/interrupted ACK, pending move coalescing, click and key press/release ordering');
// A burst beginning after an empty queue is still paced within this epoch.
p.enqueue(q,m1,epoch);assert.equal(p.wait(epoch,now),11);flight=p.begin(epoch,q[0],now+11);
// Revoke/account swap clears old UI queue and advances epoch while ACK is pending.
const fresh=[],nextEpoch=epoch+1;p.reset(nextEpoch);assert.equal(p.finish(flight,{ok:true,rateLimited:false},now+12),'stale');assert.equal(p.wait(nextEpoch,now+12),0);p.enqueue(fresh,down,nextEpoch);
assert.equal(p.finish(flight,{ok:true,rateLimited:false},now+13),'stale');assert.deepEqual(fresh,[down]);
const freshFlight=p.begin(nextEpoch,fresh[0],now+13);assert.strictEqual(freshFlight.action,down);assert.equal(p.finish(freshFlight,{ok:true,rateLimited:false},now+18),'sent');assert.strictEqual(fresh.shift(),down);
console.log('PASS explicit revoke clears pinned action immediately, pacing persists across drain, old ACK cannot alter new queue');
const p2=new RemoteInputPacing(),q2=[],e2=1;p2.enqueue(q2,kd,e2);let t=0;
for(const expected of [250,500,1000,2000,2000,2000]){const f=p2.begin(e2,q2[0],t);t+=10;assert.equal(p2.finish(f,{ok:false,rateLimited:true},t),'retry');assert.equal(p2.wait(e2,t),expected);assert.strictEqual(f.action,kd);t+=expected;}
console.log('PASS existing exponential rate-limit backoff and cap unchanged');
const p3=new RemoteInputPacing(),q3=[],e3=1;p3.enqueue(q3,up,e3);t=0;
for(let i=1;i<=6;i++){const f=p3.begin(e3,q3[0],t);t+=10;const outcome=p3.finish(f,{ok:false,rateLimited:false},t);assert.equal(outcome,i===6?'stop':'retry');assert.strictEqual(f.action,up);if(i<6){assert.equal(p3.wait(e3,t),250*i);t+=250*i;}}
console.log('PASS six non-rate failures still stop; critical release is never coalesced or silently dropped by pacing');
