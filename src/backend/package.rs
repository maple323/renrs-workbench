//! Shared, stateless .rrs inspection for HTTP and WebView. Only metadata is
//! returned to the renderer. Never retain the decrypted package after a check.
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, Ordering};

pub(super) type Reply = (u16, Value);

pub(super) fn invalid_name() -> Reply {
    (
        400,
        json!({"error": "请输入单个 .rrs 文件名，不含目录，UTF-8 编码不超过 255 字节。"}),
    )
}

pub(super) fn unavailable() -> Reply {
    (500, json!({"error": "检查服务暂不可用，请重试。"}))
}

// Bound memory across requests. Acquire before dispatching the blocking work,
// not after it is queued. Dropping a failed/cancelled job releases its slot.
static BUSY: AtomicBool = AtomicBool::new(false);

pub(super) struct Inspection(String);

impl Drop for Inspection {
    fn drop(&mut self) {
        BUSY.store(false, Ordering::Release);
    }
}

impl Inspection {
    pub(super) fn begin(name: String) -> Result<Self, Reply> {
        crate::utils::path::validate_package_name(&name).map_err(|_| invalid_name())?;
        if BUSY.swap(true, Ordering::Acquire) {
            return Err((409, json!({"error": "正在检查另一个游戏包，请稍后重试。"})));
        }
        Ok(Self(name))
    }

    pub(super) fn run(self) -> Reply {
        self.inspect_with(crate::utils::path::get_enc_rrs_file)
    }

    fn inspect_with(
        self,
        read: impl FnOnce(&str) -> Result<Vec<u8>, Box<dyn std::error::Error>>,
    ) -> Reply {
        let bytes = match read(&self.0) {
            Ok(bytes) => bytes,
            Err(err) => {
                let message = match err
                    .downcast_ref::<std::io::Error>()
                    .map(std::io::Error::kind)
                {
                    Some(std::io::ErrorKind::FileTooLarge) => "游戏包超过 128 MiB 检查上限。",
                    _ => "找不到或无法读取游戏包，请检查文件名和存放目录。",
                };
                return (400, json!({"error": message}));
            }
        };
        let Ok(key) = crate::crypt::decrypt_aes_key(crate::utils::constant::AES_KEY) else {
            return unavailable();
        };
        match crate::crypt::inspect_entries(&key, bytes) {
            Ok(count) => (
                200,
                json!({"name": self.0, "format": "legacy-rrs", "entryCount": count}),
            ),
            Err(_) => (
                400,
                json!({"error": "游戏包损坏或格式不兼容，请使用匹配的 Ren’Rs 编译器生成的 .rrs 文件。"}),
            ),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_check_reads_the_requested_file_and_returns_only_metadata() {
        assert!(Inspection::begin("wrong.txt".into()).is_err());
        let first = Inspection::begin("龙.rrs".into()).unwrap();
        assert_eq!(Inspection::begin("later.rrs".into()).err().unwrap().0, 409);
        let key = crate::crypt::decrypt_aes_key(crate::utils::constant::AES_KEY).unwrap();
        let result = first.inspect_with(|name| {
            assert_eq!(name, "龙.rrs");
            Ok(crate::crypt::tests::example(&key, &[("cover.png", b"abc")]))
        });
        assert_eq!(
            result,
            (
                200,
                json!({"name":"龙.rrs","format":"legacy-rrs","entryCount":1})
            )
        );
        let result = Inspection::begin("missing.rrs".into())
            .unwrap()
            .inspect_with(|name| {
                assert_eq!(name, "missing.rrs");
                Err("file cannot be read".into())
            });
        assert_eq!(result.0, 400);
        assert!(result.1["error"].is_string());
        assert_eq!(
            Inspection::begin("empty.rrs".into())
                .unwrap()
                .inspect_with(|_| Ok(Vec::new()))
                .0,
            400
        );
        let current = Inspection::begin("龙.rrs".into())
            .unwrap()
            .inspect_with(|_| Ok(crate::crypt::tests::example(&key, &[])));
        assert_eq!(
            current,
            (
                200,
                json!({"name":"龙.rrs","format":"legacy-rrs","entryCount":0})
            )
        );
        drop(Inspection::begin("cancelled.rrs".into()).unwrap());
        assert!(Inspection::begin("next.rrs".into()).is_ok());
    }
}
