//! Capture protection for the app's own top-level Windows window only.
//! Windows display affinity is best effort, not DRM or a guarantee against
//! physical cameras, privileged capture, or every third-party capture path.
use std::sync::Mutex;

const EXCLUDE: u32 = 0x11;
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Lease { hwnd: usize, prior: u32 }
static LEASE: Mutex<Option<Lease>> = Mutex::new(None);

// Keep the pre-existing affinity, and never report protection unless the OS
// independently returns the exact exclude-from-capture value (older Windows
// can interpret 0x11 as WDA_MONITOR). A failed restore retains the lease so
// the UI may retry; the safe failure is leaving the window protected.
fn change(
    lease: &mut Option<Lease>, hwnd: usize, enabled: bool,
    mut get: impl FnMut(usize) -> Result<u32, String>,
    mut set: impl FnMut(usize, u32) -> Result<(), String>,
) -> Result<bool, String> {
    if hwnd == 0 { return Err("Protected window unavailable.".into()); }
    if lease.is_some_and(|previous| previous.hwnd != hwnd) {
        return Err("Protected window changed.".into());
    }
    let verify = |observed: Result<u32,String>, expected:u32| match observed {
        Ok(value) if value == expected => Ok(()),
        _ => Err("Window capture affinity could not be verified.".to_string()),
    };
    if enabled {
        let current = get(hwnd)?;
        let existing = lease.is_some();
        if !existing { *lease = Some(Lease { hwnd, prior: current }); }
        if current == EXCLUDE { return Ok(true); }
        let result = set(hwnd, EXCLUDE).and_then(|_| verify(get(hwnd), EXCLUDE));
        if result.is_err() && !existing {
            let prior = lease.expect("lease created above").prior;
            if set(hwnd, prior).and_then(|_| verify(get(hwnd), prior)).is_ok() { *lease=None; }
        }
        result.map(|_| true)
    } else if let Some(previous)=*lease {
        if get(hwnd)? != previous.prior { set(hwnd, previous.prior)?; }
        verify(get(hwnd), previous.prior)?;
        *lease=None;
        Ok(true)
    } else {
        // No guard ownership: never alter an unrelated/pre-existing affinity.
        Ok(true)
    }
}

#[tauri::command]
pub(crate) async fn protected_capture_set(window: tauri::WebviewWindow, enabled: bool) -> Result<bool,String> {
    if window.label() != "main" { return Err("Protected window unavailable.".into()); }
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowDisplayAffinity, SetWindowDisplayAffinity};
        let (tx,rx)=tokio::sync::oneshot::channel();
        let target=window.clone();
        window.run_on_main_thread(move || {
            let result=(|| {
                let hwnd=target.hwnd().map_err(|_| "Protected window unavailable.".to_string())?.0 as usize;
                let mut lease=LEASE.lock().map_err(|_| "Protected window unavailable.".to_string())?;
                change(&mut lease, hwnd, enabled,
                    |h| { let mut value=0; if unsafe { GetWindowDisplayAffinity(h as _, &mut value) } == 0 { Err("Window capture affinity unavailable.".into()) } else { Ok(value) } },
                    |h,value| if unsafe { SetWindowDisplayAffinity(h as _,value) } == 0 { Err("Window capture affinity unavailable.".into()) } else { Ok(()) },
                )
            })();
            let _=tx.send(result);
        }).map_err(|_| "Protected window unavailable.".to_string())?;
        rx.await.map_err(|_| "Protected window unavailable.".to_string())?
    }
    #[cfg(not(windows))]
    { let _=enabled; Err("Protected window capture unavailable on this platform.".into()) }
}

// A destroyed HWND cannot display or retain affinity. Never lower affinity
// merely because a tray window is hidden: the renderer must remove protected
// content before releasing the guard, or rapid reopen could expose stale DOM.
pub(crate) fn window_destroyed() { if let Ok(mut lease)=LEASE.lock() { *lease=None; } }

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell,RefCell};
    #[test]
    fn verifies_and_restores_exact_prior_affinity_without_replacing_lease() {
        let value=Cell::new(1); let writes=RefCell::new(Vec::new()); let mut lease=None;
        let mut run=|enabled| change(&mut lease,7,enabled, |_|Ok(value.get()), |_,v|{writes.borrow_mut().push(v);value.set(v);Ok(())});
        assert_eq!(run(true),Ok(true)); assert_eq!(run(true),Ok(true)); assert_eq!(value.get(),EXCLUDE);
        assert_eq!(run(false),Ok(true)); assert_eq!(run(false),Ok(true)); assert_eq!(value.get(),1);
        assert_eq!(*writes.borrow(),vec![EXCLUDE,1]); assert_eq!(lease,None);
    }
    #[test]
    fn legacy_monitor_fallback_fails_closed_and_restores_prior() {
        let value=Cell::new(0); let mut lease=None;
        let result=change(&mut lease,7,true, |_|Ok(value.get()), |_,v|{value.set(if v==EXCLUDE {1}else{v});Ok(())});
        assert!(result.is_err()); assert_eq!(value.get(),0); assert_eq!(lease,None);
    }
    #[test]
    fn unsupported_read_never_sets_affinity() {
        let mut lease=None;
        assert!(change(&mut lease,7,true, |_|Err("unsupported".into()), |_,_|panic!("must not write")).is_err());
        assert_eq!(lease,None);
    }
    #[test]
    fn failed_restore_retains_lease_and_changed_window_is_rejected() {
        let value=Cell::new(0); let mut lease=None;
        assert_eq!(change(&mut lease,7,true, |_|Ok(value.get()), |_,v|{value.set(v);Ok(())}),Ok(true));
        assert!(change(&mut lease,8,false, |_|panic!(), |_,_|panic!()).is_err());
        assert!(change(&mut lease,7,false, |_|Ok(value.get()), |_,_|Err("failed".into())).is_err());
        assert_eq!(lease,Some(Lease{hwnd:7,prior:0}));assert_eq!(value.get(),EXCLUDE);
        assert_eq!(change(&mut lease,7,false, |_|Ok(value.get()), |_,v|{value.set(v);Ok(())}),Ok(true));assert_eq!(lease,None);
    }
    #[test]
    fn failed_initial_set_and_rollback_preserves_lease_for_retry() {
        let value=Cell::new(0);let mut lease=None;
        assert!(change(&mut lease,7,true, |_|Ok(value.get()), |_,_|{value.set(1);Err("failed".into())}).is_err());
        assert_eq!(lease,Some(Lease{hwnd:7,prior:0}));
        assert_eq!(change(&mut lease,7,false, |_|Ok(value.get()), |_,v|{value.set(v);Ok(())}),Ok(true));assert_eq!(value.get(),0);
    }
}
