# 语域巡检 · register-patrol

把一段对话里「不像人说的话」按规则挑出来，每条给「为什么算」和「怎么改」，最后**只建议改一处**。

不是改写工具。它不改你的文本，只告诉你哪一句值得动，以及为什么。

## 快速开始（不需要装任何东西）

```bash
git clone <repo> && cd dsh-register-patrol
mkdir -p ~/.dsh/register-patrol/inbox
cp 你的导出.txt ~/.dsh/register-patrol/inbox/
node bin/patrol.js                 # 扫工作区，出报告
node bin/patrol.js --html 报告.html  # 顺手出一个能点的面板
```

只要 Node 18+。零依赖、零网络、零 token。

## 装成 DSH 插件

```bash
dsh plugin --profile web add <repo-url 或本地路径>
```

包里带 `cordis.patch.yml`（`dsh.bundle.patch`），装完会插入 `register-patrol` 这一行，注册三个工具：
`register_patrol` / `register_patrol_rules` / `register_patrol_panel`。

> **验证到什么程度**：77 条测试、命令行、面板、规则增删改停、否决库闭环都在本机跑过；
> 插件这条路在 **DSH 0.2.2-rc.3** 上装过、跑过（见下一节）。
> 还没验的：重启后是否仍加载、模型精判（默认关）。

### 装的时候踩到的：新旧 `defineTool` 不兼容

这个包最早按旧版工具 API 写的（`render` 平铺在工具定义上、`parameters` 直接给原始 JSON Schema）。
现在的 `@deepseek-ai/dsh-tools` 要求 `parameters` 是属性表、渲染函数挂在 `output: { schema, render }` 里，
照旧写法装进去会在激活时抛 `TypeError: Cannot read properties of undefined (reading 'render')`。

`src/adapt.js` 就是为这一步存在的：它在 DSH 入口把旧写法换算成新形状，`tool.js` 和命令行一行没动。
所以：**命令行永远零依赖可跑；插件形态依赖宿主版本。** 换成别的 DSH 版本出问题时，先看 `src/adapt.js` 这一层。

## 为什么要有它

调人格卡最难受的不是「写不出好句子」，是**改了不知道有没有用**。

- 一次改三处，效果变好了，你也不知道是哪一处的功劳；
- 只改一处，但只读一遍——那点差别可能只是温度 0.85 抖出来的；
- 三个月改下来，规范堆成一座山，没人知道哪条还在起作用。

所以这里的三条硬规矩：

1. **只报具体到句子的**。不报「有点 AI 味」，报「第 12 行这一句，她在解释自己的感受」。
2. **一次只改一处**。报告最后一行永远是「今天改这一处」。
3. **改完要复测**。同一配置连跑三遍，差异稳定才算改对了。

## 工作区：谁会用它，他们的话从哪来

这是最容易被忽略的一格：**工具不能假设你有一份现成的导出**。

所以「工作区」不是某个产品，是**一个目录 + 一种格式**：

```
$DSH_HOME/register-patrol/inbox/        # 默认，可用 config.workspace 改
├── 昨天.txt     一行一条她说过的话（行首 `她：` 会被去掉）
└── export.jsonl {"role":"assistant","text":"..."}，每行一条；只取 assistant
```

- 省略 `source` ＝ 扫工作区。这是**默认动作**：装完插件，把导出丢进目录，调一次就有报告。
- 也可以 `source: "某个文件"`、`source: "某个目录"`，或者直接把一段话贴进来。
- `.txt / .md / .log` 当纯文本；`.jsonl` 当结构化记录。按修改时间从旧到新，最多 200 个文件、4 MB。
- 4 MB 是按 `stat` 预检的：**单个超过 4 MB 的文件整份跳过，不会先读进内存**；预算不够时先保新的，被跳过的会在报告末尾点名。

**为什么不直接连你的聊天软件**：每家导出格式都在变，绑一家就是一笔债，而且绑的那家一定不是所有人用的那家。约定落盘格式，谁来喂都行——SillyTavern 导出、自己手抄、脚本定时落盘，进这个目录就是同一件事。

有导出的人只是多一步；没有的人，把别处导出的文本扔进去，能力完全一样。

## 默认的六类

| id | 类 | 长什么样 |
|---|---|---|
| `dashboard` | 复述结论 | 「我心里空着一块」——状态被说成了形状或刻度 |
| `explain` | 解释自己 | 「我没生气，就是有点累」——感受后面追一句原因 |
| `broadcast` | 接话播报 | 「这话我接住了」——先评价对方这句话 |
| `parallel` | 排比对称 | 「不想闹，不想争，也不想再要什么」 |
| `action` | 动作过载 | 「（把书放下）（走过去）（靠着你）」 |
| `aphorism` | 金句收尾 | 「原来活着不止一条路」——最后一句升华 |

单个括号的**场景描写**不算过载（「（声音从浴室里飘过来）累呀」是好的），只有连着两个以上才算。

## 用自己的规则

内置六类只是出厂设置。每条都能改、能停用，也能加新的：

```
register_patrol_rules { action: "list" }
register_patrol_rules { action: "add", rule: {
  id: "because-chain",
  label: "因果连词",
  why: "一句里两个因为，像在写说明文",
  fix: "删掉前一个因为。",
  matchers: [{ kind: "regex", pattern: "因为.*因为" }]
}}
register_patrol_rules { action: "disable", id: "aphorism" }
register_patrol_rules { action: "reset",   id: "aphorism" }
```

两条设计上的取舍：

- **内置规则能停用、不能删除**。删掉之后一升级又回来，你会以为自己的裁决没生效。
- **`why` 和 `fix` 是必填**。只剩一个正则的规则，报告会退化成「第 3 行命中」，人看了也没法改。

规则存在 `$DSH_HOME/register-patrol/rules.json`，可以直接手改，改坏了下次调用会报出具体哪条、哪个字段。

### matcher 三种

```jsonc
{ "kind": "regex",         "target": "line" | "last", "pattern": "…", "flags": "i" }
{ "kind": "bracket-count", "min": 2 }
{ "kind": "includes",      "text": "嗯……" }
```

同一规则多条 matcher 默认「任意命中」（`mode: "any"`），也可以 `"all"`。matcher 可以单独带 `why` / `fix`，覆盖规则级的说法。

## 面板

```
register_patrol_panel { source: "昨天的聊天.txt", out: "patrol-report.html" }
```

写出一个**单文件 HTML**，双击就能开：每句一个勾选框，勾掉＝否决，点「复制否决清单」得到
`{"rejected":["…"]}`，下次传给 `register_patrol` 就生效。不起服务、不发请求、无外链。

样例见仓库里的 `patrol-report-sample.html`。

## 否决库

面板里勾掉的句子，粘给 `reject` 就进库，之后每次扫描自动跳过：

```
register_patrol_rules { action: "reject", items: [{"id":"e5c832…","label":"复述结论","excerpt":"我心里空着一块"}] }
register_patrol_rules { action: "rejected" }        # 看现在都否了什么
register_patrol_rules { action: "unreject", ids: ["e5c832…"] }
```

- 存在 `$DSH_HOME/register-patrol/rejected.json`，按天（180）和条数（2000）自动剪——否决库也要能变短。
- 每条留 30 字摘录和日期，月底复盘时知道当初为什么否掉它。
- **否决是句子级的，`disable` 是规则级的**：不认这一句用 `reject`，不认这一类用 `disable`。
- **免粘贴**：面板导出的文件直接读，不用复制：

```
register_patrol_rules { action: "reject", items_file: "patrol-rejected.json" }
```

## 模型精判（可选，默认关）

规则那一遍零 token、零网络；但真语料里 `explain` / `broadcast` 一条都抓不到——表面特征不够。补这一层的办法是让模型再判一遍，**默认关着，要自己打开**。

配置里接上模型（`cordis.patch.yml` 里这一条插件的 config）：

```yaml
judge:
  enabled: true
  provider: deepseek-account   # 或你配置里的 provider
  model: deepseek-flash
  maxCandidates: 12            # 一次最多送多少条，默认 12
```

然后单次调用时开：

```
register_patrol { source: "昨天的聊天.txt", judge: true }
```

- 判官看的是类别定义和人话，**不给它看正则**——正则会把判断带偏。
- 判据里写明「不确定就判 keep」：误杀比漏报贵，漏一条明天还有机会，误杀会让她的说法被改掉。
- 被判掉的句子自动进否决库，带 `判官：<理由>`，以后不再出现；误判了用 `unreject` 撤回。
- **精判失败不会拖垮这一轮**：报错写进报告末尾，正文仍然是规则结果。
- 没接判官却传 `judge: true`，会直接报错，不会默默退化成规则模式——静默降级比报错更坑。

## 工具用法

```
register_patrol       { source: "她：我没生气，就是有点累\n她：原来活着不止一条路" }
register_patrol_panel { source: "昨天的聊天.txt", out: "patrol-report.html" }
register_patrol       { source: "昨天的聊天.txt", max_per_category: 3 }
```

输出是一份 Markdown：先一句总数，再按类分组，最后「今天改这一处」。

## 测试

```bash
node --test test/*.test.mjs
```

77 条：命中、误报（含真语料校准出来的三种误报）、去重、否决库闭环（否掉→不再报→撤销→再报）、每类上限、规则增删改停、存盘校验、面板转义与本地时间、工具形状、模型精判（提示词、解析、串流、失败兜底）、免粘贴导入、工作区（jsonl 解析、空目录、目录不存在、单文件超 4 MB 跳过、预算不够先保新的、全都超限时报错）。

## 边界

- 这是**筛子**，不是裁判。规则命中的是表面特征，最终判断只能是人。
- 纯本地、零网络、零模型调用——所以它不会花你一分钱 token。
- 不碰系统提示词。装进 DSH 之后它只是多两个工具，不会让某个角色跑进别的会话。

## License

MIT
