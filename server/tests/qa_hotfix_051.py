"""OpenCord 0.5.1 backend journey, only loopback disposable PostgreSQL/API."""
import json, os, urllib.request, urllib.error, subprocess, uuid
from websockets.sync.client import connect
BASE = 'http://127.0.0.1:'+os.environ.get('QA_PORT','55440')
DBPORT = os.environ.get('QA_DBPORT','55439')
PSQL = os.environ.get('QA_PSQL','psql')
DBNAME = os.environ.get('QA_DBNAME','qa051')
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
PASSWORD = 'qa-Only-Pass-0123'
SUFFIX = uuid.uuid4().hex[:8]
def req(m,p,t=None,b=None,status=200):
 h={} if b is None else {'Content-Type':'application/json'}
 if t:h['Authorization']='Bearer '+t
 r=urllib.request.Request(BASE+p, method=m, headers=h,data=None if b is None else json.dumps(b).encode())
 try:r=OPENER.open(r,timeout=10)
 except urllib.error.HTTPError as e:r=e
 with r:
  d=r.read();assert r.status==status,(m,p,r.status,status,d[:200]);return json.loads(d) if d else None
def register(name):
 return req('POST','/auth/register',b={'username':name+SUFFIX,'displayName':name,'password':PASSWORD})
def login(user):
 return req('POST','/auth/login',b={'username':user['user']['username'],'password':PASSWORD})['token']
def peer(a,b):
 req('POST','/friends/request',a['token'],{'userId':b['user']['id']},204)
 req('POST','/friends/'+a['user']['id']+'/accept',b['token'],{},204)
 return req('POST','/messages/direct',a['token'],{'userId':b['user']['id']})['conversationId']
def send(token,c,text,client=None,status=201):
 body={'conversation_id':c,'content':text}
 if client:body['client_id']=client
 return req('POST','/messages',token,body,status)
def ids(token):return {x['conversationId'] for x in req('GET','/messages/conversations',token)}
def pref(token,c):return req('GET',f'/messages/conversations/{c}/preferences',token)
def msgs(token,c):return [x['id'] for x in req('GET',f'/messages/conversations/{c}',token)['messages']]
def history(token,c):return [x['id'] for x in req('GET','/messages?conversation_id='+c,token)]
assert req('GET','/health/ready')['status']=='ready'
a,b,c,q=map(register,['alice','bob','carol','zqrexact'])
at,bt,ct,qt=[x['token'] for x in [a,b,c,q]]
ac=peer(a,b);other=peer(a,c);p=f'/messages/conversations/{ac}'
other_msg=send(ct,other,'other')['id']
# Search query is intentionally buried among >20 decoys sorted before the real username.
# Direct SQL inserts only synthetic decoys into a local fresh DB, not real users or credentials.
target=q['user']['username']
seed="INSERT INTO users (id,username,display_name,password_hash) SELECT gen_random_uuid(), 'adeco' || i || '%s', '%s', 'qa-synthetic-no-login' FROM generate_series(1,25) i;" % (SUFFIX,target)
subprocess.run([PSQL,'-h','127.0.0.1','-p',DBPORT,'-d',DBNAME,'-v','ON_ERROR_STOP=1','-c',seed],check=True,capture_output=True)
hits=req('GET','/users/search?q='+target,at)
assert len(hits)==20 and hits[0]['username']==target and sum(x['username']==target for x in hits)==1, hits[:2]
assert not any(x['id']==a['user']['id'] for x in req('GET','/users/search?q='+a['user']['username'],at))
req('POST','/friends/request',at,{'userId':q['user']['id']},204)
req('POST','/friends/request',at,{'userId':q['user']['id']},204)
assert [x['id'] for x in req('GET','/friends',at)['outgoing']]==[q['user']['id']]
assert req('GET','/friends',qt)['incoming'][0]['id']==a['user']['id']
req('POST','/friends/'+a['user']['id']+'/block',qt,{},204)
assert not any(x['id']==q['user']['id'] for x in req('GET','/users/search?q='+target,at))
req('POST','/friends/request',at,{'userId':q['user']['id']},400)
print('PASS exact QR lookup priority over 25 decoys, self and blocked exclusion, one pending request (not automatic acceptance)')
# Header clear must not hide. The partner should remain unaffected.
m=send(at,ac,'old')['id']; req('PUT',f'/messages/{m}/pin',at,{'pinned':True})
assert pref(at,ac)['pinnedMessageIds']==[m] and not pref(bt,ac)['pinnedMessageIds']
r=req('POST',p+'/clear',at)  # legacy native clients send no body and no Content-Type
assert 'hiddenAt' in r and r['hiddenAt'] is None and r['clearedAt'] and not r['pinnedMessageIds']
assert ac in ids(at) and ac in ids(bt) and msgs(at,ac)==[] and msgs(bt,ac)==[m]
print('PASS header clear retains chat, pin personal and removed, peer unchanged')
# Personal hide/deletion clears only own history and persists across independent session.
client=str(uuid.uuid4()); old=send(at,ac,'old-before-hide',client)['id']
req('POST',p+'/clear',ct,{'hideChat':True},404)
with connect(BASE.replace('http://','ws://')+'/ws',additional_headers={'Authorization':'Bearer '+at},proxy=None) as ws:
 r=req('POST',p+'/clear',at,{'hideChat':True})
 assert r['hiddenAt'] and r['clearedAt']
 import time
 till=time.monotonic()+5
 while time.monotonic()<till:
  e=json.loads(ws.recv(timeout=max(.1,till-time.monotonic())))
  if e.get('event')=='conversation.preferences' and e.get('conversationId')==ac:
   assert e['recipientId']==a['user']['id'] and e['preferences']['hiddenAt']==r['hiddenAt'];break
 else:raise AssertionError('missing own hide preference WS event')
at2=login(a)
assert ac not in ids(at) and ac not in ids(at2) and ac in ids(bt) and other in ids(at)
assert req('GET','/messages/direct',at2)['conversationId']==other
assert req('GET','/messages/direct?user_id='+b['user']['id'],at2)['conversationId']==ac
assert ac not in ids(at2) and pref(at2,ac)['hiddenAt']
req('PATCH',p+'/preferences',at2,{'hidden':True},400)
assert msgs(at,ac)==[] and old in msgs(bt,ac)
assert pref(bt,ac).get('hiddenAt') is None
send(at,ac,'old-before-hide',client,409)
assert ac not in ids(at2)
print('PASS personal hide persistent across login, scoped WS, unrelated chat preserved, old retry cannot resurrect')
# New visible messages should resurrect on recipient device and preserve cutoff.
new=send(bt,ac,'new-visible')['id']
assert ac in ids(at2) and msgs(at,ac)==[new] and old not in history(at,ac) and pref(at,ac)['hiddenAt'] is None
print('PASS new peer message restores personal hidden chat without old history')
# Explicit re-open restores chat only for caller; preserving existing pin state.
req('POST',p+'/clear',at2,{'hideChat':True})
assert ac not in ids(at2)
req('PATCH',p+'/preferences',ct,{'hidden':False},404)
r=req('PATCH',p+'/preferences',at2,{'hidden':False}); assert r.get('hiddenAt') is None
assert ac in ids(at2) and not msgs(at2,ac)
print('PASS authenticated explicit reopen with no old history; third party rejected')
# Shared hide is a distinct confirmed operation; both users and new device.
old2=send(bt,ac,'old-both')['id']
req('POST',p+'/clear-both',at,{'hideChat':True},400)
assert ac in ids(at) and ac in ids(bt)
req('POST',p+'/clear-both',ct,{'hideChat':True,'confirmBoth':True},404)
r=req('POST',p+'/clear-both',at,{'hideChat':True,'confirmBoth':True});assert r['hiddenAt']
bt2=login(b)
assert ac not in ids(at2) and ac not in ids(bt2) and other in ids(at2)
assert msgs(at2,ac)==msgs(bt2,ac)==[] and pref(bt2,ac)['hiddenAt']
assert msgs(ct,other)==[other_msg]
# One user explicitly reopens; not the other until new message.
req('PATCH',p+'/preferences',bt2,{'hidden':False})
assert ac in ids(bt2) and ac not in ids(at2)
new2=send(bt2,ac,'after-both')['id']
assert ac in ids(at2) and ac in ids(bt2) and msgs(at2,ac)==msgs(bt2,ac)==[new2] and all(pref(t,ac)['hiddenAt'] is None for t in (at2,bt2))
print('PASS confirmed shared hide, both sessions persist, one-sided reopen, new message restores peer')
# Attachment upload should restore the conversation too, atomically with the new message.
req('POST',p+'/clear-both',at,{'hideChat':True,'confirmBoth':True})
assert ac not in ids(at2) and ac not in ids(bt2)
u=urllib.request.Request(BASE+'/attachments?conversation_id='+ac+'&filename=qa.txt',data=b'qa disposable',method='POST',headers={'Authorization':'Bearer '+bt2,'Content-Type':'text/plain'})
with OPENER.open(u,timeout=10) as result:
 assert result.status==201; attachment=json.loads(result.read())
assert ac in ids(at2) and ac in ids(bt2) and all(pref(t,ac)['hiddenAt'] is None for t in (at2,bt2))
assert msgs(at2,ac)==msgs(bt2,ac)==[attachment['message']['id']]
print('PASS new attachment restores chat for both participants')
