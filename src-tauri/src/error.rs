//! One error type for every command. It crosses into the UI as a plain string.

use std::fmt;

#[derive(Debug)]
pub struct Error(pub String);

pub type Result<T> = std::result::Result<T, Error>;

impl Error {
    pub fn msg(m: impl Into<String>) -> Self {
        Error(m.into())
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Error {}

impl serde::Serialize for Error {
    fn serialize<S: serde::Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        s.serialize_str(&self.0)
    }
}

macro_rules! from_err {
    ($($t:ty => $label:literal),* $(,)?) => {
        $(impl From<$t> for Error {
            fn from(e: $t) -> Self { Error(format!("{}: {}", $label, e)) }
        })*
    };
}

from_err!(
    std::io::Error => "file error",
    rusqlite::Error => "index error",
    reqwest::Error => "network error",
    serde_yaml::Error => "frontmatter error",
    serde_json::Error => "JSON error",
    toml::de::Error => "almanac error",
    toml::ser::Error => "almanac error",
    keyring::Error => "keychain error",
    tauri::Error => "app error",
);

/// Shorthand for `Err(Error::msg(format!(...)))`.
#[macro_export]
macro_rules! bail {
    ($($arg:tt)*) => { return Err($crate::error::Error::msg(format!($($arg)*))) };
}
