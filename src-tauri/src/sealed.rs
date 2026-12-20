//! Private notes, encrypted in the backup.
//!
//! The garden folder is the git repo, and its files stay readable on this
//! Mac. With this on, anything private is kept out of git, and an encrypted
//! copy goes in `_private/` instead, under a name that says nothing. On
//! another Mac, the recovery key turns the copies back into notes.
//!
//! What was last sealed or opened is remembered in `.git/bloom-sealed.json`,
//! so a note you deleted here can be told from one that's new from elsewhere.

use crate::app::App;
use crate::error::Result;
use crate::garden::{Garden, ONE_ON_ONE_PLOT};
use base64::Engine;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Component, Path, PathBuf};

pub const DIR: &str = "_private";
const STATE: &str = ".git/bloom-sealed.json";
const HEAD: &str = "bloom-sealed-1\n";
const ALPHABET: &[u8] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

#[derive(Clone)]
pub struct Key([u8; 32]);

impl Key {
    pub fn new() -> Key {
        let mut k = [0u8; 32];
        rand::rng().fill_bytes(&mut k);
        Key(k)
    }

    /// "BLOOM-XXXXX-XXXXX-…": the key and a checksum, for a person to keep.
    pub fn to_text(&self) -> String {
        let mut bytes = self.0.to_vec();
        bytes.extend(&Sha256::digest(self.0)[..2]);
        let (mut bits, mut n, mut out) = (0u32, 0, String::new());
        for b in bytes {
            bits = (bits << 8) | u32::from(b);
            n += 8;
            while n >= 5 {
                n -= 5;
                out.push(ALPHABET[(bits >> n) as usize & 31] as char);
            }
            bits &= (1 << n) - 1;
        }
        if n > 0 {
            out.push(ALPHABET[(bits << (5 - n)) as usize & 31] as char);
        }
        let groups: Vec<String> = out.as_bytes().chunks(5).map(|c| String::from_utf8_lossy(c).into_owned()).collect();
        format!("BLOOM-{}", groups.join("-"))
    }

    pub fn parse(text: &str) -> Result<Key> {
        let up = text.trim().to_uppercase();
        let body = up.strip_prefix("BLOOM").unwrap_or(&up);
        let (mut bits, mut n, mut bytes) = (0u32, 0, vec![]);
        for c in body.chars().filter(|c| !c.is_whitespace() && *c != '-') {
            let c = match c { 'O' => '0', 'I' | 'L' => '1', c => c };
            let Some(v) = ALPHABET.iter().position(|a| *a as char == c) else { crate::bail!("That isn't a recovery key: it has a “{c}” in it.") };
            bits = (bits << 5) | v as u32;
            n += 5;
            if n >= 8 {
                n -= 8;
                bytes.push((bits >> n) as u8);
                bits &= (1 << n) - 1;
            }
        }
        let k: [u8; 32] = match bytes.get(..32).and_then(|b| b.try_into().ok()) {
            Some(k) if bytes.len() == 34 && Sha256::digest(k)[..2] == bytes[32..] => k,
            _ => crate::bail!("That recovery key isn't complete, or has a typo."),
        };
        Ok(Key(k))
    }

    /// From words you chose. Slow on purpose: whoever has the backup can try
    /// guesses, so each one has to cost something.
    fn from_words(phrase: &str, salt: &[u8]) -> Result<Key> {
        let words = phrase.split_whitespace().collect::<Vec<_>>().join(" ");
        let mut k = [0u8; 32];
        let made = argon2::Params::new(128 * 1024, 4, 1, Some(32)).and_then(|p| argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, p).hash_password_into(words.as_bytes(), salt, &mut k));
        if made.is_err() {
            crate::bail!("Couldn't make a key from that passphrase.");
        }
        Ok(Key(k))
    }

    fn cipher(&self) -> XChaCha20Poly1305 {
        XChaCha20Poly1305::new((&self.0).into())
    }

    /// The sealed copy's name: the same for a path every time, and meaningless without the key.
    fn name(&self, rel: &str) -> String {
        let h = Sha256::new().chain_update(b"bloom-name").chain_update(self.0).chain_update(rel.as_bytes()).finalize();
        format!("{}.sealed", hex(&h[..16]))
    }

    fn seal(&self, name: &str, rel: &str, bytes: &[u8]) -> Result<String> {
        let mut plain = (rel.len() as u32).to_be_bytes().to_vec();
        plain.extend(rel.as_bytes());
        plain.extend(bytes);
        let mut nonce = [0u8; 24];
        rand::rng().fill_bytes(&mut nonce);
        let Ok(ct) = self.cipher().encrypt(XNonce::from_slice(&nonce), Payload { msg: &plain, aad: name.as_bytes() }) else { crate::bail!("Couldn't encrypt a private note.") };
        let mut all = nonce.to_vec();
        all.extend(ct);
        Ok(format!("{HEAD}{}\n", base64::engine::general_purpose::STANDARD.encode(all)))
    }

    fn open(&self, name: &str, text: &str) -> Result<(String, Vec<u8>)> {
        let raw = text.strip_prefix(HEAD).and_then(|t| base64::engine::general_purpose::STANDARD.decode(t.trim()).ok()).filter(|r| r.len() > 24);
        let Some(raw) = raw else { crate::bail!("An encrypted note in the backup is damaged ({name}).") };
        let Ok(plain) = self.cipher().decrypt(XNonce::from_slice(&raw[..24]), Payload { msg: &raw[24..], aad: name.as_bytes() }) else {
            crate::bail!("This backup's private notes were encrypted with a different recovery key. Paste that key in Settings.");
        };
        let n = plain.get(..4).map_or(usize::MAX, |b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as usize);
        let Some(rel) = n.checked_add(4).and_then(|end| plain.get(4..end)).and_then(|b| String::from_utf8(b.to_vec()).ok()) else { crate::bail!("An encrypted note in the backup is damaged ({name}).") };
        // Never outside the garden, nor into git's own files.
        let p = Path::new(&rel);
        if rel.is_empty() || !p.components().all(|c| matches!(c, Component::Normal(_))) || rel.starts_with('.') || rel.starts_with(DIR) {
            crate::bail!("An encrypted note in the backup has a path that isn't allowed.");
        }
        Ok((rel.clone(), plain[4 + rel.len()..].to_vec()))
    }
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn hash(b: &[u8]) -> String {
    hex(&Sha256::digest(b))
}

#[derive(Serialize, Deserialize, Clone)]
struct Known {
    path: String,
    hash: String,
}

type State = BTreeMap<String, Known>;

fn state(root: &Path) -> State {
    std::fs::read_to_string(root.join(STATE)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn put(path: &Path, bytes: &[u8]) -> Result<()> {
    if let Some(d) = path.parent() {
        std::fs::create_dir_all(d)?;
    }
    // Written beside it, then swapped in, so a crash never leaves half a note.
    let tmp = PathBuf::from(format!("{}.md.tmp", path.display()));
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(tmp, path)?;
    Ok(())
}

fn keep_state(root: &Path, s: &State) -> Result<()> {
    put(&root.join(STATE), serde_json::to_string(s)?.as_bytes())
}

fn sealed_files(root: &Path) -> BTreeSet<String> {
    std::fs::read_dir(root.join(DIR)).map(|d| d.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n.ends_with(".sealed")).collect()).unwrap_or_default()
}

/// What a passphrase is mixed with. Not a secret; another Mac needs it.
const SALT: &str = "_private/passphrase-salt.txt";

/// Long enough that guessing it isn't practical.
pub fn strong_enough(phrase: &str) -> Result<()> {
    let words: BTreeSet<String> = phrase.split_whitespace().map(str::to_lowercase).collect();
    let letters = phrase.chars().filter(|c| !c.is_whitespace()).collect::<BTreeSet<_>>().len();
    let long = phrase.trim().chars().count() >= 20;
    let spoken = words.len() >= 4 && letters >= 8;
    if !(long && (spoken || generated(phrase.trim()))) {
        crate::bail!("Use at least 20 characters: a password your password manager makes, or four or more words picked at random. A quote, or a name with a year, is easy to guess.");
    }
    Ok(())
}

/// Looks like what a password manager makes: all sorts of characters, and
/// nothing said twice.
fn generated(p: &str) -> bool {
    let c: Vec<char> = p.chars().collect();
    let kinds = [char::is_lowercase, char::is_uppercase, |x: char| x.is_ascii_digit(), |x: char| !x.is_alphanumeric()].iter().filter(|f| c.iter().any(|&x| f(x))).count();
    let repeats = (0..c.len().saturating_sub(3)).any(|i| (i + 1..c.len().saturating_sub(3)).any(|j| c[i..i + 4] == c[j..j + 4]));
    // "abcd", "1234": typed, not made.
    let runs = c.windows(4).any(|w| w.windows(2).all(|p| p[1] as u32 == p[0].to_ascii_lowercase() as u32 + 1 || p[1].to_ascii_lowercase() as u32 == p[0] as u32 + 1));
    kinds >= 3 && c.iter().collect::<BTreeSet<_>>().len() >= 14 && !repeats && !runs
}

/// Ready for a new key: what was encrypted with the old one is made again at
/// the next backup.
fn start_over(root: &Path) -> Result<()> {
    if locked(root) > 0 {
        crate::bail!("This backup has encrypted notes this Mac can't open. Add their key first.");
    }
    for n in sealed_files(root) {
        std::fs::remove_file(root.join(DIR).join(n))?;
    }
    if root.join(".git").is_dir() {
        keep_state(root, &State::new())?;
    }
    let _ = std::fs::remove_file(root.join(SALT));
    Ok(())
}

/// Changes to a key Bloom made, shown to you once.
pub fn use_new(root: &Path, key: &str) -> Result<Key> {
    let k = Key::parse(key)?;
    start_over(root)?;
    Ok(k)
}

/// Changes to a key made from your own words. Anything already encrypted is
/// made again with it at the next backup.
pub fn choose_words(root: &Path, phrase: &str) -> Result<Key> {
    strong_enough(phrase)?;
    start_over(root)?;
    let mut salt = [0u8; 16];
    rand::rng().fill_bytes(&mut salt);
    let key = Key::from_words(phrase, &salt)?;
    put(&root.join(SALT), hex(&salt).as_bytes())?;
    Ok(key)
}

/// The key someone typed: a recovery key, or the passphrase for this backup.
pub fn typed_key(root: &Path, typed: &str) -> Result<Key> {
    let key = match Key::parse(typed) {
        Ok(k) => k,
        Err(e) => {
            let salt = std::fs::read_to_string(root.join(SALT)).ok().map(|t| t.trim().to_string()).filter(|t| t.len() == 32 && t.is_ascii());
            let Some(salt) = salt else { return Err(e) };
            let bytes: Vec<u8> = (0..16).filter_map(|i| u8::from_str_radix(&salt[i * 2..i * 2 + 2], 16).ok()).collect();
            Key::from_words(typed, &bytes)?
        }
    };
    // Say so now if it doesn't fit, rather than at the next backup.
    if let Some(n) = sealed_files(root).first() {
        key.open(n, &std::fs::read_to_string(root.join(DIR).join(n))?)?;
    }
    Ok(key)
}

/// Encrypted copies that this Mac hasn't opened.
pub fn locked(root: &Path) -> usize {
    let s = state(root);
    sealed_files(root).iter().filter(|n| !s.contains_key(*n)).count()
}

/// Which notes may go up readable, when everything else is locked until it's
/// been looked at.
pub struct Rule<'a> {
    /// Asked about each note, and whether the backup already has it readable
    /// exactly as it is now.
    pub open: &'a (dyn Fn(&crate::model::Seed, bool) -> bool + Sync),
    pub out: BTreeSet<String>,
}

/// Everything that is private, or could quote something private, by path. With
/// a rule, also everything that hasn't been cleared.
pub fn private_paths(root: &Path, rule: Option<&Rule>) -> Vec<String> {
    let (seeds, unreadable) = Garden { root: root.to_path_buf() }.all();
    let mut out: BTreeSet<String> = BTreeSet::new();
    let mut ids = vec![];
    let mut bodies = vec![];
    for s in seeds {
        if s.private || App::is_one_on_one(&s) || s.plot.as_deref() == Some(ONE_ON_ONE_PLOT) || s.body.contains("🔒 _Drawn from your 1:1s") || rule.is_some_and(|r| !(r.open)(&s, r.out.contains(&s.path))) {
            out.insert(s.path);
            ids.push(s.id);
            bodies.push(s.body);
        }
    }
    // A note that can't be read might be a private one.
    out.extend(unreadable.iter().filter_map(|p| p.split_once(".md:").map(|(p, _)| format!("{p}.md"))));
    // What you know about people, and why notes connect.
    out.extend([crate::farmers::FILE, "_connections.toml"].iter().filter(|f| root.join(f).is_file()).map(|f| f.to_string()));
    let files = |dir: &str| -> Vec<String> { std::fs::read_dir(root.join(dir)).map(|d| d.flatten().filter(|e| e.path().is_file()).map(|e| format!("{dir}/{}", e.file_name().to_string_lossy())).collect()).unwrap_or_default() };
    // Answers drawn from a private note, and pictures in one.
    for f in files("_conversations") {
        if std::fs::read_to_string(root.join(&f)).map_or(true, |t| ids.iter().any(|id| t.contains(id.as_str()))) {
            out.insert(f);
        }
    }
    for f in files("attachments") {
        let name = f.rsplit('/').next().unwrap_or(&f).to_string();
        if bodies.iter().any(|b| b.contains(&name) || b.contains(&name.replace(' ', "%20"))) {
            out.insert(f);
        }
    }
    // Nobody can vouch for the rest: pictures, the Scratchpad, lists Bloom
    // keeps. A topic's own page goes with its notes.
    if rule.is_some() {
        let with_locked: BTreeSet<String> = out.iter().filter_map(|p| p.rsplit_once('/').map(|(d, _)| d.to_string())).collect();
        for f in every_file(root) {
            let (dir, name) = f.rsplit_once('/').unwrap_or(("", &f));
            let note = f.ends_with(".md") && !f.split('/').any(|p| p.starts_with('_'));
            let topic = name == "_bed.md" && !with_locked.contains(dir) && std::fs::read_to_string(root.join(&f)).is_ok_and(|t| crate::sensitive::signs(&crate::model::Seed { body: t, ..Default::default() }).is_empty());
            if !note && !topic {
                out.insert(f);
            }
        }
    }
    // Once sealed, these stay so: the note that made them private may be gone.
    out.extend(state(root).into_values().map(|k| k.path).filter(|p| (p.starts_with("_conversations/") || p.starts_with("attachments/")) && root.join(p).is_file()));
    out.into_iter().collect()
}

/// Every file in the garden, without git's own or the sealed copies.
fn every_file(root: &Path) -> Vec<String> {
    let (mut out, mut dirs) = (vec![], vec![root.to_path_buf()]);
    while let Some(d) = dirs.pop() {
        for e in std::fs::read_dir(&d).into_iter().flatten().flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            let p = e.path();
            if name.starts_with('.') || name.ends_with(".md.tmp") || (d == root && name == DIR) {
                continue;
            }
            if p.is_dir() {
                dirs.push(p);
            } else if let Ok(rel) = p.strip_prefix(root) {
                out.push(rel.to_string_lossy().replace('\\', "/"));
            }
        }
    }
    out
}

/// Opens copies this Mac hasn't seen. A file that's already here wins: it gets sealed again.
fn open_new(root: &Path, key: &Key, st: &mut State) -> Result<usize> {
    let mut n = 0;
    for name in sealed_files(root) {
        let (rel, bytes) = key.open(&name, &std::fs::read_to_string(root.join(DIR).join(&name))?)?;
        let (h, to) = (hash(&bytes), root.join(&rel));
        let here = std::fs::read(&to).ok().map(|b| hash(&b));
        let was = st.get(&name).map(|k| k.hash.clone());
        if was.as_ref() == Some(&h) {
            continue;
        }
        // Newer from another Mac, and not changed here since.
        if here.is_none() || here == was {
            put(&to, &bytes)?;
            n += 1;
        } else if here.as_ref() != Some(&h) {
            // Changed here too: both are kept, for you to choose on Today.
            if let Some((theirs, mine)) = std::fs::read(&to).ok().and_then(|b| crate::sync::notes(&bytes, &b)).filter(|(t, m)| t.body != m.body) {
                crate::sync::beside(root, &theirs, mine)?;
                put(&to, &bytes)?;
                n += 1;
            }
        }
        st.insert(name, Known { path: rel, hash: h });
    }
    Ok(n)
}

/// What was sealed for this backup, to check and put back after the pull.
pub struct Sealed {
    pub paths: Vec<String>,
    /// Path, what's in it, and whether that's new since the last backup.
    contents: Vec<(String, Vec<u8>, bool)>,
}

/// Before the commit: opens what's new, then seals what's private.
pub fn before_commit(root: &Path, key: &Key, rule: Option<&Rule>) -> Result<Sealed> {
    let mut st = state(root);
    // A copy that's known but was deleted from the folder by hand is simply made again.
    open_new(root, key, &mut st)?;
    let paths = private_paths(root, rule);
    let mut contents = vec![];
    let mut names = BTreeSet::new();
    for rel in &paths {
        let bytes = std::fs::read(root.join(rel))?;
        let (name, h) = (key.name(rel), hash(&bytes));
        let file = root.join(DIR).join(&name);
        let current = file.is_file() && st.get(&name).is_some_and(|k| k.hash == h);
        if !current {
            put(&file, key.seal(&name, rel, &bytes)?.as_bytes())?;
            st.insert(name.clone(), Known { path: rel.clone(), hash: h });
        }
        names.insert(name);
        contents.push((rel.clone(), bytes, !current));
    }
    // Deleted, moved or no longer private.
    let gone: Vec<String> = st.keys().filter(|n| !names.contains(*n)).cloned().collect();
    for n in gone {
        let _ = std::fs::remove_file(root.join(DIR).join(&n));
        st.remove(&n);
    }
    keep_state(root, &st)?;
    Ok(Sealed { paths, contents })
}

/// After the pull, whether it worked or not. `upstream` gives a file as GitHub
/// had it, and `tracked` says whether git now holds a path as a readable file.
pub fn after_pull(root: &Path, key: &Key, sealed: &Sealed, upstream: &BTreeMap<String, Vec<u8>>, tracked: &BTreeSet<String>) -> Result<()> {
    let mut st = state(root);
    let here = sealed_files(root);
    for (rel, bytes, new) in &sealed.contents {
        let (to, name) = (root.join(rel), key.name(rel));
        if tracked.contains(rel) {
            // Another Mac cleared it, and its version is here now. If this
            // one changed as well, keep both.
            if *new {
                if let Some((theirs, mine)) = std::fs::read(&to).ok().and_then(|b| crate::sync::notes(&b, bytes)).filter(|(t, m)| t.body != m.body) {
                    crate::sync::beside(root, &theirs, mine)?;
                }
            }
            continue;
        }
        let now = std::fs::read(&to).ok();
        // Git removes or overwrites an ignored file when GitHub still has the old readable one.
        let lost = now.is_none() || (now.as_ref() != Some(bytes) && now.as_ref() == upstream.get(rel));
        if here.contains(&name) {
            if lost {
                put(&to, bytes)?;
            }
        } else if now.as_ref() == Some(bytes) || lost {
            // Deleted or renamed on another Mac. Set aside rather than deleted.
            put(&root.join(".git/bloom-removed").join(rel), bytes)?;
            let _ = std::fs::remove_file(&to);
            st.remove(&name);
        }
    }
    let r = open_new(root, key, &mut st);
    keep_state(root, &st)?;
    r.map(|_| ())
}

/// Turned off: the copies go, and the notes are backed up readable again.
pub fn stop(root: &Path, key: Option<&Key>) -> Result<()> {
    if sealed_files(root).is_empty() {
        return Ok(());
    }
    if locked(root) > 0 && key.is_none() {
        crate::bail!("This backup has encrypted private notes. Paste its recovery key in Settings to open them.");
    }
    let mut st = state(root);
    if let Some(k) = key {
        open_new(root, k, &mut st)?;
    }
    for n in sealed_files(root) {
        std::fs::remove_file(root.join(DIR).join(n))?;
    }
    keep_state(root, &State::new())
}

/// Opens everything in a backup that was just restored.
pub fn unlock(root: &Path, key: &Key) -> Result<()> {
    let mut st = state(root);
    open_new(root, key, &mut st)?;
    keep_state(root, &st)
}

/// Seals one file into a copy made for someone else.
pub fn put_in(to: &Path, key: &Key, rel: &str, bytes: &[u8]) -> Result<()> {
    let name = key.name(rel);
    put(&to.join(DIR).join(&name), key.seal(&name, rel, bytes)?.as_bytes())
}

/// Everything sealed in such a copy, opened.
pub fn all_in(from: &Path, key: &Key) -> Result<Vec<(String, Vec<u8>)>> {
    sealed_files(from).iter().map(|n| key.open(n, &std::fs::read_to_string(from.join(DIR).join(n))?).map_err(|_| crate::error::Error::msg("That key doesn't open these notes. Each shared copy has its own."))).collect()
}

pub fn count_in(from: &Path) -> usize {
    sealed_files(from).len()
}

/// The note inside an encrypted copy, as it was at some commit.
pub fn peek(key: &Key, name: &str, text: &str) -> Option<(String, Vec<u8>)> {
    key.open(name.rsplit('/').next()?, text).ok()
}

/// Tells git to leave these alone: in `.git/info/exclude`, which isn't backed
/// up, since the list itself would give names away.
pub fn exclude(root: &Path, paths: &[String]) -> Result<()> {
    const START: &str = "# bloom: private notes (kept up to date by Bloom)";
    const END: &str = "# bloom: end";
    let f = root.join(".git/info/exclude");
    let old = std::fs::read_to_string(&f).unwrap_or_default();
    let mut keep: Vec<&str> = vec![];
    let mut inside = false;
    for l in old.lines() {
        match l {
            START => inside = true,
            END => inside = false,
            l if !inside => keep.push(l),
            _ => {}
        }
    }
    let mut out = keep.join("\n");
    if !paths.is_empty() {
        out.push_str(&format!("\n{START}\n"));
        for p in paths {
            let esc: String = p.chars().flat_map(|c| if "\\*?[]#! ".contains(c) { vec!['\\', c] } else { vec![c] }).collect();
            out.push_str(&format!("/{esc}\n"));
        }
        out.push_str(END);
    }
    put(&f, format!("{}\n", out.trim_start()).as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recovery_keys_read_back_and_catch_typos() {
        let k = Key::new();
        let t = k.to_text();
        assert_eq!(Key::parse(&format!("  {} ", t.to_lowercase())).unwrap().0, k.0);
        let mut typo: Vec<char> = t.chars().collect();
        typo[8] = if typo[8] == 'A' { 'B' } else { 'A' };
        assert!(Key::parse(&typo.into_iter().collect::<String>()).is_err());
        assert!(Key::parse("BLOOM-ABC").is_err() && Key::parse("").is_err());
    }

    #[test]
    fn sealed_copies_open_only_with_the_key_and_stay_in_the_garden() {
        let k = Key::new();
        let n = k.name("seedbed/a.md");
        let s = k.seal(&n, "seedbed/a.md", b"medical leave").unwrap();
        assert!(!s.contains("medical") && !n.contains("seedbed"));
        assert_eq!(k.open(&n, &s).unwrap(), ("seedbed/a.md".into(), b"medical leave".to_vec()));
        assert!(Key::new().open(&n, &s).is_err());
        assert!(k.open("other.sealed", &s).is_err(), "copies can't be swapped");
        for bad in ["../x.md", "/etc/x", ".git/config", "_private/x"] {
            assert!(k.open("n", &k.seal("n", bad, b"x").unwrap()).is_err(), "{bad}");
        }
    }

    #[test]
    fn your_own_words_make_the_same_key_on_another_mac() {
        let tmp = tempfile::tempdir().unwrap();
        for weak in ["password", "correct horse", "a a a a a a a a a a a a a", "Liverpool2026LiverpoolFC!"] {
            assert!(choose_words(tmp.path(), weak).is_err(), "{weak}");
        }
        for vault in ["k7#Qm2vX9pL$4tRz8wNb", "Xq4-vB9t-Lm2z-Rk7w-Pn3c"] {
            assert!(strong_enough(vault).is_ok(), "{vault}");
        }
        for weak in ["Abcdefghijklmnop1234!", "Summer2026!Summer2026!"] {
            assert!(strong_enough(weak).is_err(), "{weak}");
        }
        let words = "orbit kettle maple thursday";
        let k = choose_words(tmp.path(), words).unwrap();
        let name = k.name("a.md");
        put(&tmp.path().join(DIR).join(&name), k.seal(&name, "a.md", b"x").unwrap().as_bytes()).unwrap();
        assert_eq!(typed_key(tmp.path(), "  orbit  kettle maple thursday ").unwrap().0, k.0);
        assert!(typed_key(tmp.path(), "orbit kettle maple friday").is_err());
        assert!(typed_key(tmp.path(), &Key::new().to_text()).is_err(), "a key for another backup");
        assert!(typed_key(tmp.path(), &k.to_text()).is_ok());
    }
}
