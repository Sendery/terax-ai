//! A Terax stopped by a signal (`kill`, a logout, Ctrl-C in the terminal that
//! launched it) leaves through the app's own exit path, as Cmd-Q does, so its
//! children stop with it. Above all the tailcat tunnels of the remote bridge:
//! killed by the default SIGTERM action, they outlived the app, kept its relay
//! identity and an open tunnel until the next start reaped them.
//!
//! The exit path gets a few seconds. If it does not finish (a stuck thread,
//! a wedged event loop), the tunnels are stopped from their pid registries and
//! the process exits anyway, so a signal never fails to stop Terax. A second
//! signal skips the wait.

#[cfg(unix)]
pub fn install(app: tauri::AppHandle) {
    use signal_hook::consts::{SIGHUP, SIGINT, SIGTERM};
    use signal_hook::iterator::Signals;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::thread;
    use std::time::Duration;

    const GRACE: Duration = Duration::from_secs(4);

    let mut signals = match Signals::new([SIGTERM, SIGINT, SIGHUP]) {
        Ok(signals) => signals,
        Err(err) => {
            log::warn!("exit signals are not handled: {err}");
            return;
        }
    };
    let spawned = thread::Builder::new()
        .name("exit-signals".to_string())
        .spawn(move || {
            let leaving = Arc::new(AtomicBool::new(false));
            for signal in signals.forever() {
                if leaving.swap(true, Ordering::SeqCst) {
                    hard_exit(signal);
                }
                log::info!("leaving on signal {signal}");
                let fallback = thread::Builder::new()
                    .name("exit-signals-grace".to_string())
                    .spawn(move || {
                        thread::sleep(GRACE);
                        log::warn!("the exit path did not finish in time; exiting anyway");
                        hard_exit(signal);
                    });
                if fallback.is_err() {
                    hard_exit(signal);
                }
                app.exit(0);
            }
        });
    if let Err(err) = spawned {
        log::warn!("exit signal thread could not start: {err}");
    }
}

#[cfg(unix)]
fn hard_exit(signal: i32) -> ! {
    crate::modules::remote::stop_tunnels_now();
    std::process::exit(128 + signal);
}

#[cfg(not(unix))]
pub fn install(_app: tauri::AppHandle) {}
