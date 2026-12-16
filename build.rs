#[cfg(target_os = "windows")]
extern crate winres;
fn main() {
    println!("cargo:rerun-if-changed=icon.ico");
    let target = std::env::var("TARGET").unwrap_or_default();
    if target.contains("windows") {
        #[cfg(target_os = "windows")]
        {
            let mut res = winres::WindowsResource::new();
            if std::path::Path::new("icon.ico").is_file() {
                res.set_icon("icon.ico");
            }
            res.compile().unwrap();
        }
    }
}
