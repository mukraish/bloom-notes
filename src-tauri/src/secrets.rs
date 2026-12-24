//! Tokens live in the OS keychain (macOS Keychain, Windows Credential
//! Manager, Linux Secret Service), never in files or the garden repo.

use crate::error::Result;

const SERVICE: &str = "bloom-notes";

/// The only names the UI may write.
pub const KNOWN: &[&str] = &[
    "google_client_secret",
    "google_refresh_token",
    "google_directory_token",
    "slack_token",
    "jira_token",
    "confluence_token",
    "github_token",
    // Opens the private notes in the backup.
    "backup_key",
    "anthropic_api_key",
    "openai_api_key",
    "compatible_api_key",
];

fn entry(name: &str) -> Result<keyring::Entry> {
    Ok(keyring::Entry::new(SERVICE, name)?)
}

pub fn get(name: &str) -> Option<String> {
    // Tests never read your Keychain: a live try that needs a key takes it
    // from BLOOM_TEST_<NAME>, set in your own shell.
    #[cfg(test)]
    return std::env::var(format!("BLOOM_TEST_{}", name.to_uppercase())).ok().filter(|s| !s.is_empty());
    #[cfg(not(test))]
    entry(name).ok()?.get_password().ok().filter(|s| !s.is_empty())
}

pub fn set(name: &str, value: &str) -> Result<()> {
    if !KNOWN.contains(&name) {
        crate::bail!("unknown secret {name}");
    }
    entry(name)?.set_password(value)?;
    Ok(())
}

pub fn delete(name: &str) -> Result<()> {
    match entry(name)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.into()),
    }
}

pub fn has(name: &str) -> bool {
    get(name).is_some()
}
