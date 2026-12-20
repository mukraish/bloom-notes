//! Garden backup: commit everything and push to your private GitHub repo.
//! Uses the system `git`, so your existing SSH key or credential helper just
//! works. If a GitHub token is saved in the keychain, it is passed to git for
//! that one command only, as an HTTP header, and never written to disk.

use crate::error::Result;
use base64::Engine;
use crate::sealed::{self, Key};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use tokio::process::Command;

pub struct GitOutput {
    pub ok: bool,
    pub stdout: String,
    pub stderr: String,
}

async fn git(dir: &Path, token: Option<&str>, args: &[&str]) -> Result<GitOutput> {
    let mut cmd = Command::new("git");
    cmd.current_dir(dir).env("GIT_TERMINAL_PROMPT", "0").env("GIT_ASKPASS", "echo");
    if let Some(t) = token {
        let basic = base64::engine::general_purpose::STANDARD.encode(format!("x-access-token:{t}"));
        cmd.arg("-c").arg(format!("http.https://github.com/.extraheader=AUTHORIZATION: basic {basic}"));
    }
    let out = cmd.args(args).output().await.map_err(|e| {
        crate::error::Error::msg(format!("Couldn't run git ({e}). On a Mac, install it with: xcode-select --install"))
    })?;
    Ok(GitOutput {
        ok: out.status.success(),
        stdout: String::from_utf8_lossy(&out.stdout).trim().to_string(),
        stderr: String::from_utf8_lossy(&out.stderr).trim().to_string(),
    })
}

async fn must(dir: &Path, token: Option<&str>, args: &[&str]) -> Result<String> {
    let o = git(dir, token, args).await?;
    if !o.ok {
        crate::bail!("git {} failed: {}", args.first().unwrap_or(&""), if o.stderr.is_empty() { o.stdout } else { o.stderr });
    }
    Ok(o.stdout)
}

/// Makes the garden a git repo pointing at `remote` (if given).
pub async fn ensure_repo(dir: &Path, remote: &str) -> Result<()> {
    if !dir.join(".git").exists() {
        must(dir, None, &["init", "-b", "main"]).await?;
    }
    // Merging replays commits, and git won't without a name to put on them.
    // Where git has none, the garden's own repository gets Bloom's.
    if !git(dir, None, &["config", "user.email"]).await?.ok {
        must(dir, None, &["config", "user.name", "Bloom Notes"]).await?;
        must(dir, None, &["config", "user.email", "bloom-notes@users.noreply.github.com"]).await?;
    }
    let gitignore = dir.join(".gitignore");
    if !gitignore.exists() {
        std::fs::write(gitignore, ".DS_Store\n*.md.tmp\n")?;
    }
    let remote = remote.trim();
    if !remote.is_empty() {
        let current = git(dir, None, &["remote", "get-url", "origin"]).await?;
        if !current.ok {
            must(dir, None, &["remote", "add", "origin", remote]).await?;
        } else if current.stdout != remote {
            must(dir, None, &["remote", "set-url", "origin", remote]).await?;
        }
    }
    Ok(())
}

/// Says a note changed halfway through; trying again is all it takes.
pub const CHANGED: &str = "A note changed during the backup. It goes with the next one.";

/// What the last commit holds readable, exactly as it is here now.
async fn out(dir: &Path) -> Result<BTreeSet<String>> {
    if !git(dir, None, &["rev-parse", "-q", "--verify", "HEAD"]).await?.ok {
        return Ok(BTreeSet::new());
    }
    let changed = must(dir, None, &["diff", "--name-only", "-z", "--no-renames", "HEAD"]).await?;
    let changed: BTreeSet<&str> = changed.split('\0').collect();
    Ok(tracked(dir).await?.into_iter().filter(|p| !changed.contains(p.as_str())).collect())
}

/// Commits any changes, then (with a remote) rebases onto it and pushes.
/// Returns a short human message.
///
/// With `encrypt`, private notes go as sealed copies (see [`sealed`]). If that
/// can't be done for any reason nothing is committed or pushed.
pub async fn sync(dir: &Path, remote: &str, token: Option<&str>, encrypt: bool, key: Option<&Key>, open: Option<&(dyn Fn(&crate::model::Seed, bool) -> bool + Sync)>) -> Result<String> {
    ensure_repo(dir, remote).await?;
    let rule = match open {
        Some(open) => Some(sealed::Rule { open, out: out(dir).await? }),
        None => None,
    };
    let private = match key {
        Some(k) if encrypt => Some((k, sealed::before_commit(dir, k, rule.as_ref())?)),
        _ if encrypt => crate::bail!("There's no recovery key to encrypt private notes with."),
        _ => {
            sealed::stop(dir, key)?;
            None
        }
    };
    let hidden: &[String] = private.as_ref().map_or(&[], |(_, s)| &s.paths);
    sealed::exclude(dir, hidden)?;
    for some in hidden.chunks(100) {
        let mut args = vec!["--literal-pathspecs", "rm", "-r", "-q", "-f", "--cached", "--ignore-unmatch", "--"];
        args.extend(some.iter().map(String::as_str));
        must(dir, None, &args).await?;
    }
    must(dir, None, &["add", "-A"]).await?;
    let tracked = tracked(dir).await?;
    if hidden.iter().any(|p| tracked.contains(p)) {
        crate::bail!("A private note couldn't be kept out of the backup, so nothing was sent.");
    }
    // Written in while this was going on: what was just staged may be something
    // nobody has looked at.
    if private.is_some() && sealed::private_paths(dir, rule.as_ref()).iter().any(|p| !hidden.contains(p) && tracked.contains(p)) {
        crate::bail!("{CHANGED}");
    }
    let staged = git(dir, None, &["diff", "--cached", "--quiet"]).await?;
    let mut committed = false;
    if !staged.ok {
        let msg = format!("🌱 Garden sync · {}", chrono::Local::now().format("%Y-%m-%d %H:%M"));
        let has_identity = git(dir, None, &["config", "user.email"]).await?.ok;
        let mut args: Vec<&str> = vec![];
        if !has_identity {
            args.extend(["-c", "user.name=Bloom Notes", "-c", "user.email=bloom-notes@users.noreply.github.com"]);
        }
        args.extend(["commit", "-q", "-m", &msg]);
        must(dir, None, &args).await?;
        committed = true;
    }

    if remote.trim().is_empty() {
        return Ok(if committed { "Saved locally (no GitHub repo set)".into() } else { "Up to date locally".into() });
    }

    let mut both = 0;
    let branch = must(dir, None, &["rev-parse", "--abbrev-ref", "HEAD"]).await?;
    let remote_has_branch = git(dir, token, &["ls-remote", "--exit-code", "--heads", "origin", &branch]).await?;
    if remote_has_branch.ok {
        let pull = git(dir, token, &["pull", "--rebase", "--autostash", "-q", "origin", &branch]).await?;
        // Changed on two Macs at once: keep both versions rather than stop.
        let mut pull = pull;
        if !pull.ok && rebasing(dir) {
            match settle(dir, private.as_ref().map(|(k, _)| *k)).await {
                Ok(n) => {
                    both = n;
                    pull.ok = true;
                }
                Err(e) => pull.stderr = e.to_string(),
            }
        }
        if !pull.ok {
            let _ = git(dir, None, &["rebase", "--abort"]).await;
        }
        if let Some((k, s)) = &private {
            let mut upstream = BTreeMap::new();
            for p in &s.paths {
                if let Some(b) = blob(dir, &format!("origin/{branch}:{p}")).await {
                    upstream.insert(p.clone(), b);
                }
            }
            sealed::after_pull(dir, k, s, &upstream, &self::tracked(dir).await?)?;
        }
        if !pull.ok {
            crate::bail!("Couldn't merge changes from GitHub: {}", pull.stderr);
        }
    } else if !remote_has_branch.stderr.is_empty() && remote_has_branch.stderr.contains("fatal") {
        crate::bail!("Can't reach the GitHub repo: {}", remote_has_branch.stderr);
    }
    must(dir, token, &["push", "-q", "-u", "origin", &branch]).await?;
    // Another Mac encrypts, and this one can't open what came.
    if private.is_none() && sealed::locked(dir) > 0 {
        crate::bail!("{} private notes in this backup are encrypted. Paste its recovery key in Settings to open them here.", sealed::locked(dir));
    }
    if both > 0 {
        return Ok(format!("Backed up. {both} {} changed on two Macs: both versions are kept, choose on Today", if both == 1 { "note was" } else { "notes were" }));
    }
    Ok(if private.is_some() { "Backed up to GitHub. What isn't cleared is locked" } else { "Backed up to GitHub" }.into())
}

/// The tag on the copy of a note that was changed on two Macs at once.
pub const TWO_VERSIONS: &str = "two-versions";

fn rebasing(dir: &Path) -> bool {
    dir.join(".git/rebase-merge").exists() || dir.join(".git/rebase-apply").exists()
}

/// Works through a stopped rebase. Edits in different places are merged. Where
/// they clash, the backup's version stays in the note and this Mac's becomes a
/// copy beside it, for you to choose. Returns how many copies it made.
async fn settle(dir: &Path, key: Option<&Key>) -> Result<usize> {
    let mut copies = 0;
    for _ in 0..1000 {
        if !rebasing(dir) {
            return Ok(copies);
        }
        let unmerged = must(dir, None, &["diff", "--name-only", "--diff-filter=U", "-z"]).await?;
        for path in unmerged.split('\0').filter(|p| !p.is_empty()) {
            let (base, theirs, mine) = (blob(dir, &format!(":1:{path}")).await, blob(dir, &format!(":2:{path}")).await, blob(dir, &format!(":3:{path}")).await);
            let keep = match (theirs, mine) {
                (Some(t), Some(m)) => {
                    let (merged, copy) = reconcile(dir, path, base, t, m, key).await?;
                    copies += usize::from(copy);
                    Some(merged)
                }
                // Deleted on one side, changed on the other: the change wins.
                (t, m) => t.or(m),
            };
            let at = dir.join(path);
            match keep {
                Some(b) => {
                    if let Some(d) = at.parent() {
                        std::fs::create_dir_all(d)?;
                    }
                    std::fs::write(&at, b)?;
                    must(dir, None, &["--literal-pathspecs", "add", "-f", "--", path]).await?;
                }
                None => {
                    must(dir, None, &["--literal-pathspecs", "rm", "-q", "-f", "--ignore-unmatch", "--", path]).await?;
                }
            }
        }
        let on = git(dir, None, &["-c", "core.editor=true", "rebase", "--continue"]).await?;
        if !on.ok && rebasing(dir) && must(dir, None, &["diff", "--name-only", "--diff-filter=U"]).await?.is_empty() {
            // Nothing of this commit is left once both sides agree.
            let skip = git(dir, None, &["rebase", "--skip"]).await?;
            if !skip.ok && !rebasing(dir) {
                crate::bail!("{}", skip.stderr);
            }
        }
    }
    crate::bail!("too many clashing changes")
}

/// One file with two versions: what it should say now, and whether this Mac's
/// version was set beside it as a copy.
async fn reconcile(dir: &Path, path: &str, base: Option<Vec<u8>>, theirs: Vec<u8>, mine: Vec<u8>, key: Option<&Key>) -> Result<(Vec<u8>, bool)> {
    // An encrypted note is compared by what's in it.
    if path.ends_with(".sealed") {
        let open = |b: &[u8]| key.and_then(|k| sealed::peek(k, path, &String::from_utf8_lossy(b)));
        let (Some((_, t)), Some((_, m))) = (open(&theirs), open(&mine)) else { crate::bail!("a private note changed on two Macs, and this one can't open it") };
        let copied = match notes(&t, &m) {
            Some((t, m)) if t.body != m.body => beside(dir, &t, m)?,
            None if t != m => set_by(dir, path, &m)?,
            _ => false,
        };
        return Ok((theirs, copied));
    }
    let Some((t, m)) = notes(&theirs, &mine) else {
        // Lists Bloom keeps (people, links): this Mac's stays, the other is set by.
        if theirs != mine {
            set_by(dir, path, &theirs)?;
        }
        return Ok((mine, false));
    };
    // Only what the Gardener keeps about it differs: the later one will do.
    if t.body == m.body {
        return Ok((if m.updated > t.updated { mine } else { theirs }, false));
    }
    if let Some(b) = base.and_then(|b| crate::garden::parse(&String::from_utf8_lossy(&b)).ok()) {
        if let Some(body) = merge_text(&b.body, &t.body, &m.body).await? {
            let mut s = if m.updated > t.updated { m } else { t };
            s.body = body;
            return Ok((crate::garden::render(&s)?.into_bytes(), false));
        }
    }
    beside(dir, &t, m)?;
    Ok((theirs, true))
}

pub(crate) fn notes(a: &[u8], b: &[u8]) -> Option<(crate::model::Seed, crate::model::Seed)> {
    let p = |x: &[u8]| crate::garden::parse(&String::from_utf8_lossy(x)).ok();
    Some((p(a)?, p(b)?))
}

/// Keeps a version out of the way, where nothing reads it but you can find it.
fn set_by(dir: &Path, path: &str, bytes: &[u8]) -> Result<bool> {
    let to = dir.join(".git/bloom-removed").join(format!("{path}.{}", chrono::Local::now().format("%Y%m%d-%H%M%S")));
    if let Some(d) = to.parent() {
        std::fs::create_dir_all(d)?;
    }
    std::fs::write(to, bytes)?;
    Ok(false)
}

/// Plants this Mac's version as a note of its own next to the other.
pub(crate) fn beside(dir: &Path, theirs: &crate::model::Seed, mut mine: crate::model::Seed) -> Result<bool> {
    mine.id = ulid::Ulid::generate().to_string();
    mine.path = String::new();
    mine.vines = vec![theirs.id.clone()];
    mine.markers.push(TWO_VERSIONS.into());
    mine.title = format!("{} (from this Mac)", if mine.title.is_empty() { "Untitled" } else { &mine.title });
    crate::garden::Garden { root: dir.to_path_buf() }.write(&mut mine)?;
    Ok(true)
}

/// Both sets of edits, if they're in different places.
async fn merge_text(base: &str, a: &str, b: &str) -> Result<Option<String>> {
    let tmp = std::env::temp_dir().join(format!("bloom-merge-{}", ulid::Ulid::generate()));
    std::fs::create_dir_all(&tmp)?;
    for (n, t) in [("a", a), ("base", base), ("b", b)] {
        std::fs::write(tmp.join(n), format!("{}\n", t.trim_end()))?;
    }
    let o = Command::new("git").current_dir(&tmp).args(["merge-file", "-p", "a", "base", "b"]).output().await;
    let _ = std::fs::remove_dir_all(&tmp);
    let o = o.map_err(|e| crate::error::Error::msg(e.to_string()))?;
    Ok(o.status.success().then(|| String::from_utf8_lossy(&o.stdout).into_owned()))
}

/// Fills an empty garden from its backup. Nothing is sent.
pub async fn restore(dir: &Path, remote: &str, token: Option<&str>) -> Result<()> {
    if remote.trim().is_empty() {
        crate::bail!("Paste the address of your backup first.");
    }
    if !(crate::garden::Garden { root: dir.to_path_buf() }).all().0.is_empty() {
        crate::bail!("This garden already has notes in it. Restoring is for starting on a new Mac; to bring two together, add the backup's address in Settings and back up.");
    }
    ensure_repo(dir, remote).await?;
    let fetched = git(dir, token, &["fetch", "-q", "origin"]).await?;
    if !fetched.ok {
        crate::bail!("Couldn't reach that backup: {}", fetched.stderr);
    }
    let heads = must(dir, None, &["for-each-ref", "--format=%(refname:short)", "refs/remotes/origin"]).await?;
    let Some(head) = ["origin/main", "origin/master"].into_iter().find(|h| heads.lines().any(|l| l == *h)).or_else(|| heads.lines().find(|l| l.contains('/') && !l.ends_with("/HEAD"))) else {
        crate::bail!("That repository is empty: there's nothing to restore yet.");
    };
    let branch = head.trim_start_matches("origin/");
    must(dir, None, &["checkout", "-q", "-f", "-B", branch, head]).await?;
    Ok(())
}

/// Every path git holds.
async fn tracked(dir: &Path) -> Result<BTreeSet<String>> {
    Ok(must(dir, None, &["ls-files", "-z"]).await?.split('\0').filter(|p| !p.is_empty()).map(str::to_string).collect())
}

/// A file as a commit has it, byte for byte.
async fn blob(dir: &Path, at: &str) -> Option<Vec<u8>> {
    let o = Command::new("git").current_dir(dir).args(["cat-file", "blob", at]).output().await.ok()?;
    o.status.success().then_some(o.stdout)
}

/// How many private files earlier backups hold readable. Git keeps history,
/// so encrypting from now on doesn't change those.
pub async fn exposed(dir: &Path) -> usize {
    if !dir.join(".git").exists() {
        return 0;
    }
    let Ok(log) = must(dir, None, &["log", "--all", "--format=", "--name-only", "-z"]).await else { return 0 };
    let past: BTreeSet<&str> = log.split(['\0', '\n']).collect();
    sealed::private_paths(dir, None).iter().filter(|p| past.contains(p.as_str())).count()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn commits_and_pushes_to_a_remote() {
        let tmp = tempfile::tempdir().unwrap();
        let remote = tmp.path().join("remote.git");
        let garden = tmp.path().join("garden");
        std::fs::create_dir_all(&garden).unwrap();
        must(tmp.path(), None, &["init", "-q", "--bare", "-b", "main", remote.to_str().unwrap()]).await.unwrap();

        std::fs::write(garden.join("a.md"), "hello").unwrap();
        let msg = sync(&garden, remote.to_str().unwrap(), None, false, None, None).await.unwrap();
        assert_eq!(msg, "Backed up to GitHub");

        // Nothing new: still succeeds.
        sync(&garden, remote.to_str().unwrap(), None, false, None, None).await.unwrap();

        std::fs::write(garden.join("b.md"), "more").unwrap();
        sync(&garden, remote.to_str().unwrap(), None, false, None, None).await.unwrap();
        let log = must(&remote, None, &["log", "--oneline"]).await.unwrap();
        assert_eq!(log.lines().count(), 2, "{log}");
    }

    const PRIVATE: &str = "---\nid: 01P\ntitle: Private note\ncreated: 2026-12-19T10:00:00Z\nupdated: 2026-12-19T10:00:00Z\nprivate: true\n---\n\nRobin asked for medical leave ![](attachments/scan one.png)\n";

    /// Everything ever pushed, names and contents.
    async fn everything(remote: &Path) -> String {
        must(remote, None, &["log", "--all", "-p", "--text", "--format=%B"]).await.unwrap()
    }

    #[tokio::test]
    async fn private_notes_go_encrypted_and_come_back_on_another_mac() {
        let tmp = tempfile::tempdir().unwrap();
        let (remote, a, b) = (tmp.path().join("r.git"), tmp.path().join("a"), tmp.path().join("b"));
        must(tmp.path(), None, &["init", "-q", "--bare", "-b", "main", remote.to_str().unwrap()]).await.unwrap();
        let url = remote.to_str().unwrap();
        for d in [&a, &b] {
            crate::garden::Garden::open(d.clone()).unwrap();
        }
        let key = Key::new();
        let w = |d: &Path, p: &str, t: &str| {
            std::fs::create_dir_all(d.join(p).parent().unwrap()).unwrap();
            std::fs::write(d.join(p), t).unwrap();
        };
        let r = |d: &Path, p: &str| std::fs::read_to_string(d.join(p)).ok();
        w(&a, "seedbed/robin.md", PRIVATE);
        w(&a, "seedbed/open.md", "---\nid: 01Q\ntitle: Open\ncreated: 2026-12-19T10:00:00Z\nupdated: 2026-12-19T10:00:00Z\n---\n\nShip the beta\n");
        w(&a, "attachments/scan one.png", "SCANBYTES");
        w(&a, "_conversations/c1.json", "{\"text\":\"leave from January\",\"sources\":[\"01P\"]}");
        w(&a, "_farmers.toml", "notes = \"Robin: performance plan\"");
        sync(&a, url, None, true, Some(&key), None).await.unwrap();

        let sent = everything(&remote).await;
        for secret in ["medical", "SCANBYTES", "January", "performance", "robin", "scan one"] {
            assert!(!sent.contains(secret), "{secret} was sent");
        }
        assert!(sent.contains("Ship the beta"));
        assert_eq!(r(&a, "seedbed/robin.md").as_deref(), Some(PRIVATE), "still readable here");
        assert_eq!(exposed(&a).await, 0);

        // Nothing changed: no new commit.
        let commits = must(&remote, None, &["rev-list", "--count", "main"]).await.unwrap();
        sync(&a, url, None, true, Some(&key), None).await.unwrap();
        assert_eq!(must(&remote, None, &["rev-list", "--count", "main"]).await.unwrap(), commits);

        // Another Mac without the key says so, and with the wrong one sends nothing.
        std::fs::remove_file(b.join("README.md")).unwrap();
        assert!(sync(&b, url, None, false, None, None).await.unwrap_err().to_string().contains("recovery key"));
        assert!(sync(&b, url, None, true, Some(&Key::new()), None).await.is_err());
        sync(&b, url, None, true, Some(&key), None).await.unwrap();
        assert_eq!(r(&b, "seedbed/robin.md").as_deref(), Some(PRIVATE));
        assert_eq!(r(&b, "attachments/scan one.png").as_deref(), Some("SCANBYTES"));

        // Edited there, it changes here; renamed there, the old one goes.
        w(&b, "seedbed/robin.md", &PRIVATE.replace("asked", "has asked"));
        sync(&b, url, None, true, Some(&key), None).await.unwrap();
        sync(&a, url, None, true, Some(&key), None).await.unwrap();
        assert!(r(&a, "seedbed/robin.md").unwrap().contains("has asked"));
        std::fs::rename(b.join("seedbed/robin.md"), b.join("compost/robin.md")).unwrap();
        sync(&b, url, None, true, Some(&key), None).await.unwrap();
        sync(&a, url, None, true, Some(&key), None).await.unwrap();
        assert!(r(&a, "compost/robin.md").is_some() && r(&a, "seedbed/robin.md").is_none());

        // Deleted here, it goes from the backup and there.
        std::fs::remove_file(a.join("compost/robin.md")).unwrap();
        sync(&a, url, None, true, Some(&key), None).await.unwrap();
        sync(&b, url, None, true, Some(&key), None).await.unwrap();
        assert!(r(&b, "compost/robin.md").is_none());
        assert!(!everything(&remote).await.contains("medical"));
    }

    #[tokio::test]
    async fn turning_encryption_on_later_never_loses_a_note() {
        let tmp = tempfile::tempdir().unwrap();
        let (remote, a, b) = (tmp.path().join("r.git"), tmp.path().join("a"), tmp.path().join("b"));
        must(tmp.path(), None, &["init", "-q", "--bare", "-b", "main", remote.to_str().unwrap()]).await.unwrap();
        let url = remote.to_str().unwrap();
        let key = Key::new();
        crate::garden::Garden::open(a.clone()).unwrap();
        std::fs::write(a.join("seedbed/robin.md"), PRIVATE).unwrap();
        sync(&a, url, None, false, None, None).await.unwrap();
        must(tmp.path(), None, &["clone", "-q", url, b.to_str().unwrap()]).await.unwrap();
        // GitHub moves on, so git has to check out its readable copy over ours.
        std::fs::write(b.join("seedbed/other.md"), PRIVATE.replace("01P", "01R").replace("private: true\n", "")).unwrap();
        sync(&b, url, None, false, None, None).await.unwrap();
        let newer = PRIVATE.replace("asked", "has asked");
        std::fs::write(a.join("seedbed/robin.md"), &newer).unwrap();
        sync(&a, url, None, true, Some(&key), None).await.unwrap();
        assert_eq!(std::fs::read_to_string(a.join("seedbed/robin.md")).unwrap(), newer);
        assert!(a.join("seedbed/other.md").exists());
        assert!(!must(&remote, None, &["ls-tree", "-r", "--name-only", "main"]).await.unwrap().contains("robin"));
        assert_eq!(exposed(&a).await, 1, "the old copy is still in the history");
        // Off again: readable again, and nothing lost.
        sync(&a, url, None, false, Some(&key), None).await.unwrap();
        assert!(must(&remote, None, &["ls-tree", "-r", "--name-only", "main"]).await.unwrap().contains("seedbed/robin.md"));
        assert_eq!(std::fs::read_to_string(a.join("seedbed/robin.md")).unwrap(), newer);
    }

    fn with(body: &str, at: &str, private: bool) -> String {
        format!("---\nid: 01A\ntitle: Plan\ncreated: 2026-12-19T10:00:00Z\nupdated: {at}\n{}---\n\n{body}\n", if private { "private: true\n" } else { "" })
    }

    /// Two Macs with the same note, each with its own edit, backed up in turn.
    async fn two_macs(private: bool, first: &str, second: &str) -> (tempfile::TempDir, std::path::PathBuf, String) {
        let tmp = tempfile::tempdir().unwrap();
        let (remote, a, b) = (tmp.path().join("r.git"), tmp.path().join("a"), tmp.path().join("b"));
        must(tmp.path(), None, &["init", "-q", "--bare", "-b", "main", remote.to_str().unwrap()]).await.unwrap();
        let url = remote.to_str().unwrap().to_string();
        let key = Key::new();
        for d in [&a, &b] {
            crate::garden::Garden::open(d.clone()).unwrap();
        }
        let body = "One\n\nTwo\n\nThree\n\nFour";
        std::fs::write(a.join("seedbed/plan.md"), with(body, "2026-12-19T10:00:00Z", private)).unwrap();
        sync(&a, &url, None, private, Some(&key), None).await.unwrap();
        restore(&b, &url, None).await.unwrap();
        sync(&b, &url, None, private, Some(&key), None).await.unwrap();
        std::fs::write(a.join("seedbed/plan.md"), with(&body.replace(first.split('=').next().unwrap(), first.split('=').nth(1).unwrap()), "2026-12-20T10:00:00Z", private)).unwrap();
        std::fs::write(b.join("seedbed/plan.md"), with(&body.replace(second.split('=').next().unwrap(), second.split('=').nth(1).unwrap()), "2026-12-20T11:00:00Z", private)).unwrap();
        sync(&a, &url, None, private, Some(&key), None).await.unwrap();
        let said = sync(&b, &url, None, private, Some(&key), None).await.unwrap();
        // Everything settles: both Macs can go on backing up.
        sync(&b, &url, None, private, Some(&key), None).await.unwrap();
        sync(&a, &url, None, private, Some(&key), None).await.unwrap();
        (tmp, a, said)
    }

    #[tokio::test]
    async fn edits_in_different_places_on_two_macs_are_merged() {
        let (_t, a, said) = two_macs(false, "One=One, from A", "Four=Four, from B").await;
        let (notes, _) = crate::garden::Garden { root: a }.all();
        assert_eq!((notes.len(), said.as_str()), (1, "Backed up to GitHub"));
        assert!(notes[0].body.contains("from A") && notes[0].body.contains("from B"), "{}", notes[0].body);
    }

    #[tokio::test]
    async fn clashing_edits_on_two_macs_keep_both_versions() {
        for private in [false, true] {
            let (_t, a, said) = two_macs(private, "Two=Two, from A", "Two=Two, from B").await;
            assert!(said.contains("both versions are kept"), "{said}");
            let (notes, _) = crate::garden::Garden { root: a }.all();
            assert_eq!(notes.len(), 2, "private: {private}");
            let copy = notes.iter().find(|n| n.markers.contains(&TWO_VERSIONS.to_string())).unwrap();
            let other = notes.iter().find(|n| n.id == "01A").unwrap();
            assert!(copy.body.contains("from B") && other.body.contains("from A") && copy.vines == ["01A"] && copy.private == private);
        }
    }

    #[tokio::test]
    async fn restores_only_into_an_empty_garden() {
        let (_t, a, _) = two_macs(false, "One=1", "Four=4").await;
        let url = must(&a, None, &["remote", "get-url", "origin"]).await.unwrap();
        assert!(restore(&a, &url, None).await.unwrap_err().to_string().contains("already has notes"));
    }

    fn note(id: &str, body: &str, at: &str) -> String {
        format!("---\nid: {id}\ntitle: {id}\ncreated: 2026-12-19T10:00:00Z\nupdated: {at}\n---\n\n{body}\n")
    }

    /// Clear if it says "ok", or if it's out already and doesn't say "secret".
    fn cleared(s: &crate::model::Seed, out: bool) -> bool {
        s.body.contains("ok") || (out && !s.body.contains("secret"))
    }

    #[tokio::test]
    async fn everything_is_locked_until_its_cleared() {
        let tmp = tempfile::tempdir().unwrap();
        let (remote, a, b) = (tmp.path().join("r.git"), tmp.path().join("a"), tmp.path().join("b"));
        must(tmp.path(), None, &["init", "-q", "--bare", "-b", "main", remote.to_str().unwrap()]).await.unwrap();
        for d in [&a, &b] {
            std::fs::create_dir_all(d.join("seedbed")).unwrap();
        }
        std::fs::create_dir_all(a.join("attachments")).unwrap();
        let (url, key) = (remote.to_str().unwrap(), Key::new());
        let w = |d: &Path, f: &str, t: &str| std::fs::write(d.join(f), t).unwrap();
        let go = async |d: &Path| sync(d, url, None, true, Some(&key), Some(&cleared)).await.unwrap();
        let at = |n: u8| format!("2026-12-20T1{n}:00:00Z");
        w(&a, "seedbed/plan.md", &note("PLAN", "ok the cutover", &at(0)));
        w(&a, "seedbed/new.md", &note("NEW", "NOBODYLOOKED yet", &at(0)));
        w(&a, "_scratchpad.md", "SCRATCHWORDS");
        w(&a, "attachments/payslip.png", "PIXELS");
        go(&a).await;
        let history = || async { must(&remote, None, &["log", "--all", "-p", "--text", "--format=%B"]).await.unwrap() };
        let h = history().await;
        assert!(h.contains("ok the cutover"));
        for x in ["NOBODYLOOKED", "SCRATCHWORDS", "PIXELS", "payslip", "new.md"] {
            assert!(!h.contains(x), "{x}");
        }
        // Cleared later: it goes up readable, and the locked copy goes.
        w(&a, "seedbed/new.md", &note("NEW", "ok, looked at", &at(1)));
        go(&a).await;
        let files = must(&remote, None, &["ls-tree", "-r", "--name-only", "main"]).await.unwrap();
        assert!(files.contains("seedbed/new.md") && history().await.contains("ok, looked at"), "{files}");
        // Another Mac gets all of it, and leaves what's out readable.
        go(&b).await;
        go(&b).await;
        assert_eq!(std::fs::read_to_string(b.join("_scratchpad.md")).unwrap(), "SCRATCHWORDS");
        assert!(must(&remote, None, &["ls-tree", "-r", "--name-only", "main"]).await.unwrap().contains("seedbed/new.md"));
        // Something sensitive is added: that version never goes up readable.
        w(&a, "seedbed/plan.md", &note("PLAN", "the cutover, and a secret PAYFIGURE", &at(2)));
        go(&a).await;
        assert!(!history().await.contains("PAYFIGURE"));
        go(&b).await;
        assert!(std::fs::read_to_string(b.join("seedbed/plan.md")).unwrap().contains("PAYFIGURE"), "still reaches your other Mac");
        go(&a).await;
        assert!(std::fs::read_to_string(a.join("seedbed/plan.md")).unwrap().contains("PAYFIGURE"));
    }

    /// One Mac's edit is cleared, the other's isn't, whichever comes first.
    #[tokio::test]
    async fn a_locked_edit_and_a_cleared_one_are_both_kept() {
        for (first, second) in [("ok FROMA", "FROMB waiting"), ("FROMA waiting", "ok FROMB")] {
            let tmp = tempfile::tempdir().unwrap();
            let (remote, a, b) = (tmp.path().join("r.git"), tmp.path().join("a"), tmp.path().join("b"));
            must(tmp.path(), None, &["init", "-q", "--bare", "-b", "main", remote.to_str().unwrap()]).await.unwrap();
            for d in [&a, &b] {
                std::fs::create_dir_all(d.join("seedbed")).unwrap();
            }
            let (url, key) = (remote.to_str().unwrap(), Key::new());
            let go = async |d: &Path| sync(d, url, None, true, Some(&key), Some(&cleared)).await.unwrap();
            std::fs::write(a.join("seedbed/plan.md"), note("PLAN", "ok start", "2026-12-20T10:00:00Z")).unwrap();
            go(&a).await;
            go(&b).await;
            std::fs::write(a.join("seedbed/plan.md"), note("PLAN", first, "2026-12-20T11:00:00Z")).unwrap();
            std::fs::write(b.join("seedbed/plan.md"), note("PLAN", second, "2026-12-20T12:00:00Z")).unwrap();
            go(&a).await;
            go(&b).await;
            go(&b).await;
            go(&a).await;
            for d in [&a, &b] {
                let all: String = crate::garden::Garden { root: d.clone() }.all().0.iter().map(|s| format!("{}\n", s.body)).collect();
                assert!(all.contains("FROMA") && all.contains("FROMB"), "{first} / {second}: {all}");
            }
            let h = must(&remote, None, &["log", "--all", "-p", "--text", "--format=%B"]).await.unwrap();
            assert!(!h.contains("waiting"), "never readable");
        }
    }
}
