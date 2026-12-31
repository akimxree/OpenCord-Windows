//! Server-side defence in depth for consensual remote assistance. Native
//! clients still verify signed payloads, local consent, roles and sequences.
//! The router keeps only short-lived call/permission metadata; never input.
use std::{collections::HashMap, sync::Mutex, time::{Duration, Instant}};
use serde_json::Value;
use uuid::Uuid;

const CALL_TTL: Duration = Duration::from_secs(4 * 60 * 60);
const REQUEST_TTL: Duration = Duration::from_secs(120);
const GRANT_TTL: Duration = Duration::from_secs(30 * 60);
const MAX_CALLS: usize = 4096;

#[derive(Clone, Copy, Default)]
struct Permissions { view: bool, mouse: bool, keyboard: bool, files: bool }
impl Permissions {
    fn parse(value: &Value) -> Self {
        Self { view:value["view"].as_bool().unwrap_or(false), mouse:value["mouse"].as_bool().unwrap_or(false), keyboard:value["keyboard"].as_bool().unwrap_or(false), files:value["files"].as_bool().unwrap_or(false) }
    }
    fn any(self) -> bool { self.view || self.mouse || self.keyboard || self.files }
    fn subset(self, other: Self) -> bool {
        (!self.view || other.view) && (!self.mouse || other.mouse) && (!self.keyboard || other.keyboard) && (!self.files || other.files)
    }
}

struct Grant { controller: Uuid, host: Uuid, requested: Permissions, granted: Option<Permissions>, expires: Instant }
struct Call { inviter: Uuid, invited: Uuid, active: bool, shares: [bool;2], expires: Instant, grant: Option<Grant> }

#[derive(Default)]
pub struct RemoteGate(Mutex<HashMap<(Uuid, Uuid), Call>>);

impl RemoteGate {
    /// Returns true for ordinary signaling; remote assistance requires the
    /// accepted call, a sharing peer, and explicit controller/owner consent.
    pub fn allows(&self, conversation: Uuid, call_id: Uuid, sender: Uuid, target: Uuid, signal: &str, payload: &Value) -> bool {
        let now=Instant::now();
        let mut calls=self.0.lock().unwrap_or_else(|e|e.into_inner());
        calls.retain(|_,call|call.expires>now);
        let key=(conversation,call_id);
        if signal=="invite" {
            if calls.len()<MAX_CALLS && !calls.contains_key(&key) && calls.values().filter(|c|c.inviter==sender || c.invited==sender).count()<8 {
                calls.insert(key, Call{inviter:sender, invited:target, active:false, shares:[false,false], expires:now+CALL_TTL, grant:None});
            }
            return true;
        }
        let Some(call)=calls.get_mut(&key) else { return !signal.starts_with("remote_") || signal=="remote_stop"; };
        let idx = if call.inviter==sender && call.invited==target {0} else if call.invited==sender && call.inviter==target {1} else {return !signal.starts_with("remote_");};
        if signal=="end" || signal=="reject" { calls.remove(&key); return true; }
        if signal=="accept" && idx==1 { call.active=true; }
        if signal=="screen_state" {
            if let Some(sharing)=payload["sharing"].as_bool() {
                call.shares[idx]=sharing;
                if !sharing && call.grant.as_ref().is_some_and(|g|g.host==sender) {call.grant=None;}
            }
        }
        if !signal.starts_with("remote_") {return true;}
        if signal=="remote_stop" {call.grant=None;return true;}
        if !call.active {return false;}
        if call.grant.as_ref().is_some_and(|g|g.expires<=now) {call.grant=None;}
        let Some(body)=payload["body"].as_str() else { return false; };
        if !payload["signature"].as_str().is_some_and(|s| !s.is_empty()) {return false;}
        let Ok(body)=serde_json::from_str::<Value>(body) else {return false;};
        match signal {
            "remote_request" => {
                if !call.shares[1-idx] || call.grant.is_some() {return false;}
                let requested=Permissions::parse(&body["permissions"]);
                if !requested.any() {return false;}
                call.grant=Some(Grant{controller:sender,host:target,requested,granted:None,expires:now+REQUEST_TTL});
                true
            }
            "remote_consent" => {
                let Some(grant)=call.grant.as_mut() else { return false; };
                if grant.host!=sender || grant.controller!=target || grant.granted.is_some() || !call.shares[idx] {return false;}
                if body["accepted"].as_bool()==Some(false) {call.grant=None;return true;}
                let permissions=Permissions::parse(&body["permissions"]);
                if body["accepted"].as_bool()!=Some(true) || !permissions.any() || !permissions.subset(grant.requested) {return false;}
                grant.granted=Some(permissions);
                grant.expires=now+GRANT_TTL;
                true
            }
            "remote_input" => {
                let Some(grant)=call.grant.as_ref() else {return false;};
                if grant.controller!=sender || grant.host!=target || !call.shares[1-idx] {return false;}
                let Some(permissions)=grant.granted else {return false;};
                // Native code separately checks exact action bounds, sequence and local permission.
                match body["action"]["kind"].as_str() {
                    Some("key") => permissions.keyboard,
                    Some("mouseMove"|"mouseButton"|"mouseWheel") => permissions.mouse,
                    _ => false,
                }
            }
            "remote_input_drop" => call.grant.as_ref().is_some_and(|g|g.host==sender && g.controller==target && g.granted.is_some()),
            _ => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn signed(body: Value) -> Value { json!({"body":body.to_string(),"signature":"test-envelope"}) }
    #[test]
    fn only_accepted_sharing_owner_can_grant_and_stop_revokes() {
        let gate=RemoteGate::default(); let convo=Uuid::new_v4();let call=Uuid::new_v4();let a=Uuid::new_v4();let b=Uuid::new_v4();let outsider=Uuid::new_v4();
        let req=signed(json!({"permissions":{"view":true,"mouse":true,"keyboard":false}}));
        let consent=signed(json!({"accepted":true,"permissions":{"mouse":true}}));
        let mouse=signed(json!({"seq":1,"action":{"kind":"mouseMove"}}));
        let key=signed(json!({"seq":2,"action":{"kind":"key"}}));
        assert!(!gate.allows(convo,call,a,b,"remote_input",&mouse));
        assert!(gate.allows(convo,call,a,b,"invite",&json!({})));
        assert!(!gate.allows(convo,call,a,b,"remote_request",&req));
        assert!(gate.allows(convo,call,b,a,"accept",&json!({})));
        assert!(!gate.allows(convo,call,a,b,"remote_request",&req));
        assert!(gate.allows(convo,call,b,a,"screen_state",&json!({"sharing":true})));
        assert!(gate.allows(convo,call,a,b,"remote_request",&req));
        assert!(!gate.allows(convo,call,a,b,"remote_consent",&consent));
        assert!(!gate.allows(convo,call,a,b,"remote_input",&mouse));
        assert!(gate.allows(convo,call,b,a,"remote_consent",&consent));
        assert!(gate.allows(convo,call,a,b,"remote_input",&mouse));
        assert!(!gate.allows(convo,call,a,b,"remote_input",&key));
        assert!(!gate.allows(convo,call,outsider,b,"remote_input",&mouse));
        assert!(gate.allows(convo,call,b,a,"screen_state",&json!({"sharing":false})));
        assert!(!gate.allows(convo,call,a,b,"remote_input",&mouse));
        assert!(gate.allows(convo,call,b,a,"end",&json!({})));
        assert!(!gate.allows(convo,call,a,b,"remote_input",&mouse));
    }
}
