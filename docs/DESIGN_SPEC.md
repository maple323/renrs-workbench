# 剧本与舞台

`scenario` 校验 JSON 和可玩图，`stage-ui` 渲染逐句演出，`foley-audio` 合成声场，`exporter` 将离线运行时与一份已校验的剧本整合为 HTML。参考 [ink](https://github.com/inkle/ink) 的叙事数据与运行时分离、[Icemic/moyu](https://github.com/Icemic/moyu) 的舞台层划分；此格式不是 Ink 或 Ren’Rs 原生格式。

## JSON

- 顶层需要 `id`、`title`、`start`、`nodes`、`clues` 和 `endings`。可选 `meta`（`author`、HTTP(S) `source`、`license`、`description`、`clueLabels`）和 `theme`。
- 每个节点有 `id`、`title`、`clock`（24 小时制时分秒）、`stage`（`weather`: clear/drizzle/storm；`lamp`: off/amber/rise/galaxy）、`audio`、`beats`、`choices`。结局节点的 `choices` 必须为空。
- 每条 beat 单独显示一条 `text`，`speaker`、`mood`、`sfx`、`hud`、`artifact` 可用 `null` 表示未设置；证物格式为 `{ "title": "...", "lines": ["..."] }`。证物在同场保持到下一件证物出现。
- `clue` 可在进入节点、看到对应 beat 或选择出口时获得。选择只在本场最后一条 beat 后开放。选项用 `{ "label": "...", "to": "node-id", "requiresClues": ["clue-id"] }`。线索只能在 `clues` 中声明，最多 16 个。
- 导入与导出都执行校验。图遍历检查节点和线索组合，不只是查看连线；最多搜索 25,000 种可达状态。

## 主题与声场

| `theme` | 舞台 | 持续拟音 `audio.beds` | 单次拟音 `beats[].sfx` |
| --- | --- | --- | --- |
| `ink-bamboo` | 竹霭、宣纸口供、案卷状态 | `bamboo_wind`、`bamboo_room` | `wood_clapper`、`paper_flip` |
| `lantern-pulse` | 窄缝灯光、心跳示波器 | `lantern_hum`、`heartbeat_low` / `mid` / `frantic` | `floor_creak` |
| `coldwar-dossier` | 百叶窗、档案夹、电报状态 | `room_hum` | `teletype_click`、`paper_flip` |

声音由用户主动开启。心跳的进度与音频时钟同步；静音时用视觉时钟提示剧情节奏。只允许同一场景启用一条心跳底轨。没有指定主题的旧剧本仍能使用原拟音与磁带 HUD；原《雨声档案馆》作为兼容性测试夹具保留，不载入内置目录。

离线包内置 JS、CSS 和唯一选中剧本；默认禁止网络请求。导入不将剧本写回网页或服务端。注意，JSON 不会执行代码，也不支持外部音频或远端主题。
