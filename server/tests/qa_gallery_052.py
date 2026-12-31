"""Authenticated attachment gallery integration test. Only use fresh loopback disposable DB/API."""
import os, json, urllib.request, urllib.error, urllib.parse, uuid, subprocess, datetime
BASE='http://127.0.0.1:'+os.environ.get('QA_PORT','55440'); PSQL=os.environ.get('QA_PSQL','psql'); DBPORT=os.environ.get('QA_DBPORT','55439'); DBNAME=os.environ.get('QA_DBNAME','qa052')
O=urllib.request.build_opener(urllib.request.ProxyHandler({})); PASS='qa-Only-Pass-0123'; SUFFIX=uuid.uuid4().hex[:8]
def req(m,p,t=None,b=None,status=200,raw=False):
 h={}; data=None
 if t:h['Authorization']='Bearer '+t
 if b is not None:
  if isinstance(b,bytes):h['Content-Type']='text/plain';data=b
  else:h['Content-Type']='application/json';data=json.dumps(b).encode()
 try:r=O.open(urllib.request.Request(BASE+p,method=m,headers=h,data=data),timeout=15)
 except urllib.error.HTTPError as e:r=e
 with r:
  d=r.read();assert r.status==status,(m,p,r.status,status,d[:200]);return d if raw or status>=400 else (json.loads(d) if d else None)
def reg(n):return req('POST','/auth/register',b={'username':n+SUFFIX,'displayName':n,'password':PASS})
def pair(a,b):
 req('POST','/friends/request',a['token'],{'userId':b['user']['id']},204);req('POST','/friends/'+a['user']['id']+'/accept',b['token'],{},204)
 return req('POST','/messages/direct',a['token'],{'userId':b['user']['id']})['conversationId']
def upload(c,t,n):
 b=f'qa-gallery disposable {n}'.encode();d=req('POST','/attachments?conversation_id='+c+'&filename='+urllib.parse.quote(f'qa-{n}.txt'),t,b,201);return d['attachment']['id'],d['message']['id'],b
def page(c,t,limit=None,cursor=None,status=200):
 q={};
 if limit is not None:q['limit']=str(limit)
 if cursor is not None:q['cursor']=cursor
 return req('GET','/messages/conversations/'+c+'/attachments'+('?' + urllib.parse.urlencode(q) if q else ''),t,status=status)
def getmessage(c,t,m,status=200):return req('GET','/messages/conversations/'+c+'/messages/'+m,t,status=status)
def aid(x):return x['attachment']['id']
def mids(x):return x['message']['id']
def validate(items):
 for x in items:
  assert set(x)=={'attachment','message'}
  a,m=x['attachment'],x['message'];assert a['messageId']==m['id'];assert m.get('deletedAt') is None;assert m.get('reactions')==[] and m.get('receipts')==[]
  assert not any('storage' in k.lower() for k in a) and not any('storage' in k.lower() for k in m)
  assert a['sizeBytes']>0 and a['originalFilename'].startswith('qa-')
def all_items(c,t,limit=11):
 seen=set();rows=[];cursor=None
 while True:
  p=page(c,t,limit,cursor);new=p['items'];validate(new);assert not seen.intersection(map(aid,new));seen.update(map(aid,new));rows.extend(new);cursor=p['nextCursor'];
  if cursor is None:break
  assert new and len(rows)<1000
 return rows
assert req('GET','/health/ready')['status']=='ready'
a,b,c=map(reg,['galleryalice','gallerybob','gallerycarol']);at,bt,ct=[u['token'] for u in (a,b,c)];ab=pair(a,b);ac=pair(a,c)
cipher='OCMDE2:synthetic-ciphertext-for-regression'
oldpin=req('POST','/messages',at,{'conversation_id':ab,'content':cipher},201)['id']
req('PUT','/messages/'+oldpin+'/pin',at,{'pinned':True})
records=[upload(ab,at if i%2==0 else bt,i) for i in range(54)]
assert getmessage(ab,at,oldpin)['content']==cipher==getmessage(ab,bt,oldpin)['content']
getmessage(ab,ct,oldpin,404);getmessage(ac,at,oldpin,404);getmessage(ab,at,str(uuid.uuid4()),404)
print('PASS authorized scoped older pin exact ciphertext, nonmember/cross-chat/random 404')
other=upload(ac,ct,'other');
# Tie timestamp across four attachments in middle of page. Update only disposable DB.
tieids=[records[i][0] for i in (15,16,17,18)]; sql="UPDATE attachments SET created_at=(SELECT created_at FROM attachments WHERE id='%s') WHERE id IN (%s);"%(tieids[0],','.join("'%s'"%x for x in tieids))
subprocess.run([PSQL,'-h','127.0.0.1','-p',DBPORT,'-d',DBNAME,'-v','ON_ERROR_STOP=1','-c',sql],check=True,capture_output=True)
p=page(ab,at);assert len(p['items'])==30 and p['nextCursor'];validate(p['items']);p50=page(ab,at,50);assert len(p50['items'])==50 and p50['nextCursor'];
for n in (0,-1,51,'bad'):page(ab,at,n,status=400)
page(ab,at,30,'not-an-opaque-cursor',400);page(ab,ct,status=404);page(ab,None,status=401)
# Other conversation is authorized for A, but cursor derived from AB must not be used in AC.
page(ac,at,30,p['nextCursor'],400)
# Both authorized members see same intact ordered gallery with stable tie-break.
rows=all_items(ab,at,7);assert len(rows)==54 and set(map(aid,rows))=={i[0] for i in records};assert list(map(aid,rows))==list(map(aid,all_items(ab,bt,13)))
key=lambda x:(datetime.datetime.fromisoformat(x['attachment']['createdAt'].replace('Z','+00:00')),uuid.UUID(aid(x)))
assert rows==sorted(rows,key=key,reverse=True)
assert [aid(x) for x in rows if aid(x) in tieids]==sorted(tieids,reverse=True)
assert [aid(x) for x in page(ac,at)['items']]==[other[0]]
print('PASS 54 attachments, exact default/max page, stable order ties, no duplicate page items, member/nonmember/invalid-scope cursor guards')
# New item after starting page session should not duplicate/slide into remaining older page; refresh reveals it.
first=page(ab,at,10);new=upload(ab,at,'fresh');later=page(ab,at,50,first['nextCursor']);assert new[0] not in list(map(aid,later['items'])) and not set(map(aid,first['items']))&set(map(aid,later['items'])) and len(later['items'])==44
assert aid(page(ab,at,1)['items'][0])==new[0]
assert req('GET','/attachments/'+new[0],bt,raw=True)==new[2];req('GET','/attachments/'+new[0],ct,status=404)
print('PASS new upload appears on refresh not older cursor, authorized file download only')
# Delete a message by its author and ensure gallery + direct bytes are gone.
one=records[0];req('DELETE','/messages/'+one[1],at,status=200);assert one[0] not in map(aid,all_items(ab,at));req('GET','/attachments/'+one[0],bt,status=404);getmessage(ab,at,one[1],404);getmessage(ab,bt,one[1],404)
print('PASS deleted attachment excluded for both')
# Personal clear only caller; peer retains old visible items. Old cursors remain scoped but empty after cutoff.
oldcursor=page(ab,at,1)['nextCursor'];req('POST','/messages/conversations/'+ab+'/clear',at);assert page(ab,at)['items']==[] and len(all_items(ab,bt))==54;assert page(ab,at,20,oldcursor)['items']==[];req('GET','/attachments/'+new[0],at,status=404)
getmessage(ab,at,oldpin,404);assert getmessage(ab,bt,oldpin)['content']==cipher
post=upload(ab,bt,'post-personal');assert [aid(x) for x in page(ab,at)['items']]==[post[0]]
print('PASS personal clear excludes all prior attachments and old cursor, peer unaffected, new upload visible')
# Shared clear removes both, third conversation unaffected, no file access.
req('POST','/messages/conversations/'+ab+'/clear-both',at,{'confirmBoth':True});assert not page(ab,at)['items'] and not page(ab,bt)['items'];assert [aid(x) for x in page(ac,at)['items']]==[other[0]];req('GET','/attachments/'+post[0],bt,status=404)
getmessage(ab,at,oldpin,404);getmessage(ab,bt,oldpin,404);getmessage(ab,bt,post[1],404)
post2=upload(ab,at,'post-shared');assert [aid(x) for x in page(ab,at)['items']]==[post2[0]]==[aid(x) for x in page(ab,bt)['items']]
print('PASS shared clear excludes all old gallery items, unrelated untouched, new upload reappears for both')
