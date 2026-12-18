// Prevents an extra console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if std::env::args().any(|a| a == "--mcp") {
        return bloom_notes_lib::run_mcp();
    }
    bloom_notes_lib::run()
}
