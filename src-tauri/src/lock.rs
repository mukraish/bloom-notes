//! Touch ID before a private note or a 1:1 opens, when you ask for it in
//! Settings. Once you've unlocked, they stay open until five minutes after you
//! last opened or saved one.
//!
//! It keeps someone at your unlocked Mac out of them. The files themselves are
//! as safe as the Mac's disk: FileVault is what protects them if it's stolen.

use crate::app::App;
use crate::error::Result;
use crate::model::Seed;
use std::time::{Duration, Instant};

/// What opening a locked note says. The window knows it by its start.
pub const LOCKED: &str = "🔒 Locked";
const OPEN_FOR: Duration = Duration::from_secs(5 * 60);

impl App {
    /// A note that asks for Touch ID, when that's on.
    pub fn lockable(seed: &Seed) -> bool {
        seed.private || Self::is_one_on_one(seed) || seed.plot.as_deref() == Some(crate::garden::ONE_ON_ONE_PLOT)
    }

    /// Whether this note stays shut right now. Reading or saving one while
    /// they're open keeps them open a while longer.
    pub fn locked(&self, seed: &Seed) -> bool {
        if !self.almanac().lock_private || !Self::lockable(seed) {
            return false;
        }
        let mut at = self.unlocked.lock().unwrap_or_else(|p| p.into_inner());
        match *at {
            Some(t) if t.elapsed() < OPEN_FOR => {
                *at = Some(Instant::now());
                false
            }
            _ => true,
        }
    }

    pub fn lock_now(&self) {
        *self.unlocked.lock().unwrap_or_else(|p| p.into_inner()) = None;
    }

    /// Asks for Touch ID (or the Mac's password). True once you're through.
    pub async fn unlock(&self) -> Result<bool> {
        let ok = tokio::task::spawn_blocking(|| ask("open your private notes and 1:1s")).await.map_err(|e| crate::error::Error::msg(e.to_string()))??;
        if ok {
            *self.unlocked.lock().unwrap_or_else(|p| p.into_inner()) = Some(Instant::now());
        }
        Ok(ok)
    }
}

#[cfg(target_os = "macos")]
fn ask(reason: &str) -> Result<bool> {
    use objc2::runtime::Bool;
    use objc2_foundation::{NSError, NSString};
    use objc2_local_authentication::{LAContext, LAPolicy};
    let (tx, rx) = std::sync::mpsc::channel();
    // Touch ID where the Mac has it, the Mac's password otherwise.
    let policy = LAPolicy::DeviceOwnerAuthentication;
    let ctx = unsafe { LAContext::new() };
    if let Err(e) = unsafe { ctx.canEvaluatePolicy_error(policy) } {
        crate::bail!("This Mac can't ask for Touch ID or its password: {}", e.localizedDescription());
    }
    let reply = block2::RcBlock::new(move |ok: Bool, _err: *mut NSError| {
        let _ = tx.send(ok.as_bool());
    });
    unsafe { ctx.evaluatePolicy_localizedReason_reply(policy, &NSString::from_str(reason), &reply) };
    // The context has to live until the answer comes.
    let ok = rx.recv_timeout(Duration::from_secs(120)).unwrap_or(false);
    drop(ctx);
    Ok(ok)
}

#[cfg(not(target_os = "macos"))]
fn ask(_reason: &str) -> Result<bool> {
    crate::bail!("Touch ID needs a Mac.")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_notes_and_one_on_ones_stay_shut_until_unlocked() {
        let tmp = tempfile::tempdir().unwrap();
        let app = App::new(crate::almanac::Almanac { garden_path: tmp.path().to_string_lossy().into(), ..Default::default() }, crate::index::Index::in_memory().unwrap()).unwrap();
        let private = Seed { private: true, ..Default::default() };
        let plain = Seed::default();
        assert!(!app.locked(&private), "off unless you turn it on");
        app.almanac.write().unwrap().lock_private = true;
        assert!(app.locked(&private) && !app.locked(&plain));
        *app.unlocked.lock().unwrap() = Some(Instant::now());
        assert!(!app.locked(&private));
        *app.unlocked.lock().unwrap() = Instant::now().checked_sub(OPEN_FOR + Duration::from_secs(1));
        assert!(app.locked(&private), "shut again after a while");
        *app.unlocked.lock().unwrap() = Some(Instant::now());
        app.lock_now();
        assert!(app.locked(&private));
    }
}
