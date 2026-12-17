# 《雨声档案馆》分支图（含剧透）

> 想先自己查出那场雨的来历？在工作台选择 [rain-archive.json](../examples/rain-archive.json)，读完再往下看。

每个方框是一页，箭头是读者的选择。圆角节点是三个结局。在结局页点 **上一页** 可以改选，不必从头读。

```mermaid
flowchart TD
    studio["晴，降水量零"]
    tape["第十九秒"]
    pan["半碗绿豆"]
    whisper["耳朵里的银幕"]
    logbook["临时救场，饭票三张"]
    crew["最小的拟音师"]
    umbrella["伞落下的时候"]
    credits["铅笔写的第三行"]
    rehearsal["无声排练"]
    early["还早呢"]
    silence(["留白三秒"])
    thunder(["迟到九年的雷"])
    city(["阵雨，范围扩大"])

    studio -->|重听| tape
    studio -->|开门| pan
    tape -->|听右声道| whisper
    tape -->|看锅| pan
    pan -->|翻账| logbook
    pan -->|请外婆| crew
    whisper -->|查记录| logbook
    whisper -->|问女孩| crew
    logbook -->|拿饭票找人| crew
    logbook -->|写报幕词| credits
    crew -->|问当年| umbrella
    crew -->|改标题| credits
    umbrella -->|保留安静| credits
    umbrella -->|试演| rehearsal
    umbrella -->|让小满主持| city
    credits -->|播原声| silence
    credits -->|架话筒| rehearsal
    credits -->|让小满报幕| city
    rehearsal -->|撑伞| early
    rehearsal -->|扔伞| thunder
    early -->|等伞落地| thunder
    early -->|改说故事| city
```

**写作练习：** 找到 `rehearsal`。走过 `umbrella` 或 `whisper` 的读者已经知道什么时候该打雷；直接来排练的读者即使选早了，也能从 `early` 得到提示，再做一次决定。这里用页面之间的连接安排线索，不需要变量或脚本。

[查看剧本格式](STORY_FORMAT.md) · [返回工作台说明](../README.md)
