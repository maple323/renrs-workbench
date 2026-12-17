const WINDOW_ICON: &[u8] = include_bytes!("../../app-icon.png");
const FEATURED_STORY: &str = include_str!("../../examples/rain-archive.json");
const MAX_STREAM_BYTES: usize = 512;

/// Single set of public files for HTTP and the native WebView custom protocol.
/// Nothing on disk is resolved from the URL, including the featured story.
fn asset(path: &str) -> (u16, &'static str, &'static [u8]) {
    match path {
        "/" => (
            200,
            "text/html; charset=utf-8",
            include_bytes!("../frontend/index.html"),
        ),
        "/icon.png" => (200, "image/png", WINDOW_ICON),
        "/index.css" => (
            200,
            "text/css; charset=utf-8",
            include_bytes!("../frontend/index.css"),
        ),
        "/index.js" => (
            200,
            "text/javascript; charset=utf-8",
            include_bytes!("../frontend/index.js"),
        ),
        "/featured-story.json" => (200, "application/json", FEATURED_STORY.as_bytes()),
        _ => (
            404,
            "text/html; charset=utf-8",
            include_bytes!("../frontend/404.html"),
        ),
    }
}

mod package;

#[cfg(all(feature = "enable-desktop", feature = "enable-webbrowser"))]
compile_error!(
    "Choose one window feature. For browser mode use --no-default-features --features enable-webbrowser."
);

#[cfg(all(not(feature = "enable-desktop"), not(feature = "enable-webbrowser")))]
compile_error!("Enable one window feature: enable-desktop or enable-webbrowser.");

#[cfg(all(
    any(
        all(feature = "enable-desktop", not(feature = "enable-webbrowser")),
        all(feature = "enable-webbrowser", not(feature = "enable-desktop"))
    ),
    any(
        not(any(
            target_os = "windows",
            target_os = "macos",
            all(target_os = "linux", target_arch = "x86_64"),
            all(target_os = "linux", target_arch = "aarch64"),
            target_os = "android",
            target_os = "ios"
        )),
        all(
            any(
                target_os = "windows",
                target_os = "macos",
                all(target_os = "linux", target_arch = "x86_64"),
                all(target_os = "linux", target_arch = "aarch64")
            ),
            feature = "enable-webbrowser"
        )
    )
))]
#[path = "webbrowser.rs"]
pub mod my_window;

#[cfg(all(
    any(
        all(feature = "enable-desktop", not(feature = "enable-webbrowser")),
        all(feature = "enable-webbrowser", not(feature = "enable-desktop"))
    ),
    any(
        any(target_os = "android", target_os = "ios"),
        all(
            any(
                target_os = "windows",
                target_os = "macos",
                all(target_os = "linux", target_arch = "x86_64"),
                all(target_os = "linux", target_arch = "aarch64")
            ),
            feature = "enable-desktop"
        )
    )
))]
#[path = "desktop.rs"]
pub mod my_window;
