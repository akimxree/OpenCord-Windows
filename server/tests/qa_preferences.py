"""Integration smoke against a throwaway local PostgreSQL/API instance only."""
import json
import urllib.request
import urllib.error
import uuid
import os

BASE = "http://127.0.0.1:" + os.environ.get("QA_PORT", "55430")
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

def request(method, path, body=None, token=None, expected=200):
    headers = {"Content-Type": "application/json"}
    if token: headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(BASE + path, method=method, headers=headers,
        data=None if body is None else json.dumps(body).encode())
    try:
        response = opener.open(req, timeout=15)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        raw = response.read()
        if response.status != expected:
            raise AssertionError(f"{method} {path}: expected {expected}, got {response.status}: {raw[:250]!r}")
        return (json.loads(raw) if raw else None), response.headers

assert request("GET", "/health/ready")[0]["status"] == "ready"
suffix = uuid.uuid4().hex[:8]
def register(name):
    result, _ = request("POST", "/auth/register", {
        "username": name + suffix, "displayName": name, "password": "qa-Only-Pass-0123"})
    return result["user"]["id"], result["token"]
request("POST", "/auth/register", {"username":"Upper"+suffix,"displayName":"bad","password":"qa-Only-Pass-0123"}, expected=400)
a, at = register("alice")
b, bt = register("bob")
c, ct = register("carol")
request("POST","/friends/request", {"userId":b},at,204)
request("POST",f"/friends/{a}/accept", {},bt,204)
conversation = request("POST","/messages/direct",{"userId":b},at)[0]["conversationId"]
path = f"/messages/conversations/{conversation}"
prefs = path+"/preferences"
msg = request("POST","/messages",{"conversation_id":conversation,"content":"qa-first"},at,201)[0]
mid=msg["id"]
assert request("GET",prefs, token=at)[0] == {"pinned":False,"clearedAt":None,"hiddenAt":None,"pinnedMessageIds":[]}
assert request("PATCH",prefs,{"pinned":True},at)[0]["pinned"]
assert request("GET",prefs,token=bt)[0]["pinned"] is False
assert request("PUT",f"/messages/{mid}/pin",{"pinned":True},at)[0]["pinnedMessageIds"] == [mid]
assert request("GET",prefs,token=bt)[0]["pinnedMessageIds"] == []
summary = request("GET","/messages/conversations",token=at)[0][0]
assert summary["conversationId"]==conversation and summary["pinned"] and summary["pinnedMessageIds"]==[mid]
request("GET",prefs,token=ct,expected=404)
request("PATCH",prefs,{"pinned":True},ct,404)
request("POST",path+"/clear",{},ct,404)
request("PUT",f"/messages/{mid}/pin",{"pinned":True},ct,404)
result,_=request("POST",path+"/clear",{},at)
assert result["clearedAt"] and result["pinnedMessageIds"] == []
assert request("GET",path,token=at)[0]["messages"] == []
assert request("GET",path,token=bt)[0]["messages"][0]["id"]==mid
assert request("GET","/messages?conversation_id="+conversation,token=at)[0] == []
request("PUT",f"/messages/{mid}/pin",{"pinned":True},at,404)
new = request("POST","/messages",{"conversation_id":conversation,"content":"qa-new"},bt,201)[0]
assert [m["id"] for m in request("GET",path,token=at)[0]["messages"]] == [new["id"]]
assert len(request("GET",path,token=bt)[0]["messages"])==2

# Shared clearing is a separate explicit operation, scoped to direct members.
# A third user/chat must remain unaffected; old attachments and send retries
# must not resurrect the cleared conversation.
request("POST","/friends/request", {"userId":c},at,204)
request("POST",f"/friends/{a}/accept", {},ct,204)
other = request("POST","/messages/direct",{"userId":c},at)[0]["conversationId"]
unrelated=request("POST","/messages",{"conversation_id":other,"content":"qa-unrelated"},ct,201)[0]
request("POST", f"/messages/{unrelated['id']}/reactions", {"emoji":"👍"},at,201)
request("POST", f"/messages/{unrelated['id']}/read", {},at)
client_id=str(uuid.uuid4())
old = request("POST","/messages",{"conversation_id":conversation,"content":"qa-old-both","client_id":client_id},at,201)[0]
request("PUT",f"/messages/{old['id']}/pin",{"pinned":True},at)
request("PUT",f"/messages/{old['id']}/pin",{"pinned":True},bt)
request("POST", f"/messages/{old['id']}/reactions", {"emoji":"🙂"},bt,201)
request("POST", f"/messages/{old['id']}/read", {},bt)
assert request("GET",f"/messages/{old['id']}/reactions",token=at)[0][0]["emoji"]=="🙂"
assert request("GET",f"/messages/{old['id']}/receipts",token=at)[0][0]["readAt"]
request("POST",path+"/clear-both",{},at,400)
request("POST",path+"/clear-both",{"confirmBoth":True},ct,404)
assert request("GET",path,token=at)[0]["messages"]
upload=urllib.request.Request(BASE+"/attachments?conversation_id="+conversation+"&filename=qa.txt",
    data=b"qa disposable attachment",method="POST",
    headers={"Authorization":"Bearer "+at,"Content-Type":"text/plain"})
with opener.open(upload,timeout=15) as res:
    assert res.status==201
    attachment=json.loads(res.read())["attachment"]["id"]
with opener.open(urllib.request.Request(BASE+"/attachments/"+attachment,headers={"Authorization":"Bearer "+bt}),timeout=10) as res:
    assert res.read()==b"qa disposable attachment"

# Optional live WS verification on developer environments with websockets.
try:
    from websockets.sync.client import connect
except ImportError:
    connect=None
if connect is not None:
    wsbase=BASE.replace("http://","ws://")+"/ws"
    with connect(wsbase,additional_headers={"Authorization":"Bearer "+at},proxy=None) as wa, connect(wsbase,additional_headers={"Authorization":"Bearer "+bt},proxy=None) as wb:
        import time
        time.sleep(0.25)
        result,_=request("POST",path+"/clear-both",{"confirmBoth":True},at)
        for ws,expected_user in [(wa,a),(wb,b)]:
            deadline=time.monotonic()+5
            while time.monotonic()<deadline:
                event=json.loads(ws.recv(timeout=max(0.1,deadline-time.monotonic())))
                if event.get("event")=="conversation.preferences" and event.get("conversationId")==conversation:
                    assert event["recipientId"]==expected_user
                    assert event["preferences"]["clearedAt"]==result["clearedAt"]
                    break
            else: raise AssertionError("Missing authenticated clear event")
else:
    result,_=request("POST",path+"/clear-both",{"confirmBoth":True},at)
assert result["clearedAt"] and result["pinnedMessageIds"]==[]
for token in [at,bt]:
    assert request("GET",path,token=token)[0]["messages"]==[]
    pref,_=request("GET",prefs,token=token)
    assert pref["clearedAt"]==result["clearedAt"] and pref["pinnedMessageIds"]==[]
    request("PUT",f"/messages/{old['id']}/pin",{"pinned":True},token,404)
    request("GET","/attachments/"+attachment,token=token,expected=404)
    request("GET",f"/messages/{old['id']}/reactions",token=token,expected=404)
    request("POST",f"/messages/{old['id']}/reactions",{"emoji":"🙂"},token,404)
    request("GET",f"/messages/{old['id']}/receipts",token=token,expected=404)
request("POST",f"/messages/{old['id']}/read",{},bt,404)
request("POST","/messages/read",{"message_ids":[old['id']]},bt,204)
assert request("GET",f"/messages/{unrelated['id']}/reactions",token=ct)[0][0]["emoji"]=="👍"
assert request("GET",f"/messages/{unrelated['id']}/receipts",token=ct)[0][0]["readAt"]
request("POST","/messages",{"conversation_id":conversation,"content":"qa-old-both","client_id":client_id},at,409)
assert request("GET","/messages/conversations/"+other,token=ct)[0]["messages"][0]["content"]=="qa-unrelated"
newer=request("POST","/messages",{"conversation_id":conversation,"content":"qa-after-both"},bt,201)[0]
for token in [at,bt]:
    assert [m["id"] for m in request("GET",path,token=token)[0]["messages"]]==[newer["id"]]
request("POST",f"/messages/{newer['id']}/reactions",{"emoji":"✅"},at,201)
request("POST","/messages/read",{"message_ids":[newer['id']]},at,204)
assert request("GET",f"/messages/{newer['id']}/reactions",token=bt)[0][0]["emoji"]=="✅"
assert request("GET",f"/messages/{newer['id']}/receipts",token=bt)[0][0]["readAt"]

# The ordinary call messages remain accepted. Remote input must be rejected
# without explicit consent and after the sharing peer stops sharing.
call_id = str(uuid.uuid4())
def signal(sender_token,target,kind,payload, expected=202):
    return request("POST","/calls/signal",{"callId":call_id,"conversationId":conversation,"targetUserId":target,"signalType":kind,"payload":payload},sender_token,expected)
def signed(body): return {"body":json.dumps(body),"signature":"qa-test-envelope"}
mouse=signed({"seq":1,"action":{"kind":"mouseMove","x":1,"y":1}})
signal(at,b,"remote_input",mouse,403)
signal(at,b,"invite",{})
signal(bt,a,"accept",{})
signal(bt,a,"screen_state",{"sharing":True})
signal(at,b,"remote_request",signed({"permissions":{"view":True,"mouse":True}}))
signal(at,b,"remote_input",mouse,403)
signal(bt,a,"remote_consent",signed({"accepted":True,"permissions":{"mouse":True}}))
signal(at,b,"remote_input",mouse)
signal(bt,a,"screen_state",{"sharing":False})
signal(at,b,"remote_input",mouse,403)
audit,_=request("GET","/calls/remote-audit",token=at)
assert all(item["payload"]=="{}" for item in audit)
signal(bt,a,"end",{})
for _ in range(10):
    request("POST","/auth/login",{"username":"qa_missing"+suffix,"password":"bad"},expected=401)
result,headers = request("POST","/auth/login",{"username":"qa_missing"+suffix,"password":"bad"},expected=429)
assert 1<=result["retryAfterSeconds"]<=60 and int(headers["Retry-After"])==result["retryAfterSeconds"]
print("PASS: registration validation, authenticated friend/chat flow, personal pins, unauthorized access, per-user and confirmed two-party clear with attachment removal, new message delivery, consensual remote routing/revocation, audit redaction, retry countdown.")
