//! Organizing the whole garden runs in the background: with many notes and a
//! bigger model it can take a long while. This tracks how far it's got (notes
//! sorted, time left, what it decided so far), lets you cancel, and keeps the
//! finished plan, on disk too, until you apply or discard it.

use crate::model::OrganizePlan;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Instant;

#[derive(Debug, Clone, Serialize, Default)]
pub struct OrganizeJob {
    /// "idle", "running", "ready" (a plan to look over), "failed" or "cancelled".
    pub state: String,
    /// What it's doing now, in words.
    pub step: String,
    /// Notes sorted so far, out of `total`.
    pub done: usize,
    pub total: usize,
    pub moves_so_far: usize,
    pub model: String,
    pub strategy: String,
    pub started: Option<String>,
    pub finished: Option<String>,
    pub elapsed_secs: u64,
    /// Seconds left, once there's enough to estimate from.
    pub eta_secs: Option<u64>,
    /// What it decided, newest first.
    pub log: Vec<String>,
    pub plan: Option<OrganizePlan>,
    pub error: Option<String>,
}

#[derive(Default)]
pub struct Tracker {
    job: Mutex<OrganizeJob>,
    cancel: AtomicBool,
    started: Mutex<Option<Instant>>,
    /// When per-note sorting began (the first step, finding subjects, is one long call).
    sorting: Mutex<Option<Instant>>,
    /// How long the whole run took, once finished.
    took: Mutex<Option<u64>>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

fn plan_file() -> std::path::PathBuf {
    crate::almanac::data_dir().join("organize-plan.json")
}

impl Tracker {
    /// Picks up a plan that finished before the app was last closed.
    pub fn restore(&self) {
        let Ok(text) = std::fs::read_to_string(plan_file()) else { return };
        #[derive(serde::Deserialize)]
        struct Saved {
            plan: OrganizePlan,
            finished: Option<String>,
            took: Option<u64>,
            model: String,
        }
        if let Ok(s) = serde_json::from_str::<Saved>(&text) {
            let mut j = lock(&self.job);
            *j = OrganizeJob {
                state: "ready".into(),
                step: "Plan ready to look over".into(),
                done: s.plan.groups.iter().map(|g| g.seeds.len()).sum::<usize>() + s.plan.unsorted.len(),
                strategy: s.plan.strategy.guide().name.into(),
                finished: s.finished,
                model: s.model,
                plan: Some(s.plan),
                ..Default::default()
            };
            j.total = j.done;
            *lock(&self.took) = s.took;
        }
    }

    /// Starts a run. False if one is already going.
    pub fn begin(&self, model: &str, strategy: &str) -> bool {
        let mut j = lock(&self.job);
        if j.state == "running" {
            return false;
        }
        *j = OrganizeJob {
            state: "running".into(),
            step: "Reading your notes".into(),
            model: model.into(),
            strategy: strategy.into(),
            started: Some(crate::app::now()),
            ..Default::default()
        };
        self.cancel.store(false, Ordering::SeqCst);
        *lock(&self.started) = Some(Instant::now());
        *lock(&self.sorting) = None;
        *lock(&self.took) = None;
        true
    }

    pub fn running(&self) -> bool {
        lock(&self.job).state == "running"
    }

    pub fn cancel(&self) {
        self.cancel.store(true, Ordering::SeqCst);
        if self.running() {
            lock(&self.job).step = "Stopping after this note…".into();
        }
    }

    pub fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::SeqCst)
    }

    pub fn step(&self, step: &str, total: Option<usize>) {
        let mut j = lock(&self.job);
        j.step = step.into();
        if let Some(t) = total {
            j.total = t;
        }
    }

    pub fn log(&self, line: String) {
        let mut j = lock(&self.job);
        j.log.insert(0, line);
        j.log.truncate(40);
    }

    pub fn sorting_started(&self) {
        *lock(&self.sorting) = Some(Instant::now());
    }

    /// One more note sorted.
    pub fn tick(&self, line: String, moved: bool) {
        let mut j = lock(&self.job);
        j.done += 1;
        if moved {
            j.moves_so_far += 1;
        }
        j.log.insert(0, line);
        j.log.truncate(40);
    }

    pub fn finish(&self, result: Result<OrganizePlan, String>) {
        let took = lock(&self.started).map(|s| s.elapsed().as_secs());
        *lock(&self.took) = took;
        let mut j = lock(&self.job);
        j.finished = Some(crate::app::now());
        j.eta_secs = None;
        match result {
            Ok(plan) => {
                j.state = "ready".into();
                j.step = "Plan ready to look over".into();
                let saved = serde_json::json!({ "plan": plan, "finished": j.finished, "took": took, "model": j.model });
                let _ = std::fs::write(plan_file(), saved.to_string());
                j.plan = Some(plan);
            }
            Err(_) if self.cancelled() => {
                j.state = "cancelled".into();
                j.step = "Cancelled: nothing was moved".into();
            }
            Err(e) => {
                j.state = "failed".into();
                j.step = "Stopped with a problem".into();
                j.error = Some(e);
            }
        }
    }

    /// Back to idle: after applying the plan, or to throw it away.
    pub fn clear(&self) {
        if self.running() {
            return;
        }
        *lock(&self.job) = OrganizeJob { state: "idle".into(), ..Default::default() };
        let _ = std::fs::remove_file(plan_file());
    }

    pub fn snapshot(&self) -> OrganizeJob {
        let mut j = lock(&self.job).clone();
        if j.state.is_empty() {
            j.state = "idle".into();
        }
        if j.state == "running" {
            j.elapsed_secs = lock(&self.started).map(|s| s.elapsed().as_secs()).unwrap_or(0);
            if let Some(s) = *lock(&self.sorting) {
                if j.done > 0 && j.total > j.done {
                    let per = s.elapsed().as_secs_f64() / j.done as f64;
                    j.eta_secs = Some((per * (j.total - j.done) as f64).ceil() as u64 + 3);
                } else if j.total <= j.done && j.total > 0 {
                    j.eta_secs = Some(2);
                }
            }
        } else if let Some(t) = *lock(&self.took) {
            j.elapsed_secs = t;
        }
        j
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tracks_progress_and_estimates_time_left() {
        let t = Tracker::default();
        assert_eq!(t.snapshot().state, "idle");
        assert!(t.begin("llama3.2:3b", "PARA"));
        assert!(!t.begin("llama3.2:3b", "PARA"), "only one run at a time");
        t.step("Sorting notes", Some(4));
        assert_eq!(t.snapshot().eta_secs, None, "nothing to estimate from yet");
        t.sorting_started();
        t.tick("“A” → Hiring".into(), true);
        let s = t.snapshot();
        assert_eq!((s.done, s.total, s.moves_so_far), (1, 4, 1));
        assert!(s.eta_secs.is_some());
        assert_eq!(s.log[0], "“A” → Hiring");
        t.cancel();
        assert!(t.cancelled());
        t.finish(Err("Cancelled.".into()));
        assert_eq!(t.snapshot().state, "cancelled");
        assert!(t.begin("m", "s"), "can start again after it stops");
        assert!(!t.cancelled());
    }
}
