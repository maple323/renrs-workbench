mod utils;

mod backend;
mod crypt;
mod steamworks;

// Android 日志
#[cfg(target_os = "android")]
fn init_logging() {
    android_logger::init_once(
        android_logger::Config::default()
            .with_max_level(log::LevelFilter::Info)
            .with_tag("[RenRs]"),
    );
}
// 非 Android 日志
#[cfg(not(target_os = "android"))]
fn init_logging() {
    // A host embedding the library may have already installed its own logger.
    let _ = simple_logger::SimpleLogger::new()
        .with_level(log::LevelFilter::Info)
        .init();
}

// Keep the existing mobile and library entry point; the CLI also needs an exit status.
pub fn desktop_main() {
    if let Err(error) = try_desktop_main() {
        log::error!("{error}");
    }
}

pub fn try_desktop_main() -> Result<(), Box<dyn std::error::Error>> {
    init_logging();
    utils::path::set_config_local_dir()?;
    backend::my_window::run()?;
    Ok(())
}
#[cfg(any(target_os = "android", target_os = "ios"))]
fn stop_unwind<F: FnOnce() -> T, T>(f: F) -> T {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)) {
        Ok(t) => t,
        Err(e) => {
            let msg = if let Some(s) = e.downcast_ref::<&str>() {
                s.to_string()
            } else if let Some(s) = e.downcast_ref::<String>() {
                s.clone()
            } else {
                "non-string panic payload".to_string()
            };
            log::error!(
                "Lifecycle run unwind out of `rust` is failed err: \"{}\"",
                msg
            );
            std::process::abort();
        }
    }
}
#[cfg(any(target_os = "android", target_os = "ios"))]
fn _start_app() {
    stop_unwind(|| desktop_main());
}
// 移动端 入口
#[unsafe(no_mangle)]
#[inline(never)]
#[cfg(any(target_os = "android", target_os = "ios"))]
pub extern "C" fn start_app() {
    #[cfg(target_os = "android")]
    {
        tao::android_binding!(com_xphost, renrs, Rust, wry::android_setup, _start_app);
        wry::android_binding!(com_xphost, renrs);
    }

    #[cfg(target_os = "ios")]
    _start_app()
}
