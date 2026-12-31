//! Stage 6.1 remote-control consent/session state machine.
//!
//! Remote input is injected only on Windows and only after explicit session
//! consent. Every command is checked against independent permission flags and
//! a monotonic sequence number; stopping a session immediately revokes it.
#![allow(dead_code)]

use serde::{Deserialize, Serialize};

#[cfg(windows)]
mod win_input {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_CMONITORS};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_KEYUP, KEYEVENTF_UNICODE,
        MOUSEINPUT, MOUSEEVENTF_ABSOLUTE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP,
        MOUSEEVENTF_MOVE, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_WHEEL,
        VIRTUAL_KEY,
    };

    pub fn mouse_move_input(x: u16, y: u16) -> INPUT {
        INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dx: i32::from(x), dy: i32::from(y), mouseData: 0, dwFlags: MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE, time: 0, dwExtraInfo: 0 } } }
    }

    pub fn mouse_button_input(left: bool, down: bool, x: u16, y: u16) -> INPUT {
        let flags = match (left, down) {
            (true, true) => MOUSEEVENTF_LEFTDOWN,
            (true, false) => MOUSEEVENTF_LEFTUP,
            (false, true) => MOUSEEVENTF_RIGHTDOWN,
            (false, false) => MOUSEEVENTF_RIGHTUP,
        };
        INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dx: i32::from(x), dy: i32::from(y), mouseData: 0, dwFlags: flags | MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE, time: 0, dwExtraInfo: 0 } } }
    }

    pub fn mouse_wheel_input(delta: i32) -> INPUT {
        INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dx: 0, dy: 0, mouseData: delta as u32, dwFlags: MOUSEEVENTF_WHEEL, time: 0, dwExtraInfo: 0 } } }
    }

    pub fn key_input(vk: u16, up: bool) -> INPUT {
        INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: vk as VIRTUAL_KEY, wScan: 0, dwFlags: if up { KEYEVENTF_KEYUP } else { 0 }, time: 0, dwExtraInfo: 0 } } }
    }

    pub fn unicode_key_input(letter: u16, up: bool) -> INPUT {
        INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: 0, wScan: letter, dwFlags: KEYEVENTF_UNICODE | if up { KEYEVENTF_KEYUP } else { 0 }, time: 0, dwExtraInfo: 0 } } }
    }

    #[cfg(not(test))]
    pub fn send_unicode_letter(letter: u16) -> Result<(), String> {
        let pair=[unicode_key_input(letter,false),unicode_key_input(letter,true)];
        // Both press and release in one batch; if Windows accepts only the
        // press, attempt release immediately so no key remains held.
        let count=unsafe {SendInput(2,pair.as_ptr(),std::mem::size_of::<INPUT>() as i32)};
        if count==2 {return Ok(());}
        if count==1 {let _=send(&pair[1]);}
        Err("Windows SendInput rejected the Unicode letter.".into())
    }
    #[cfg(test)]
    pub fn send_unicode_letter(_letter:u16)->Result<(),String>{Err("Native input disabled in tests.".into())}

    #[cfg(not(test))]
    fn send(input: &INPUT) -> Result<(), String> {
        // SAFETY: SendInput reads one INPUT value of the correct size from a
        // valid stack pointer; no pointers are stored in the structure.
        let sent = unsafe { SendInput(1, input, std::mem::size_of::<INPUT>() as i32) };
        if sent == 1 { Ok(()) } else { Err("Windows SendInput was blocked or rejected the input event.".to_string()) }
    }

    pub fn single_monitor() -> bool { unsafe { GetSystemMetrics(SM_CMONITORS) == 1 } }
    pub fn release_mouse(left: bool) -> Result<(), String> {
        let flags = if left { MOUSEEVENTF_LEFTUP } else { MOUSEEVENTF_RIGHTUP };
        send(&INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dx:0, dy:0, mouseData:0,dwFlags:flags,time:0,dwExtraInfo:0 } } })
    }
    #[cfg(test)]
    fn send(_input:&INPUT)->Result<(),String>{Err("Native input disabled in tests.".into())}

    pub fn send_mouse_move(x: u16, y: u16) -> Result<(), String> { send(&mouse_move_input(x, y)) }
    pub fn send_mouse_button(left: bool, down: bool, x: u16, y: u16) -> Result<(), String> { send(&mouse_button_input(left, down, x, y)) }
    pub fn send_mouse_wheel(delta: i32) -> Result<(), String> { send(&mouse_wheel_input(delta)) }
    pub fn send_key(vk: u16, up: bool) -> Result<(), String> { send(&key_input(vk, up)) }

    #[cfg(test)]
    mod tests {
        use super::*;
        #[test]
        fn unicode_letter_encodes_layout_independent_press_and_release() {
            let down=unicode_key_input('ё' as u16,false);let up=unicode_key_input('ё' as u16,true);
            unsafe {assert_eq!(down.Anonymous.ki.wVk,0);assert_eq!(down.Anonymous.ki.wScan,0x451);assert_eq!(down.Anonymous.ki.dwFlags,KEYEVENTF_UNICODE);assert_eq!(up.Anonymous.ki.dwFlags,KEYEVENTF_UNICODE|KEYEVENTF_KEYUP);}
            assert!(send_unicode_letter('ё' as u16).is_err()); // Never uses OS input in tests.
        }
        #[test]
        fn input_structs_encode_flags_and_coordinates() {
            let mv = mouse_move_input(65535, 32768);
            assert_eq!(mv.r#type, INPUT_MOUSE);
            unsafe {
                assert_eq!(mv.Anonymous.mi.dx, 65535);
                assert_eq!(mv.Anonymous.mi.dy, 32768);
                assert_ne!(mv.Anonymous.mi.dwFlags & MOUSEEVENTF_ABSOLUTE, 0);
                assert_ne!(mv.Anonymous.mi.dwFlags & MOUSEEVENTF_MOVE, 0);
            }
            let click = mouse_button_input(true, true, 0, 0);
            unsafe {
                assert_eq!(click.Anonymous.mi.dwFlags & MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTDOWN);
                assert_eq!(click.Anonymous.mi.dwFlags & MOUSEEVENTF_ABSOLUTE, MOUSEEVENTF_ABSOLUTE);
            }
            let release = mouse_button_input(false, false, 0, 0);
            unsafe {
                assert_eq!(release.Anonymous.mi.dwFlags & MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_RIGHTUP);
                assert_ne!(release.Anonymous.mi.dwFlags & MOUSEEVENTF_ABSOLUTE, 0);
                assert_ne!(release.Anonymous.mi.dwFlags & MOUSEEVENTF_MOVE, 0);
            }
            let wheel = mouse_wheel_input(-120);
            unsafe { assert_eq!(wheel.Anonymous.mi.mouseData as i32, -120); assert_eq!(wheel.Anonymous.mi.dwFlags, MOUSEEVENTF_WHEEL); }
            let key_down = key_input(0x1B, false);
            let key_up = key_input(0x1B, true);
            assert_eq!(key_down.r#type, INPUT_KEYBOARD);
            unsafe {
                assert_eq!(key_down.Anonymous.ki.dwFlags, 0);
                assert_eq!(key_up.Anonymous.ki.dwFlags, KEYEVENTF_KEYUP);
                assert_eq!(key_down.Anonymous.ki.wVk, 0x1B);
            }
        }
    }
}

#[cfg(windows)]
pub fn single_monitor() -> bool { win_input::single_monitor() }
#[cfg(not(windows))]
pub fn single_monitor() -> bool { false }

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
    pub fn restricted_for_capture(mut self, verified_full_capture: bool, single_display: bool) -> Self { if !(verified_full_capture && single_display) { self.mouse=false; self.keyboard=false; } self }
    pub fn subset_of(&self, requested: &Self) -> bool {
        (!self.view || requested.view)
            && (!self.mouse || requested.mouse)
            && (!self.keyboard || requested.keyboard)
            && (!self.files || requested.files)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RemoteArea { View, Mouse, Keyboard, Files }

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RemoteInputAction {
    MouseMove { x: u16, y: u16 },
    MouseButton { left: bool, down: bool, x: u16, y: u16 },
    MouseWheel { delta: i32 },
    Key { vk: u16, up: bool },
    UnicodeKey { text: char },
}

impl RemoteInputAction {
    pub fn area(&self) -> RemoteArea {
        match self {
            RemoteInputAction::Key { .. } | RemoteInputAction::UnicodeKey { .. } => RemoteArea::Keyboard,
            _ => RemoteArea::Mouse,
        }
    }
}

fn is_supported_letter(text:char)->bool {matches!(text,'A'..='Z'|'a'..='z'|'А'..='Я'|'а'..='я'|'Ё'|'ё')}

#[cfg(windows)]
pub fn execute_input_action(action: &RemoteInputAction) -> Result<(), String> {
    match action {
        RemoteInputAction::MouseMove { x, y } => win_input::send_mouse_move(*x, *y),
        RemoteInputAction::MouseButton { left, down, x, y } => win_input::send_mouse_button(*left, *down, *x, *y),
        RemoteInputAction::MouseWheel { delta } => win_input::send_mouse_wheel(*delta),
        RemoteInputAction::Key { vk, up } => win_input::send_key(*vk, *up),
        RemoteInputAction::UnicodeKey { text } => {
            if !is_supported_letter(*text) {return Err("Unsupported Unicode keyboard letter.".into());}
            win_input::send_unicode_letter(*text as u16)
        },
    }
}

#[cfg(not(windows))]
pub fn execute_input_action(_action: &RemoteInputAction) -> Result<(), String> {
    Err("Remote input injection is only implemented on Windows.".to_string())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RemoteState { Requested, Active, Denied, Stopped }

#[derive(Debug, Clone)]
pub struct RemoteControlSession {
    pub id: String,
    pub requester_id: String,
    pub generation: Option<u64>,
    pub requested: RemotePermissions,
    granted: RemotePermissions,
    state: RemoteState,
    next_in_seq: u64,
    next_out_seq: u64,
    held_keys: std::collections::BTreeSet<u16>,
    held_buttons: std::collections::BTreeSet<bool>,
}

impl RemoteControlSession {
    /// A fresh explicit request; no permissions are granted yet.
    pub fn request(id: &str, requester_id: &str, requested: RemotePermissions) -> Result<Self, String> {
        if !requested.any() { return Err("Remote-control request must name at least one permission.".to_string()); }
        Ok(Self {
            id: id.to_string(),
            requester_id: requester_id.to_string(),
            generation: None,
            requested,
            granted: RemotePermissions::none(),
            state: RemoteState::Requested,
            next_in_seq: 0,
            next_out_seq: 0,
            held_keys: Default::default(),
            held_buttons: Default::default(),
        })
    }

    pub fn state(&self) -> RemoteState { self.state }
    pub fn granted(&self) -> RemotePermissions { self.granted }
    pub fn is_active(&self) -> bool { self.state == RemoteState::Active }
    pub fn verify_generation(&self,generation:Option<u64>)->Result<(),String>{if self.generation!=generation{return Err("Stale remote permission session.".into());}Ok(())}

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

    /// Track only input successfully injected by this session, then release
    /// that input locally on stop. Release-only mouse input does not reposition.
    pub fn record_executed(&mut self, action: &RemoteInputAction) {
        match action {
            RemoteInputAction::Key { vk, up } => { if *up { self.held_keys.remove(vk); } else { self.held_keys.insert(*vk); } }
            RemoteInputAction::MouseButton { left, down, .. } => { if *down { self.held_buttons.insert(*left); } else { self.held_buttons.remove(left); } }
            _ => {}
        }
    }
    pub fn is_held_release(&self, action: &RemoteInputAction) -> bool {
        match action {
            RemoteInputAction::Key { vk, up:true } => self.held_keys.contains(vk),
            RemoteInputAction::MouseButton { left, down:false, .. } => self.held_buttons.contains(left),
            _ => false,
        }
    }
    fn release_held(&mut self) {
        let keys=std::mem::take(&mut self.held_keys);
        let buttons=std::mem::take(&mut self.held_buttons);
        #[cfg(windows)]
        {
            for vk in keys { let _=win_input::send_key(vk,true); }
            for left in buttons { let _=win_input::release_mouse(left); }
        }
        #[cfg(not(windows))]
        let _=(keys,buttons);
    }

    /// Immediate revocation/stop; allowed from Requested or Active.
    pub fn stop(&mut self) -> Result<(), String> {
        if matches!(self.state, RemoteState::Requested | RemoteState::Active) {
            self.state = RemoteState::Stopped;
            self.granted = RemotePermissions::none();
            self.release_held();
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
            self.release_held();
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
    #[test]
    fn unicode_letters_require_one_scalar_keyboard_consent_and_same_sequence(){
        for c in ['a','Z','я','Я','ё','Ё'] {assert!(is_supported_letter(c));}
        for c in ['\0','\n','9','💡','é','ا',' '] {assert!(!is_supported_letter(c));}
        let action:RemoteInputAction=serde_json::from_str(r#"{"kind":"unicodeKey","text":"Я"}"#).unwrap();
        assert_eq!(action.area(),RemoteArea::Keyboard);
        assert!(serde_json::from_str::<RemoteInputAction>(r#"{"kind":"unicodeKey","text":"Яa"}"#).is_err());
        assert!(serde_json::from_str::<RemoteInputAction>(r#"{"kind":"unicodeKey","text":""}"#).is_err());
        let mut mouse=RemoteControlSession::request("call","peer",RemotePermissions::all()).unwrap();mouse.grant(RemotePermissions{view:true,mouse:true,keyboard:false,files:false}).unwrap();assert!(mouse.authorize_input(0,action.area()).is_err());
        let mut keyboard=RemoteControlSession::request("call","peer",RemotePermissions::all()).unwrap();keyboard.generation=Some(7);keyboard.grant(RemotePermissions{view:true,mouse:false,keyboard:true,files:false}).unwrap();assert!(keyboard.verify_generation(Some(6)).is_err());assert!(keyboard.authorize_input(0,action.area()).is_ok());assert!(keyboard.authorize_input(0,action.area()).is_err());keyboard.stop().unwrap();assert!(keyboard.authorize_input(1,action.area()).is_err());
    }
    #[test]
    fn generation_is_required_after_explicit_regrant(){
        let mut session=RemoteControlSession::request("call","peer",RemotePermissions::all()).unwrap();session.generation=Some(12);session.grant(RemotePermissions::all()).unwrap();assert!(session.verify_generation(Some(11)).is_err());assert!(session.verify_generation(None).is_err());assert!(session.verify_generation(Some(12)).is_ok());session.stop().unwrap();assert!(session.authorize_input(0,RemoteArea::Mouse).is_err());
    }


    fn mouse_keyboard() -> RemotePermissions { RemotePermissions { view: true, mouse: true, keyboard: true, files: false } }

    #[test]
    fn unverified_or_multiple_displays_cannot_grant_host_input() {
        let requested=RemotePermissions::all();
        for (verified,one) in [(false,true),(true,false),(false,false)] {
            let restricted=requested.restricted_for_capture(verified,one);
            assert!(restricted.view && restricted.files);
            assert!(!restricted.mouse && !restricted.keyboard);
            let mut session=RemoteControlSession::request("s", "peer", restricted).unwrap();
            assert!(session.grant(requested).is_err());
        }
        assert_eq!(requested.restricted_for_capture(true,true),requested);
    }

    #[test]
    fn records_only_successful_held_input() {
        let mut session=RemoteControlSession::request("s","peer",RemotePermissions::all()).unwrap();
        let press=RemoteInputAction::Key { vk:0x41,up:false };
        let release=RemoteInputAction::Key { vk:0x41,up:true };
        assert!(!session.is_held_release(&release));
        session.record_executed(&press);
        assert!(session.is_held_release(&release));
        session.record_executed(&release);
        assert!(!session.is_held_release(&release));
    }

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
