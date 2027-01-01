import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const url=process.env.OPENCORD_URL??'http://127.0.0.1:1461/';
const exe=process.env.CHROME_PATH??'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
function fixture(locale){
  localStorage.setItem('opencord.locale',locale);
  const self={id:'11111111-1111-4111-8111-111111111111',username:'schedule_test',displayName:'QA Local',status:'online'};
  const peer={id:'22222222-2222-4222-8222-222222222222',username:'peer',displayName:'QA Receiver',status:'online'};
  const conversationId='33333333-3333-4333-8333-333333333333';
  const history=[{id:'m1',senderId:peer.id,content:'Existing message',createdAt:new Date(Date.now()-10000).toISOString()}];
  const rows=[];const calls=[];const callbacks=new Map(),events=new Map();let seq=1;
  window.qa={rows,calls,history,failNext:false,emit:(name,payload)=>{for(const handler of events.get(name)||[])callbacks.get(handler)?.({event:name,id:handler,payload});},due(id){const item=rows.find(row=>row.id===id);item.nextDueAt=Date.now()-100;}};
  const clone=v=>structuredClone(v);const row=id=>{const value=rows.find(item=>item.id===id);if(!value)throw Error('Missing fixture row');return value};
  window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(name,id){events.set(name,(events.get(name)||[]).filter(v=>v!==id));}};
  window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(cb){const id=seq++;callbacks.set(id,cb);return id;},unregisterCallback(id){callbacks.delete(id);},convertFileSrc(p){return p;},invoke:async(cmd,args={})=>{
    calls.push({cmd,args:clone(args)});
    switch(cmd){
      case 'auth_restore':return self;
      case 'server_config_get':return {current:'https://example.invalid'};
      case 'conversations_list':return [{conversationId,peer,lastMessage:history.at(-1),updatedAt:history.at(-1).createdAt,pinned:false,clearedAt:null,pinnedMessageIds:[]}];
      case 'messages_direct':return {conversationId,peer,messages:clone(history)};
      case 'messages_history':return [];
      case 'conversation_preferences':return {clearedAt:null,pinned:false,pinnedMessageIds:[]};
      case 'presence_list':case 'local_outbox_load':case 'attachments_list':case 'messages_reactions':case 'messages_receipts':case 'p2p_controls_load':return [];
      case 'friends_overview':return {friends:[],incoming:[],outgoing:[],blocked:[]};
      case 'check_updates':return {available:false};
      case 'scheduled_list':assertOwner(args);return clone(rows);
      case 'scheduled_create':{assertOwner(args);const d=args.draft;const item={id:crypto.randomUUID(),revision:1,target:d.target,targetLabel:d.targetLabel,text:d.text,intervalMinutes:d.intervalMinutes,nextDueAt:d.dueAt,state:'active',occurrence:null,lastSentAt:null,lastError:null,createdAt:Date.now(),updatedAt:Date.now()};rows.push(item);return clone(item);}
      case 'scheduled_update':{assertOwner(args);const r=row(args.id);if(r.revision!==args.expectedRevision)throw Error('stale');Object.assign(r,{target:args.draft.target,targetLabel:args.draft.targetLabel,text:args.draft.text,intervalMinutes:args.draft.intervalMinutes,nextDueAt:args.draft.dueAt,revision:r.revision+1});return clone(r);}
      case 'scheduled_set_state':{assertOwner(args);const r=row(args.id);if(r.revision!==args.expectedRevision)throw Error('stale');r.state=args.state;r.revision+=1;if(r.state==='cancelled')r.nextDueAt=null;return clone(r);}
      case 'scheduled_delete':{assertOwner(args);const index=rows.findIndex(r=>r.id===args.id);rows.splice(index,1);return null;}
      case 'scheduled_claim_due':{assertOwner(args);const r=rows.find(r=>r.state==='active'&&r.target.kind==='direct'&&args.directOnline&&r.nextDueAt<=Date.now()&&(!r.occurrence||r.occurrence.retryAt<=Date.now()&&(!r.occurrence.leaseUntil||r.occurrence.leaseUntil<=Date.now())));if(!r)return null;r.revision+=1;r.occurrence={clientId:r.occurrence?.clientId??crypto.randomUUID(),dueAt:r.nextDueAt,attempt:(r.occurrence?.attempt??0)+1,retryAt:Date.now(),leaseUntil:Date.now()+120000,claimId:crypto.randomUUID()};return clone(r);}
      case 'messages_send':{if(args.ownerId!==self.id)throw Error('wrong owner');if(window.qa.failNext){window.qa.failNext=false;throw Error('simulated network error');}const existing=history.find(m=>m.clientId===args.clientId);if(existing)return existing;const msg={id:'sent-'+args.clientId,clientId:args.clientId,senderId:self.id,content:args.content,createdAt:new Date().toISOString(),reactions:[],receipts:[]};history.push(msg);return clone(msg);}
      case 'scheduled_mark_failed':{assertOwner(args);const r=row(args.id);if(r.revision!==args.expectedRevision||r.occurrence.clientId!==args.clientId||r.occurrence.claimId!==args.claimId)throw Error('bad ack');r.revision+=1;r.lastError='Delivery was not confirmed';r.occurrence.leaseUntil=null;r.occurrence.claimId=null;r.occurrence.retryAt=Date.now()+1000;return clone(r);}
      case 'scheduled_mark_sent':{assertOwner(args);const r=row(args.id);if(r.revision!==args.expectedRevision||r.occurrence.clientId!==args.clientId||r.occurrence.claimId!==args.claimId)throw Error('bad ack');const due=r.occurrence.dueAt;r.revision+=1;r.lastSentAt=Date.now();r.lastError=null;r.occurrence=null;if(r.intervalMinutes===null){r.state='completed';r.nextDueAt=null;}else{const interval=r.intervalMinutes*60000;r.nextDueAt=due+(Math.floor((Date.now()-due)/interval)+1)*interval;}return clone(r);}
      case 'plugin:event|listen':events.set(args.event,[...(events.get(args.event)||[]),args.handler]);return args.handler;
      default:return null;
    }
  }};
  function assertOwner(args){if(args.accountId!==self.id)throw Error('wrong schedule account');}
}
const browser=await chromium.launch({executablePath:exe,headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});
let pass=0;const check=(label,condition)=>{assert.ok(condition,label);console.log('PASS '+label);pass++;};
try{
 for(const c of [{width:1284,height:755,locale:'en'},{width:960,height:640,locale:'ru'}]){
  const page=await browser.newPage({viewport:{width:c.width,height:c.height}});const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  await page.addInitScript(fixture,c.locale);await page.goto(url+'?platform=desktop');await page.locator('.stage-name').filter({hasText:'QA Receiver'}).waitFor();await page.waitForFunction(()=>window.qa.calls.some(x=>x.cmd==='scheduled_list'));
  const composer=page.locator('.composer-zone textarea').first();await composer.fill('Once only — QA');await page.locator('.composer-tool--schedule').first().click();const modal=page.locator('.oc-dialog--schedule');await modal.waitFor();check(c.width+' prefilled text and time input',await modal.locator('textarea').inputValue()==='Once only — QA'&&await modal.locator('input[type=datetime-local]').count()===1);
  const rect=await modal.boundingBox();check(c.width+' modal stays inside viewport',rect.x>=0&&rect.y>=0&&rect.x+rect.width<=c.width+1&&rect.y+rect.height<=c.height+1);
  await modal.locator('.oc-dialog__footer .oc-button--primary').click();await modal.waitFor({state:'hidden'});check(c.width+' save schedules without immediate send',await page.evaluate(()=>window.qa.rows.length===1&&!window.qa.calls.some(c=>c.cmd==='messages_send')));check(c.width+' clears only saved composer draft',await composer.inputValue()==='');
  await composer.fill('Recurring — QA');await page.locator('.composer-tool--schedule').first().click();await modal.waitFor();await modal.locator('.oc-schedule-mode button').nth(1).click();await modal.locator('input[type=number]').fill('0');await modal.locator('.oc-dialog__footer .oc-button--primary').click();await modal.locator('[role=alert]').waitFor();check(c.width+' invalid recurrence rejected',await page.evaluate(()=>window.qa.rows.length===1));await modal.locator('input[type=number]').fill('2');await modal.locator('select').selectOption('hours');await modal.locator('.oc-dialog__footer .oc-button--primary').click();await modal.waitFor({state:'hidden'});check(c.width+' recurring interval stored as 120min',await page.evaluate(()=>window.qa.rows[1].intervalMinutes===120));
  await page.locator('.rail-item').filter({has:page.locator('svg.lucide-calendar-clock')}).click();const view=page.locator('.oc-scheduled-page');await view.waitFor();check(c.width+' one-time tab shows exact recipient/text',await view.locator('.oc-scheduled-card').count()===1&&(await view.innerText()).includes('Once only — QA')&&(await view.innerText()).includes('QA Receiver'));
  await view.locator('.oc-schedule-mode button').nth(1).click();check(c.width+' recurring tab separates messages',await view.locator('.oc-scheduled-card').count()===1&&(await view.innerText()).includes('Recurring — QA'));
  await view.locator('.oc-scheduled-actions button').nth(0).click();await modal.waitFor();await modal.locator('input[type=number]').fill('3');await modal.locator('.oc-dialog__footer .oc-button--primary').click();await modal.waitFor({state:'hidden'});check(c.width+' edit preserves target and updates interval',await page.evaluate(()=>window.qa.rows[1].intervalMinutes===180&&window.qa.rows[1].targetLabel==='QA Receiver'));
  await view.locator('.oc-scheduled-actions button').nth(1).click();await page.waitForFunction(()=>window.qa.rows[1].state==='paused');check(c.width+' pause works',await page.evaluate(()=>window.qa.rows[1].state==='paused'));await view.locator('.oc-scheduled-actions button').nth(1).click();await page.waitForFunction(()=>window.qa.rows[1].state==='active');await view.locator('.oc-scheduled-actions button').last().click();const confirm=page.locator('.oc-dialog--sm').last();await confirm.waitFor();await confirm.locator('.oc-dialog__footer .oc-button--danger').click();await page.waitForFunction(()=>window.qa.rows[1].state==='cancelled');check(c.width+' cancel confirmation works',await page.evaluate(()=>window.qa.rows[1].state==='cancelled'));
  await view.locator('.oc-schedule-mode button').nth(0).click();await page.evaluate(()=>{window.qa.due(window.qa.rows[0].id);window.dispatchEvent(new Event('focus'));});await page.waitForTimeout(1700);check(c.width+' due while offline remains queued',await page.evaluate(()=>!window.qa.calls.some(c=>c.cmd==='messages_send')));
  await page.evaluate(()=>{window.qa.failNext=true;window.qa.emit('ws-status','connected');});await page.waitForFunction(()=>window.qa.calls.some(c=>c.cmd==='scheduled_mark_failed'));await page.waitForFunction(()=>window.qa.rows[0].state==='completed',{timeout:15000});check(c.width+' confirmed retry completes',await page.evaluate(()=>window.qa.history.filter(m=>m.content==='Once only — QA').length===1));const sent=await page.evaluate(()=>window.qa.calls.filter(c=>c.cmd==='messages_send').map(c=>c.args));check(c.width+' retry uses same stable id and exact conversation',sent.length===2&&sent[0].clientId===sent[1].clientId&&sent.every(a=>a.conversationId==='33333333-3333-4333-8333-333333333333'));
  check(c.width+' no page errors',errors.length===0);await page.close();
 }
 console.log('Scheduled-message UI:',pass,'passes');
}finally{await browser.close();}