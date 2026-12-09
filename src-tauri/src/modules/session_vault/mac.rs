//! Cmd-Q, the Dock's Quit, logout and shutdown all end in `-[NSApp terminate:]`,
//! which tao turns straight into the final exit event with no chance to save.
//! Answering `applicationShouldTerminate:` with "later" holds the quit (and a
//! logout) while the webview saves, then lets it go through.

use std::sync::atomic::Ordering;
use std::sync::OnceLock;

use objc2::runtime::{AnyClass, AnyObject, Bool, Imp, Sel};
use tauri::{AppHandle, Manager};

use super::SessionVaultState;

static APP: OnceLock<AppHandle> = OnceLock::new();

const NS_TERMINATE_NOW: usize = 1;
const NS_TERMINATE_LATER: usize = 2;

extern "C-unwind" fn should_terminate(_this: *mut AnyObject, _cmd: Sel, _sender: *mut AnyObject) -> usize {
    let Some(app) = APP.get() else {
        return NS_TERMINATE_NOW;
    };
    let Some(state) = app.try_state::<SessionVaultState>() else {
        return NS_TERMINATE_NOW;
    };
    if state.gate.released.load(Ordering::SeqCst) || app.get_webview_window("main").is_none() {
        return NS_TERMINATE_NOW;
    }
    state.gate.terminate_pending.store(true, Ordering::SeqCst);
    // When a save for another exit is already running, its end replies.
    super::begin_leaving(app, 0);
    NS_TERMINATE_LATER
}

fn shared_app() -> Option<*mut AnyObject> {
    let class = AnyClass::get(c"NSApplication")?;
    // SAFETY: +[NSApplication sharedApplication] takes no arguments and
    // returns the process's application object.
    let app: *mut AnyObject = unsafe { objc2::msg_send![class, sharedApplication] };
    (!app.is_null()).then_some(app)
}

pub(super) fn reply_terminate(app: &AppHandle) {
    let queued = app.run_on_main_thread(|| {
        if let Some(ns_app) = shared_app() {
            // SAFETY: called on the main thread while a terminate is pending.
            let _: () = unsafe { objc2::msg_send![ns_app, replyToApplicationShouldTerminate: Bool::YES] };
        }
    });
    if queued.is_err() {
        app.exit(0);
    }
}

pub(super) fn terminate(app: &AppHandle) {
    let queued = app.run_on_main_thread(|| {
        if let Some(ns_app) = shared_app() {
            // SAFETY: -[NSApplication terminate:] accepts a nil sender.
            let _: () = unsafe { objc2::msg_send![ns_app, terminate: std::ptr::null_mut::<AnyObject>()] };
        }
    });
    if queued.is_err() {
        super::begin_leaving(app, 0);
    }
}

pub(super) fn install(app: &AppHandle) {
    if APP.set(app.clone()).is_err() {
        return;
    }
    let Some(ns_app) = shared_app() else {
        return;
    };
    // SAFETY: runs on the main thread from `setup`, after tao set its delegate.
    // The IMP matches `-applicationShouldTerminate:` (receiver, selector, one
    // object argument, NSUInteger return); `class_addMethod` leaves the class
    // untouched when it already has the method.
    unsafe {
        let delegate: *mut AnyObject = objc2::msg_send![ns_app, delegate];
        if delegate.is_null() {
            log::warn!("session vault: no application delegate; Cmd-Q will not wait for the last save");
            return;
        }
        let class = objc2::ffi::object_getClass(delegate) as *mut AnyClass;
        let sel = Sel::register(c"applicationShouldTerminate:");
        let imp: Imp = std::mem::transmute(
            should_terminate as extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) -> usize,
        );
        if !objc2::ffi::class_addMethod(class, sel, imp, c"Q@:@".as_ptr()).as_bool() {
            log::warn!("session vault: the application delegate already answers applicationShouldTerminate:");
            return;
        }
        // AppKit may cache which optional methods a delegate implements when it
        // is set; setting it again makes the new method visible.
        let _: () = objc2::msg_send![ns_app, setDelegate: std::ptr::null_mut::<AnyObject>()];
        let _: () = objc2::msg_send![ns_app, setDelegate: delegate];
    }
}
