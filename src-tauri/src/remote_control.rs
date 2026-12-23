//! Stage 6.1 remote-control consent/session state machine.
//!
//! This module deliberately performs NO operating-system input injection.
//! It defines the mandatory safety rules from TZ §9.4 before any Windows
//! SendInput implementation exists: explicit per-session consent, independent
//! permission flags, replay protection via monotonic sequence numbers,
//! immediate stop and automatic stop on call/screen-share end.
#![allow(dead_code)]

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct RemotePermissions {
    pub view: bool,
    pub mouse: bool,
    pub keyboard: bool,
    pub files: bool,
}

impl RemotePermissions {
    pub fn none() -> Self { Self { view: false, mouse: false, keyboard: false, files: false } }
    pub fn all() -> Self { Self { view: true, mouse: true, keyboard: true, files: true } }
    pub fn any(&self) -> bool { self.view || self.mouse || self.keyboard || self.files }
    pub fn subset_of(&self, requested: &Self) -> bool {
        (!self.view || requested.view)
            && (!self.mouse || requested.mouse)
            && (!self.keyboard || requested.keyboard)
            && (!self.files || requested.files)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RemoteArea { View, Mouse, Keyboard, Files }

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RemoteState { Requested, Active, Denied, Stopped }

#[derive(Debug, Clone)]
pub struct RemoteControlSession {
    pub id: String,
    pub requester_id: String,
    pub requested: RemotePermissions,
    granted: RemotePermissions,
    state: RemoteState,
    next_in_seq: u64,
    next_out_seq: u64,
}

impl RemoteControlSession {
    /// A fresh explicit request; no permissions are granted yet.
    pub fn request(id: &str, requester_id: &str, requested: RemotePermissions) -> Result<Self, String> {
        if !requested.any() { return Err("Remote-control request must name at least one permission.".to_string()); }
        Ok(Self {
            id: id.to_string(),
            requester_id: requester_id.to_string(),
            requested,
            granted: RemotePermissions::none(),
            state: RemoteState::Requested,
            next_in_seq: 0,
            next_out_seq: 0,
        })
    }

    pub fn state(&self) -> RemoteState { self.state }
    pub fn granted(&self) -> RemotePermissions { self.granted }
    pub fn is_active(&self) -> bool { self.state == RemoteState::Active }

    /// Owner grants a subset of the requested permissions. Full explicit
    /// confirmation is required for every session (there is no auto-accept).
    pub fn grant(&mut self, granted: RemotePermissions) -> Result<(), String> {
        if self.state != RemoteState::Requested { return Err("Remote-control request is not pending.".to_string()); }
        if !granted.any() || !granted.subset_of(&self.requested) {
            return Err("Granted permissions must be a non-empty subset of the request.".to_string());
        }
        self.granted = granted;
        self.state = RemoteState::Active;
        self.next_in_seq = 0;
        self.next_out_seq = 0;
        Ok(())
    }

    pub fn deny(&mut self) -> Result<(), String> {
        if self.state != RemoteState::Requested { return Err("Remote-control request is not pending.".to_string()); }
        self.state = RemoteState::Denied;
        self.granted = RemotePermissions::none();
        Ok(())
    }

    /// Immediate revocation/stop; allowed from Requested or Active.
    pub fn stop(&mut self) -> Result<(), String> {
        if matches!(self.state, RemoteState::Requested | RemoteState::Active) {
            self.state = RemoteState::Stopped;
            self.granted = RemotePermissions::none();
            Ok(())
        } else {
            Err("Remote-control session is not pending or active.".to_string())
        }
    }

    /// Called when the call or screen share ends: never leaves a session active.
    pub fn on_call_or_screen_ended(&mut self) {
        if matches!(self.state, RemoteState::Requested | RemoteState::Active) {
            self.state = RemoteState::Stopped;
            self.granted = RemotePermissions::none();
        }
    }

    /// Validates an incoming control command. Sequence numbers start at zero
    /// for every new session and must increase exactly by one; duplicates or
    /// old commands are rejected (replay protection).
    pub fn authorize_input(&mut self, seq: u64, area: RemoteArea) -> Result<(), String> {
        if self.state != RemoteState::Active { return Err("Remote-control session is not active.".to_string()); }
        let allowed = match area {
            RemoteArea::View => self.granted.view,
            RemoteArea::Mouse => self.granted.mouse,
            RemoteArea::Keyboard => self.granted.keyboard,
            RemoteArea::Files => self.granted.files,
        };
        if !allowed { return Err("This permission was not granted for the session.".to_string()); }
        if seq != self.next_in_seq { return Err("Remote-control command sequence mismatch (replay or reorder).".to_string()); }
        self.next_in_seq = self.next_in_seq.checked_add(1).ok_or_else(|| "Sequence overflow".to_string())?;
        Ok(())
    }

    pub fn next_outgoing_sequence(&mut self) -> Result<u64, String> {
        if self.state != RemoteState::Active { return Err("Remote-control session is not active.".to_string()); }
        let seq = self.next_out_seq;
        self.next_out_seq = self.next_out_seq.checked_add(1).ok_or_else(|| "Sequence overflow".to_string())?;
        Ok(seq)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mouse_keyboard() -> RemotePermissions { RemotePermissions { view: true, mouse: true, keyboard: true, files: false } }

    #[test]
    fn explicit_request_grants_only_requested_subset() {
        let mut session = RemoteControlSession::request("s1", "peer", mouse_keyboard()).unwrap();
        assert_eq!(session.state(), RemoteState::Requested);
        assert!(!session.is_active());
        // Cannot grant files if it was not requested, nor an empty set.
        assert!(session.grant(RemotePermissions::all()).is_err());
        assert!(session.grant(RemotePermissions::none()).is_err());
        let mouse_only = RemotePermissions { view: true, mouse: true, keyboard: false, files: false };
        session.grant(mouse_only).unwrap();
        assert_eq!(session.state(), RemoteState::Active);
        assert_eq!(session.granted(), mouse_only);
    }

    #[test]
    fn denied_session_cannot_activate() {
        let mut session = RemoteControlSession::request("s2", "peer", RemotePermissions::all()).unwrap();
        session.deny().unwrap();
        assert_eq!(session.state(), RemoteState::Denied);
        assert!(session.grant(RemotePermissions::all()).is_err());
        assert!(session.authorize_input(0, RemoteArea::Mouse).is_err());
    }

    #[test]
    fn permissions_are_independent_and_checked_per_command() {
        let mut session = RemoteControlSession::request("s3", "peer", RemotePermissions::all()).unwrap();
        session.grant(RemotePermissions { view: true, mouse: true, keyboard: false, files: false }).unwrap();
        session.authorize_input(0, RemoteArea::View).unwrap();
        session.authorize_input(1, RemoteArea::Mouse).unwrap();
        assert!(session.authorize_input(2, RemoteArea::Keyboard).is_err());
        assert!(session.authorize_input(2, RemoteArea::Files).is_err());
        // Replay / reorder after failed commands still expects the same next seq.
        assert!(session.authorize_input(1, RemoteArea::Mouse).is_err());
        session.authorize_input(2, RemoteArea::Mouse).unwrap();
    }

    #[test]
    fn stop_is_immediate_and_auto_stops_on_call_or_screen_end() {
        let mut active = RemoteControlSession::request("s4", "peer", RemotePermissions::all()).unwrap();
        active.grant(RemotePermissions::all()).unwrap();
        let seq = active.next_outgoing_sequence().unwrap();
        assert_eq!(seq, 0);
        active.stop().unwrap();
        assert_eq!(active.state(), RemoteState::Stopped);
        assert!(!active.is_active());
        assert!(active.authorize_input(0, RemoteArea::Mouse).is_err());
        assert!(active.next_outgoing_sequence().is_err());

        let mut pending = RemoteControlSession::request("s5", "peer", RemotePermissions::all()).unwrap();
        pending.grant(RemotePermissions::all()).unwrap();
        pending.on_call_or_screen_ended();
        assert_eq!(pending.state(), RemoteState::Stopped);
        assert!(!pending.is_active());
        assert!(pending.authorize_input(0, RemoteArea::Mouse).is_err());

        let mut pending_only = RemoteControlSession::request("s6", "peer", RemotePermissions::all()).unwrap();
        pending_only.on_call_or_screen_ended();
        assert_eq!(pending_only.state(), RemoteState::Stopped);
    }

    #[test]
    fn empty_request_is_rejected() {
        assert!(RemoteControlSession::request("s7", "peer", RemotePermissions::none()).is_err());
    }
}
