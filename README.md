# Ren’Rs 工作台

**[▶ 在线试玩《雨声档案馆》](https://maple323.github.io/renrs-workbench/)** · [离线下载](https://github.com/maple323/renrs-workbench/releases)

用一个 JSON 文件写分支故事，在本机试玩、回退、续读，再导出原稿继续改。工作台收录《雨声档案馆》和《灯塔来信》，完整版也能检查已有的 Ren’Rs `.rrs` 游戏包。

[写第一篇故事](docs/STORY_FORMAT.md) · [《雨声档案馆》剧本](examples/rain-archive.json) · [运行与打包](CROSS_PLATFORM.md)

![Ren’Rs 工作台首页：雨声档案馆试玩入口与灯塔来信封面](docs/workbench.png)

## 先读一篇，无需编译

1. 从[发布页](https://github.com/maple323/renrs-workbench/releases)下载 **renrs-rain-archive.html**，双击打开。不需要安装或联网。
2. 点 **开始《雨声档案馆》**。距离开播还有十分钟，一名女孩却说你选的暴雨录音是她外婆用锅炒的。你会播什么？读完再看[分支图（含三个结局的剧透）](docs/RAIN_ARCHIVE_MAP.md)。
3. 想修改剧本？打开故事后点 **导出当前剧本**；导出的 JSON 只包含原稿，不包含你的阅读进度。编辑后用 **选择 JSON 剧本** 重新打开。ZIP 版另附剧本与分支图。

想写自己的故事？点 **下载示例剧本**，用文本编辑器打开 `lighthouse.json`，改一句台词、保存，再选一次文件。[剧本格式说明](docs/STORY_FORMAT.md)里有一个可以直接复制的两页故事。

浏览器在本机读取 JSON，不上传稿件。阅读进度保存到当前浏览器或 WebView，不跨设备同步。直接打开 HTML 时，本地存储取决于浏览器设置；需要稳定的访问地址或检查游戏包时，建议启动下面的 Rust 服务。

## 启动完整工作台

安装 Git、Rust 稳定版和本机编译工具后，在终端执行：

```sh
git clone https://github.com/maple323/renrs-workbench.git
cd renrs-workbench
cargo run --locked --no-default-features --features enable-webbrowser
```

首次构建需要下载依赖。浏览器会打开 [本机工作台](http://127.0.0.1:8899/)。结束时在终端按 `Ctrl+C`。如果已解压源码，直接在仓库根目录运行最后一条命令即可。

| 文件 | 如何打开 | 能做什么 |
| --- | --- | --- |
| `.json` 剧本 | 选择本地文件 | 预览纯文本故事、检查选项跳转、回退和续读 |
| `.rrs` 游戏包 | 放到[游戏包目录](CROSS_PLATFORM.md#rrs)，输入文件名 | 检查兼容的游戏包并报告资源数，不播放包内剧情 |

工作台不包含 Ren’Rs 编译器、Lua 运行时或可视化编辑器。直接把 `.json` 改名为 `.rrs` 不会生成游戏包。

## 开发与验证

默认的 `cargo run --locked` 会在支持的桌面环境启动独立 WebView 窗口。两种 Rust 模式共用[同一份界面](src/frontend/)，修改后请重新编译。

- [平台依赖、本地测试和移动端打包](CROSS_PLATFORM.md)
- [自动检查](.github/workflows/check.yml) · [手动打包](.github/workflows/build.yml)
- 生成离线包：`python3 scripts/package_offline.py dist/offline`
- 检查自定义剧本：`node scripts/check-story.cjs examples/rain-archive.json`。会标出起点走不到的页面，以及进入后无法走到任何结局的页面。

## 来源与许可

本仓库基于 [Xphost-Tutorial/Test-iOS](https://github.com/Xphost-Tutorial/Test-iOS) 的 Ren’Rs 项目。感谢原框架开发者鲛糖拿铁（xphost008）和小万泥（Firedragon0659）。本分支聚焦本地阅读、剧本导入和游戏包检查。

代码采用 [Apache License 2.0](LICENSE)。第三方依赖另有各自的许可，见[依赖说明](LIBS_LICENSE.md)。
