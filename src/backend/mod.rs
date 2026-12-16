#[allow(unused_imports)]
use crate::utils::constant::*;

const WINDOW_ICON: &[u8] = include_bytes!("../../app-icon.png");
const INDEX_HTML: &str = include_str!("../frontend/index.html");
const INDEX_CSS: &str = include_str!("../frontend/index.css");
const INDEX_JS: &str = include_str!("../frontend/index.js");
const UTIL_JS: &str = include_str!("../frontend/util.js");
const BACKEND_JS: &str = include_str!("../frontend/backend.js");
const HTML_404: &str = include_str!("../frontend/404.html");

static ENC_RRS_HASHMAP: std::sync::OnceLock<std::collections::HashMap<String, Vec<u8>>> =
    std::sync::OnceLock::new();

#[cfg(all(feature = "enable-desktop", feature = "enable-webbrowser"))]
compile_error!(
    "Cannot enable two-show \"enable-desktop\" and \"enable-webbrowser\" features! it's cannot to compiler!!"
);

#[cfg(all(not(feature = "enable-desktop"), not(feature = "enable-webbrowser")))]
compile_error!("Cannot enable non-window features! it's cannot to compiler!!");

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
