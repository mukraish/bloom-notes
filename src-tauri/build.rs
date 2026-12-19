fn main() {
    #[cfg(target_os = "macos")]
    listener();
    tauri_build::build()
}

/// Builds bloom-listen, the helper that hears meetings (see listen/main.swift),
/// where Tauri looks for programs to bundle. It's always built for both Apple
/// Silicon and Intel, so any Mac build can use it, the universal one included.
#[cfg(target_os = "macos")]
fn listener() {
    use std::process::Command;
    println!("cargo:rerun-if-changed=listen/main.swift");
    println!("cargo:rerun-if-changed=listen/Info.plist");
    println!("cargo:rerun-if-changed=binaries");
    std::fs::create_dir_all("binaries").expect("binaries folder");
    // Tauri asks for the one named after what it's building.
    let names = ["aarch64", "x86_64", "universal"].map(|a| format!("binaries/bloom-listen-{a}-apple-darwin"));
    let newer = |a: &str, b: &str| Some(std::fs::metadata(a).ok()?.modified().ok()? > std::fs::metadata(b).ok()?.modified().ok()?);
    if names.iter().all(|n| ["listen/main.swift", "listen/Info.plist", "build.rs"].iter().all(|src| newer(n, src) == Some(true))) {
        return;
    }
    let dir = std::env::var("OUT_DIR").expect("OUT_DIR");
    let run = |cmd: &mut Command| {
        let ok = cmd.status().is_ok_and(|s| s.success());
        assert!(ok, "couldn't build listen/main.swift: it needs the macOS 26 SDK, from Xcode 26 or its command line tools (xcode-select --install)");
    };
    let halves = ["arm64", "x86_64"].map(|arch| {
        let out = format!("{dir}/bloom-listen-{arch}");
        run(Command::new("xcrun")
            .args(["swiftc", "-parse-as-library", "-O", "-target", &format!("{arch}-apple-macos12.0"), "listen/main.swift", "-o", &out])
            // Its name and reasons for listening, for macOS's permission prompts.
            .args(["-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist", "-Xlinker", "listen/Info.plist"]));
        out
    });
    for name in &names {
        run(Command::new("xcrun").args(["lipo", "-create", &halves[0], &halves[1], "-output", name]));
    }
}
