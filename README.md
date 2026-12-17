# 雨声档案馆

[打开在线试玩（主分支）](https://maple323.github.io/renrs-workbench/) · [离线 HTML（GitHub Actions）](https://github.com/maple323/renrs-workbench/actions/workflows/verify.yml)

**ARC-2017-0723-B · 19:50，距开播十分钟。** 气象局说，那天白杨里一滴雨都没下。玻璃门外，一个女孩却大喊：「把！带！子！关！了！别播！那场雨是我外婆拿锅炒的！」

网页免安装，无需账号。剧场版逐句推进；读到一幕的最后一句才出现选择。建议戴耳机；也可以静音游玩，静音不会锁住任何路线。当前官网随默认分支发布；未合并的改版请下载对应验证运行里的 `rain-archive-v2-offline`，解压，双击其中的 HTML。断网也能玩，不需启动服务器。

## 本地启动

Node.js 24 + npm：

```sh
npm ci
npm run dev
```

打开终端显示的本地地址（默认 `http://localhost:5173`）。选择开启声音或静音进入。

```sh
npm run validate  # 校验实际剧本，包括线索与结局的可达性
npm test         # 核心测试
npm run build    # Web 构建与单文件导出
npx playwright install chromium
npm run test:e2e # 已构建 Web 与断网 HTML 的浏览器验收
npm run preview # 本地预览生产构建
```

Web 产物在 `dist/web/`；离线单文件在 `dist/offline/rain-archive-v2.html`。已构建 Web 后可单独执行 `npm run export:html`。

| 位置 | 职责 |
| --- | --- |
| `packages/scenario` | Zod 声明式剧本、图和线索状态校验、CLI |
| `packages/foley-audio` | WebAudio 声床、定稿演出拟音及双声道监听 |
| `packages/stage-ui` | React 舞台、Canvas 雨窗、调音台、纸面档案 |
| `packages/exporter` | 从同一 Web 构建生成自包含 HTML |
| `stories/rain-archive-v2/story.json` | 15 个剧情节点、60 条演出、4 个结局 |

[设计规范与分层](./docs/DESIGN_SPEC.md) · [许可](./LICENSE)

工程历史来自 [Xphost-Tutorial/Test-iOS](https://github.com/Xphost-Tutorial/Test-iOS)，感谢鲛糖拿铁（xphost008）和小万泥（Firedragon0659）。本版不再运行原工作台或移动端引擎。
