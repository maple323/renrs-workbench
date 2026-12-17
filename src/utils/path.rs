#[cfg(not(target_os = "android"))]
use crate::utils::constant::PACKAGE_IDENTIFIER;

use std::{path::PathBuf, sync::OnceLock};

pub(crate) const MAX_NAME_BYTES: usize = 255;
const MAX_PACKAGE_BYTES: u64 = 128 * 1024 * 1024;

fn check_size(length: u64) -> std::io::Result<usize> {
    if length > MAX_PACKAGE_BYTES {
        return Err(std::io::ErrorKind::FileTooLarge.into());
    }
    Ok(length as usize)
}

fn read_package(path: PathBuf) -> std::io::Result<Vec<u8>> {
    use std::io::{ErrorKind, Read};
    if !path.symlink_metadata()?.is_file() {
        return Err(ErrorKind::InvalidInput.into());
    }
    let mut file = std::fs::File::open(path)?;
    let size = check_size(file.metadata()?.len())?;
    let mut bytes = Vec::new();
    bytes
        .try_reserve_exact(size)
        .map_err(|_| ErrorKind::OutOfMemory)?;
    bytes.resize(size, 0);
    file.read_exact(&mut bytes)?;
    if file.read(&mut [0])? != 0 {
        return Err(ErrorKind::InvalidData.into());
    }
    Ok(bytes)
}

pub static CONFIG_LOCAL_DIR: OnceLock<PathBuf> = OnceLock::new();

#[cfg(target_os = "android")]
mod android_path {
    use jni::objects::{JObject, JString};
    use std::ffi::{CString, c_char, c_int, c_void};
    use std::{path::PathBuf, ptr::NonNull};
    type AndroidResult<T> = Result<T, Box<dyn std::error::Error>>;
    fn with_env<T>(f: impl FnOnce(&mut jni::JNIEnv) -> AndroidResult<T>) -> AndroidResult<T> {
        let ctx = ndk_context::android_context();
        let vm = unsafe { jni::JavaVM::from_raw(ctx.vm().cast()) }
            .map_err(|e| format!("Lifecycle run android env vm from raw is failed! {e}"))?;
        if let Ok(mut env) = vm.get_env() {
            return f(&mut env);
        }
        let mut env = vm
            .attach_current_thread()
            .map_err(|e| format!("Lifecycle run android env attach thread is failed! {e}"))?;
        f(&mut env)
    }
    fn context() -> Result<JObject<'static>, String> {
        let ptr = ndk_context::android_context().context();
        if ptr.is_null() {
            return Err("Lifecycle run android context is not initialized! ".into());
        }
        Ok(unsafe { JObject::from_raw(ptr.cast()) })
    }
    pub fn files_dir() -> AndroidResult<PathBuf> {
        let ctx = context()?;
        with_env(|env| {
            let file = env
                .call_method(&ctx, "getFilesDir", "()Ljava/io/File;", &[])
                .map_err(|e| format!("Lifecycle run android get files dir is failed! {e}"))?
                .l()
                .map_err(|e| format!("Lifecycle run android get files dir cast is failed! {e}"))?;
            let jstr = env
                .call_method(&file, "getAbsolutePath", "()Ljava/lang/String;", &[])
                .map_err(|e| format!("Lifecycle run android get absolute path is failed! {e}"))?
                .l()
                .map_err(|e| {
                    format!("Lifecycle run android get absolute path cast is failed! {e}")
                })?;
            let jstr: JString = jstr.into();
            let path: String = env
                .get_string(&jstr)
                .map_err(|e| format!("Lifecycle run android file path get string is failed! {e}"))?
                .into();
            Ok(PathBuf::from(path))
        })
    }
    #[link(name = "android")]
    unsafe extern "C" {
        fn AAssetManager_fromJava(
            env: *mut jni::sys::JNIEnv,
            asset_manager: jni::sys::jobject,
        ) -> *mut c_void;
        fn AAssetManager_open(
            mgr: *mut c_void,
            filename: *const c_char,
            mode: c_int,
        ) -> *mut c_void;
        fn AAsset_getLength64(asset: *mut c_void) -> i64;
        fn AAsset_read(asset: *mut c_void, buf: *mut u8, count: usize) -> c_int;
        fn AAsset_close(asset: *mut c_void);
    }
    const AASSET_MODE_STREAMING: c_int = 2;

    struct Asset(NonNull<c_void>);

    impl Drop for Asset {
        fn drop(&mut self) {
            // SAFETY: Asset owns one non-null handle returned by AAssetManager_open.
            unsafe { AAsset_close(self.0.as_ptr()) };
        }
    }

    pub fn load_asset(name: &str) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
        let name_c = CString::new(name).map_err(|_| "Android asset name contains a NUL byte")?;
        let ctx = context()?;
        with_env(|env| {
            let manager = env
                .call_method(
                    &ctx,
                    "getAssets",
                    "()Landroid/content/res/AssetManager;",
                    &[],
                )
                .and_then(|value| value.l())
                .map_err(|err| format!("Android Context.getAssets failed: {err}"))?;
            // Keep the Java object alive for the entire lifetime of the native asset.
            let manager = env.auto_local(manager);
            if manager.is_null() {
                return Err("Android Context.getAssets returned null".into());
            }
            // SAFETY: env and its local AssetManager reference are valid in this closure.
            let native_manager = unsafe { AAssetManager_fromJava(env.get_raw(), manager.as_raw()) };
            if native_manager.is_null() {
                return Err("Android AAssetManager_fromJava returned null".into());
            }
            // SAFETY: native_manager is backed by manager and name_c is NUL-terminated.
            let asset_ptr = unsafe {
                AAssetManager_open(native_manager, name_c.as_ptr(), AASSET_MODE_STREAMING)
            };
            let asset = Asset(
                NonNull::new(asset_ptr)
                    .ok_or_else(|| format!("Android asset not found: {name}"))?,
            );
            // SAFETY: asset owns this handle until the read completes.
            let length = unsafe { AAsset_getLength64(asset.0.as_ptr()) };
            let capacity = super::check_size(u64::try_from(length)?)?;
            let mut data = Vec::new();
            data.try_reserve_exact(capacity)
                .map_err(|err| format!("Cannot allocate Android asset {name}: {err}"))?;
            let mut chunk = vec![0u8; 1 << 20];
            loop {
                // SAFETY: asset is open and chunk has chunk.len() writable bytes.
                let count =
                    unsafe { AAsset_read(asset.0.as_ptr(), chunk.as_mut_ptr(), chunk.len()) };
                match count {
                    count if count < 0 => {
                        return Err(format!("Cannot read Android asset: {name}").into());
                    }
                    0 if data.len() == capacity => return Ok(data),
                    0 => return Err("Incomplete Android asset".into()),
                    count if count as usize > capacity - data.len() => {
                        return Err("Android asset length changed".into());
                    }
                    count => data.extend_from_slice(&chunk[..count as usize]),
                }
            }
        })
    }
}
pub fn set_config_local_dir() -> Result<(), Box<dyn std::error::Error>> {
    if CONFIG_LOCAL_DIR.get().is_some() {
        return Ok(());
    }
    #[cfg(target_os = "ios")]
    CONFIG_LOCAL_DIR
        .set(
            PathBuf::from(std::env::var("HOME")?)
                .join("Library")
                .join("Application Support")
                .join(PACKAGE_IDENTIFIER)
                .join("files"),
        )
        .unwrap();
    #[cfg(target_os = "android")]
    CONFIG_LOCAL_DIR.set(android_path::files_dir()?).unwrap();
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    CONFIG_LOCAL_DIR
        .set(
            dirs::data_local_dir()
                .ok_or("Lifecycle run failed to read local dir in desktop!")?
                .join(PACKAGE_IDENTIFIER)
                .join("files"),
        )
        .unwrap();
    Ok(())
}

pub(crate) fn validate_package_name(name: &str) -> Result<&std::path::Path, &'static str> {
    let path = std::path::Path::new(name);
    let mut parts = path.components();
    match (parts.next(), parts.next()) {
        (Some(std::path::Component::Normal(_)), None)
            if name.len() <= MAX_NAME_BYTES
                && !name.contains([':', '/', '\\'])
                && !name.chars().any(char::is_control)
                && path
                    .extension()
                    .and_then(|ext| ext.to_str())
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("rrs")) =>
        {
            Ok(path)
        }
        _ => Err("Expected a single .rrs filename"),
    }
}

pub fn get_enc_rrs_file(name: &str) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let filename = validate_package_name(name)?;

    // A user-installed package can override the bundled sample for this launch.
    if let Some(dir) = CONFIG_LOCAL_DIR.get() {
        match read_package(dir.join(filename)) {
            Ok(bytes) => return Ok(bytes),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => return Err(err.into()),
        }
    }

    #[cfg(target_os = "android")]
    return android_path::load_asset(name);

    #[cfg(any(target_os = "macos", target_os = "ios"))]
    if let Ok(exe) = std::env::current_exe() {
        let bundled = exe.parent().and_then(|parent| {
            #[cfg(target_os = "macos")]
            {
                parent
                    .parent()
                    .map(|contents| contents.join("Resources").join(filename))
            }
            #[cfg(target_os = "ios")]
            {
                Some(parent.join(filename))
            }
        });
        if let Some(path) = bundled {
            match read_package(path) {
                Ok(bytes) => return Ok(bytes),
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
                Err(err) => return Err(err.into()),
            }
        }
    }

    #[cfg(not(target_os = "android"))]
    Ok(read_package(std::env::current_dir()?.join(filename))?)
}

#[cfg(test)]
mod tests {
    use super::validate_package_name;

    #[test]
    fn package_read_size_is_bounded_before_allocation() {
        assert!(super::check_size(super::MAX_PACKAGE_BYTES).is_ok());
        assert_eq!(
            super::check_size(super::MAX_PACKAGE_BYTES + 1)
                .unwrap_err()
                .kind(),
            std::io::ErrorKind::FileTooLarge
        );
    }

    #[test]
    fn accepts_local_rrs_filenames() {
        for name in ["main.rrs", "作品.RRS", "two words.rrs"] {
            assert!(validate_package_name(name).is_ok(), "{name}");
        }
    }

    #[test]
    fn rejects_non_package_names() {
        assert!(validate_package_name(&format!("{}.rrs", "x".repeat(252))).is_err());
        assert!(validate_package_name(&format!("{}.rrs", "x".repeat(251))).is_ok());
        for name in [
            "",
            "novel.txt",
            "saved/game.rrs",
            "draft\n.rrs",
            "drive:main.rrs",
        ] {
            assert!(validate_package_name(name).is_err(), "{name}");
        }
    }
}
