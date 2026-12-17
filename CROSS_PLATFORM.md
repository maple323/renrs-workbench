# 运行、验证与打包

[返回工作台](README.md) · [剧本格式](docs/STORY_FORMAT.md)

## 选一种启动方式

| 使用场景 | 入口 | 依赖 |
| --- | --- | --- |
| 只读短篇或修改 JSON 剧本 | 用桌面浏览器打开 `src/frontend/index.html` | 保留同目录的 CSS 和 JavaScript；不能检查游戏包 |
| 在本机浏览器中使用全部功能 | `cargo run --locked --no-default-features --features enable-webbrowser` | Rust 稳定版、本机编译工具、浏览器 |
| 在独立窗口中开发 | `cargo run --locked` | Rust 稳定版、本机编译工具、系统 WebView 和图形环境 |

**浏览器模式。** Rust 程序在 `127.0.0.1:8899` 监听，用 HTTP 提供界面和游戏包检查。它不会生成静态网站。设置环境变量 `RENRS_NO_OPEN=1` 可以关闭自动打开浏览器的行为。浏览器没有弹出时，手动打开 <http://127.0.0.1:8899/>。若端口被占用，先确认已有的程序；关闭浏览器标签页不会停止它，在启动服务的终端按 `Ctrl+C`。

**独立窗口。** 默认 feature 是 `enable-desktop`。窗口由 Tao 管理，Wry 加载内置资源，前端通过 [IPC 桥](src/utils/ipc.js) 与 Rust 通信。Windows 需要 MSVC 构建工具、Windows SDK 和 WebView2 运行时；macOS 使用 Xcode 工具链和系统 WebKit；Linux 桌面需要 GTK 3、WebKitGTK 4.1 的开发库和 `pkg-config`。在桌面环境切换到浏览器模式时要加 `--no-default-features`，两个 feature 不能同时启用。

两种模式使用同一个可执行文件名 `ren-rs-desktop`（Windows 下有 `.exe` 后缀），构建产物默认位于 `target/debug` 或 `target/release`。切换模式会替换同路径的二进制文件。需要同时保留两份时，为每次构建指定不同的 `--target-dir`。

<a id="rrs"></a>

## 检查 .rrs 游戏包

在电脑上用终端启动工作台时，最简单的办法是把 `main.rrs` 放在启动命令所在的工作目录，在 **检查游戏包** 中填写 `main.rrs` 并点 **检查**。请用普通文件，不用符号链接。文件名不得包含路径、冒号或控制字符，含扩展名在内最多 255 个 UTF-8 字节。单个包上限为 128 MiB。

程序按下表从左到右查找。**先找到的同名文件优先**，只有文件不存在才查下一处。数据目录不存在时可以自行创建。

| 平台 | 优先检查 | 之后检查 |
| --- | --- | --- |
| Windows | `%LOCALAPPDATA%\com.xphost.renrs\files` | 启动时的工作目录 |
| Linux | `$XDG_DATA_HOME/com.xphost.renrs/files`，未设置时为 `~/.local/share/com.xphost.renrs/files` | 启动时的工作目录 |
| macOS | `~/Library/Application Support/com.xphost.renrs/files` | 应用的 `Contents/Resources`，然后是工作目录 |
| Android | 应用私有的 `getFilesDir()` | APK 的 `assets` 根目录 |
| iOS | 应用沙盒下的 `Library/Application Support/com.xphost.renrs/files` | 应用包内可执行文件所在目录，然后是工作目录 |

[查找逻辑](src/utils/path.rs)使用默认应用标识 `com.xphost.renrs`。修改构建标识后应核对路径。Android 和 iOS 的私有目录通常无法像桌面文件夹一样直接浏览。

工作台只检查兼容包的结构并返回文件名和资源数，不计入主清单，也不会执行脚本。**检查通过不代表来源可信或剧情可以运行。** 找不到文件时先排查大小写、同名文件和启动目录；格式不兼容时确认文件来自匹配的编译器。正在检查另一个包时，等它完成后再试。

## 本地验证

下面是 Linux 或 macOS 终端中的基本检查。需要 Rust、Node.js 24 和 Python 3.11 或更新版。先激活一个 Python 虚拟环境，确保 8899 端口空闲，再从仓库根目录运行：

```sh
python3 -m pip install Pillow==13.0.0
node --test tests/*.test.cjs
python3 -m unittest discover -s tests -p 'test_*.py'
cargo test --locked --no-default-features --features enable-webbrowser
cargo build --locked --no-default-features --features enable-webbrowser
python3 tests/browser-smoke.py
```

最后一条命令启动刚编译的调试程序，验证 HTTP 资源、错误响应、事件流和退出流程。如需用真实浏览器验证界面，使用同一个 Python 环境运行：

```sh
python3 -m pip install playwright==1.62.0
python3 -m playwright install --only-shell chromium
python3 tests/browser-smoke.py --ui
```

如果本机已有可用的 Chromium，可以跳过安装浏览器的命令，改设环境变量 `CHROMIUM_PATH` 指向可执行文件。只测试前端源文件时，可运行 `python3 tests/browser-ui.py`，不依赖 Rust 服务。

### 手动验收

1. 走完《灯塔来信》的两条分支，点 **返回首页** 后试一次 **继续阅读**。
2. 导入 [`rain-archive.json`](examples/rain-archive.json)，依次选择开门、查工作簿、写报幕词、播原录音。到达「留白三秒」后，点 **上一页**，改让小满报幕，应到达「阵雨，范围扩大」。试试[第三个结局（含剧透）](docs/RAIN_ARCHIVE_MAP.md)。
3. 刷新后重选同一份文件，确认能从原处续读。将副本里某个选项的目标改成不存在的页面，确认提示错误且正在读的故事仍然可用。
4. 如果有兼容的 `.rrs`，先检查它，再输入不存在的文件名。第二次应报告失败，而非沿用上一次的结果。

## 移动端和发布

[手动构建工作流](.github/workflows/build.yml)列出目标架构、工具版本和打包步骤。产物需按平台与架构分别验证；CI 生成工件不代表已经过真机测试、签名、公证或商店审核。

- **Android**：工程位于 [`gen/android`](gen/android/)，需要 JDK 17、Android SDK、NDK、对应的 Rust target 和 `cargo-mobile2`。在构建前把需要内置的包放入 `gen/android/app/src/main/assets/`。本地调试可从仓库根目录运行 `cargo android run`。未签名 APK 需要自行签名后才能安装，发布密钥不能提交到 Git。
- **iOS**：需在 macOS 上准备 Xcode、XcodeGen、`cargo-mobile2` 和对应的 Rust target。将内置包放入 `gen/apple/assets/` 后，在 `gen/apple` 中运行 `xcodegen generate`，再回到根目录运行 `cargo apple run`。生成配置见 [`project.yml`](gen/apple/project.yml)。未签名 IPA 不能直接安装到普通真机；请按自己的团队配置签名和描述文件。
