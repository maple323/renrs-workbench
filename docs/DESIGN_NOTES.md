# 工作台设计取舍

目标是让读者双击就能读，让写作者拿到可修改的原始剧本，同时让旧 `.rrs` 检查保持独立。无需为三件事分别维护三套阅读器。

- **阅读版：** 单 HTML 内嵌样式、阅读器和剧本，不访问网络。ZIP 用白名单打包同一份 HTML、原稿、分支图、指南和许可证。
- **写作版：** JSON 是唯一剧本源。校验后才切换阅读内容；导出原稿只写剧本字节，不带个人进度。
- **检查工具：** Rust 仍负责本机 `.rrs` 检查，网页不执行包内 Lua；没有服务的离线页面不显示无效的检查表单。
- **图检查：** 断链直接报错；起点达不到的页面、可进入但走不到结局的回路单独报告，不禁止作者有意安排可退出的循环。

## 同类工具对照

| 项目 | 值得借鉴的点 | 取舍 |
| --- | --- | --- |
| [Twine](https://twinery.org/reference/en/publishing/publishing.html) | 发布后仍能带走可编辑内容 | 导出原始 JSON；不导入或运行外部 HTML |
| [Inky](https://github.com/inkle/inky/blob/master/app/export-for-web-template/main.js) | 保存、加载、重开是独立操作 | 保留重开与自动续读；本版不新增多档存档 |
| [Bitsy](https://make.bitsy.org/docs/tools/game/save/index.html) | 单文件可玩，数据可另存 | 独立实现自包含 HTML 与单独的 JSON |
| [Ren’Py Web](https://www.renpy.org/doc/html/web.html) | 区分运行环境与分发内容 | 文件白名单；不移植 WebAssembly 运行时 |
| [ChoiceScript](https://www.choiceofgames.com/2016/12/how-to-write-intentional-choices/) | 用故事线索让选择有理由 | 原创招式与文案；对新作完整走图，而非抽样 |
| [Yarn Spinner](https://docs.yarnspinner.dev/components/variable-storage) | 运行数据、存储机制分开 | 原稿不混入阅读进度；存储不可用也能阅读 |
| [Monogatari](https://monogatari.io/v2/components/dialog-log) | 阅读轨迹和存档用途不同 | 本版保留当前路径的逐页回退，不加第二套回顾界面 |
| [Dialogic](https://docs.dialogic.pro/jump-event.html) | 跳转目标必须明确，回跳合法 | 用线性图遍历辅助发现不可达页面和无出口回路 |
| [Narrat](https://docs.narrat.dev/features/game-settings.html#default-settings) | 阅读偏好应该跨故事 | 验证浏览器放大和小屏换行；不引入另一套全局设置 |
| [QuestJS](https://github.com/ThePix/QuestJS/wiki/Walk-throughs) | 回放玩家操作，而不仅是检查链接 | 解压实际发布包，在浏览器按选项走到结局并检查页面 |

仅借鉴已公开的交互和打包思路，本工作台未捆绑上述引擎、代码、故事或素材。项目原始来源与许可见 [README](../README.md#来源与许可)。

## 性能与边界

对照提交 `91f1ce2`，同机交替测试 31 批。约 0.98 MB、1,000 页的内存文件，包含 UTF-8 解码、JSON 解析、校验和书签计算；不含磁盘、文件选择器和渲染。

| 测量项 | 原版中位数 | 新版中位数 |
| --- | ---: | ---: |
| Node 文件导入 | 6.99 ms | 4.21 ms |
| Chromium 文件导入 | 20.58 ms | 10.24 ms |
| Node 正常 100 步续读校验 | 0.01065 ms | 0.01113 ms |
| Linux 本机服务启动到端口就绪（另一次，9 次暖启动） | 3.25 ms | 2.09 ms |

没有达到整项 100 倍。异常超长存档会在解析前拒绝，不把异常分支的加速算成正常体验。离线版不依赖文件服务器，但移动 HTML、切换浏览器或清除数据后，续读不保证保留。

复测 Node：`git show 91f1ce2:src/frontend/index.js > /tmp/renrs-baseline.cjs && node tests/reader-bench.cjs /tmp/renrs-baseline.cjs`。
