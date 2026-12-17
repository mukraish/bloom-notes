//! Garden backup: commit everything and push to your private GitHub repo.
//! Uses the system `git`, so your existing SSH key or credential helper just
//! works. If a GitHub token is saved in the keychain, it is passed to git for
//! that one command only, as an HTTP header, and never written to disk.

use crate::error::Result;
use base64::Engine;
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

/// Commits any changes, then (with a remote) rebases onto it and pushes.
/// Returns a short human message.
pub async fn sync(dir: &Path, remote: &str, token: Option<&str>) -> Result<String> {
    ensure_repo(dir, remote).await?;
    must(dir, None, &["add", "-A"]).await?;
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

    let branch = must(dir, None, &["rev-parse", "--abbrev-ref", "HEAD"]).await?;
    let remote_has_branch = git(dir, token, &["ls-remote", "--exit-code", "--heads", "origin", &branch]).await?;
    if remote_has_branch.ok {
        let pull = git(dir, token, &["pull", "--rebase", "--autostash", "-q", "origin", &branch]).await?;
        if !pull.ok {
            let _ = git(dir, None, &["rebase", "--abort"]).await;
            crate::bail!("Couldn't merge changes from GitHub: {}", pull.stderr);
        }
    } else if !remote_has_branch.stderr.is_empty() && remote_has_branch.stderr.contains("fatal") {
        crate::bail!("Can't reach the GitHub repo: {}", remote_has_branch.stderr);
    }
    must(dir, token, &["push", "-q", "-u", "origin", &branch]).await?;
    Ok("Backed up to GitHub".into())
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
        let msg = sync(&garden, remote.to_str().unwrap(), None).await.unwrap();
        assert_eq!(msg, "Backed up to GitHub");

        // Nothing new: still succeeds.
        sync(&garden, remote.to_str().unwrap(), None).await.unwrap();

        std::fs::write(garden.join("b.md"), "more").unwrap();
        sync(&garden, remote.to_str().unwrap(), None).await.unwrap();
        let log = must(&remote, None, &["log", "--oneline"]).await.unwrap();
        assert_eq!(log.lines().count(), 2, "{log}");
    }
}
