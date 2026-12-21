//! Whether a newer Bloom is out: asks GitHub for the latest release now and
//! then, and says so in the status bar. Nothing about you or your notes is
//! sent: it's the same request anyone visiting the releases page makes.

use crate::app::App;
use crate::model::NewVersion;
use serde::Deserialize;

const LATEST: &str = "https://api.github.com/repos/mukraish/bloom-notes/releases/latest";
/// How often to look, once Bloom is open.
const EVERY_HOURS: u64 = 12;

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    html_url: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
}

/// "0.1.10" -> [0, 1, 10]. A "v" in front, or "-beta" after, doesn't count.
fn parts(v: &str) -> Option<Vec<u64>> {
    let v = v.trim().trim_start_matches(['v', 'V']);
    let v = v.split(['-', '+']).next()?;
    v.split('.').map(|p| p.parse().ok()).collect()
}

/// Whether `latest` is newer than `current`.
pub fn newer(latest: &str, current: &str) -> bool {
    match (parts(latest), parts(current)) {
        (Some(l), Some(c)) => l > c,
        _ => false,
    }
}

/// The newer version, if there is one. None when there isn't, or GitHub
/// couldn't be reached: that's not worth bothering you about.
pub async fn check(app: &App) -> Option<NewVersion> {
    let r = app
        .http
        .get(LATEST)
        .header("User-Agent", concat!("Bloom-Notes/", env!("CARGO_PKG_VERSION")))
        .header("Accept", "application/vnd.github+json")
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
        .ok()?;
    let release: Release = r.error_for_status().ok()?.json().await.ok()?;
    let current = env!("CARGO_PKG_VERSION");
    (!release.draft && !release.prerelease && newer(&release.tag_name, current)).then(|| NewVersion { version: release.tag_name.trim_start_matches('v').to_string(), url: release.html_url })
}

/// Looks now, and records what it found for the status bar.
pub async fn look(app: &App) -> Option<NewVersion> {
    let found = if app.almanac().check_updates { check(app).await } else { None };
    app.set_status(|s| s.update = found.clone());
    found
}

/// A minute after Bloom opens, then twice a day.
pub async fn run(app: std::sync::Arc<App>) {
    tokio::time::sleep(std::time::Duration::from_secs(60)).await;
    loop {
        look(&app).await;
        tokio::time::sleep(std::time::Duration::from_secs(EVERY_HOURS * 3600)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_which_version_is_newer() {
        assert!(newer("v0.1.2", "0.1.1") && newer("0.2.0", "0.1.9") && newer("v0.1.10", "0.1.9") && newer("1.0.0", "0.9.9"));
        assert!(!newer("v0.1.1", "0.1.1") && !newer("v0.1.0", "0.1.1") && !newer("nightly", "0.1.1"));
        assert!(newer("v0.1.2-beta", "0.1.1") && !newer("v0.1.1-beta", "0.1.1"));
    }

    /// Against GitHub itself: BLOOM_TRY=1 cargo test try_updates -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn try_updates() {
        if std::env::var("BLOOM_TRY").is_err() {
            return;
        }
        let tmp = tempfile::tempdir().unwrap();
        let app = App::new(crate::almanac::Almanac { garden_path: tmp.path().to_string_lossy().into(), ..Default::default() }, crate::index::Index::in_memory().unwrap()).unwrap();
        let r = app.http.get(LATEST).header("User-Agent", "Bloom-Notes").send().await.unwrap();
        let release: Release = r.json().await.unwrap();
        println!("latest on GitHub: {} ({}); this is {}; newer: {:?}", release.tag_name, release.html_url, env!("CARGO_PKG_VERSION"), check(&app).await);
    }
}
