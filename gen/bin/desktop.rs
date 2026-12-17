#![cfg_attr(
    all(not(debug_assertions), feature = "enable-desktop"),
    windows_subsystem = "windows"
)]

fn main() -> std::process::ExitCode {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    if let Err(error) = ren_rs::try_desktop_main() {
        eprintln!("{error}");
        return std::process::ExitCode::FAILURE;
    }
    std::process::ExitCode::SUCCESS
}
