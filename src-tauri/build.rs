fn main() {
    #[cfg(target_os = "macos")]
    listener();
    tauri_build::build()
}

/// Builds bloom-listen, the helper that hears meetings (see listen/main.swift),
/// where Tauri looks for programs to bundle.
#[cfg(target_os = "macos")]
fn listener() {
    use std::process::Command;
    println!("cargo:rerun-if-changed=listen/main.swift");
    println!("cargo:rerun-if-changed=listen/Info.plist");
    let target = std::env::var("TARGET").expect("TARGET");
    let arch = if target.starts_with("aarch64") { "arm64" } else { "x86_64" };
    std::fs::create_dir_all("binaries").expect("binaries folder");
    let out = format!("binaries/bloom-listen-{target}");
    let newer = |a: &str, b: &str| Some(std::fs::metadata(a).ok()?.modified().ok()? > std::fs::metadata(b).ok()?.modified().ok()?);
    if newer(&out, "listen/main.swift") == Some(true) && newer(&out, "listen/Info.plist") == Some(true) {
        return;
    }
    let ok = Command::new("xcrun")
        .args(["swiftc", "-parse-as-library", "-O", "-target", &format!("{arch}-apple-macos12.0"), "listen/main.swift", "-o", &out])
        // Its name and reasons for listening, for macOS's permission prompts.
        .args(["-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist", "-Xlinker", "listen/Info.plist"])
        .status()
        .is_ok_and(|s| s.success());
    assert!(ok, "couldn't build listen/main.swift: it needs Xcode's command line tools (xcode-select --install)");
}
