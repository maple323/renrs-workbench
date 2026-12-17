# Ren’Rs Workbench

Web 优先的声明式视觉小说工作台与多主题运行时。用 JSON 描述对白、线索、分支和结局，不必为每部作品重写舞台。

[打开工作台](https://maple323.github.io/renrs-workbench/)

- **剧本**：逐句演出，支持证物、声音提示和线索条件。本地导入，不上传文件。
- **舞台**：Canvas 氛围、主题色和 HUD；WebAudio 实时合成拟音，无需音频素材。
- **校验**：检查断链、孤立节点、死循环，以及因缺少线索而无法抵达的结局。
- **导出**：将指定剧本和运行时打包成一个 HTML 文件，断网双击即可运行。

## 快速启动

需要 Node.js 24。

```sh
npm ci
npm run dev
```

## 创作与导出

1. 复制 [最小剧本](examples/minimal/story.json)，设定 `theme`、`start` 和 `endings`。
2. 在 `nodes` 中写逐句 `beats` 与出口 `choices`。用 `clue` 授予线索，`requiresClues` 控制选项。
3. 在工作台顶部选择「导入 JSON」试玩，或在本地校验并导出：

```sh
npm run validate -- examples/minimal/story.json
npm run build:runtime
npm run export:html -- examples/minimal/story.json dist/my-story.html
```

也可用内置剧本 ID 代替文件路径；第三方剧本的许可证可用 `--license LICENSE.txt` 写入离线文件。字段和音效清单见 [设计说明](docs/DESIGN_SPEC.md)。

## 开发验证

`npm run build` 校验三个样本并构建网页和离线文件。使用 `npm test` 跑核心测试，安装 Chromium 后运行 `npm run test:e2e`。工作台由 GitHub Pages 从 `main` 发布。

## 内置试玩样本

| 样本 | 演示能力 | 原作 |
| --- | --- | --- |
| [竹林中](https://maple323.github.io/renrs-workbench/?story=in-a-grove) | 多视角证词、证物与线索对照 | 芥川龙之介 · Public Domain |
| [泄密的心](https://maple323.github.io/renrs-workbench/?story=tell-tale-heart) | 程序化心跳与实时示波器 | 埃德加·爱伦·坡 · Public Domain |
| [截获](https://maple323.github.io/renrs-workbench/?story=the-intercept) | 证据与审讯策略驱动分支 | [inkle Ltd. · MIT](stories/the-intercept/LICENSE.txt) |

工作台沿用 [Apache-2.0](LICENSE)，源自 [Xphost-Tutorial/Test-iOS](https://github.com/Xphost-Tutorial/Test-iOS)。各样本的原作和改编说明见 `stories/`。
