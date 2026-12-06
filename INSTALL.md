# 安装

## 前提

- **DSH 0.2.2-rc.3 或更新**。`defineTool` 在 rc.3 换了形状（`parameters` 是属性表，渲染函数在 `output` 里），
  本包用 `src/adapt.js` 适配新形状；更老的 DSH 会在这里报错。
- Node 18 或更高。
- 不装也能用：见下面第一节，命令行不需要 DSH。

---

## 一、先试命令行（30 秒，不碰 DSH）

```bash
git clone https://github.com/Yiwan-star/dsh-register-patrol
cd dsh-register-patrol
node --test test/*.test.mjs          # 应该 77 全过

mkdir -p ~/.dsh/register-patrol/inbox
cp 你的导出.txt ~/.dsh/register-patrol/inbox/
node bin/patrol.js                   # 出报告
node bin/patrol.js --html 报告.html    # 出面板，双击能开
```

这一步过了，说明工具本身没问题，剩下的只是「装进 DSH」这一层。

---

## 二、装成插件

**Windows（已实测）**：用 DSH 的插件管理器（侧边栏 Plugins 页）选「从本地目录安装」，
指向解压后的 `dsh-register-patrol` 目录。它会以 `link:` 方式装进去，并自己写好 profile。

也可以走命令：

```bash
dsh plugin --profile <你的 profile> add "D:\path\to\dsh-register-patrol"
```

- profile 名看你自己用哪个：Windows 桌面版通常是 `desktop`，浏览器版是 `web`。
- `link:` 方式意味着**改代码不用重装**，刷新即生效。

装完确认：

```bash
cat ~/.dsh/profiles/<profile>/package.json
```

`dependencies` 里应有 `dsh-register-patrol`，`dsh.profile.bundles` 里应多一项。

---

## 三、验证清单

在 DSH 里依次跑，全绿就说明装对了：

| 试什么 | 期望 |
|---|---|
| 问「列出你所有的工具」 | 有 `register_patrol` / `register_patrol_rules` / `register_patrol_panel` |
| `register_patrol { source: "一段话…" }` | 出报告，末行是「今天改这一处」 |
| `register_patrol {}` | 走工作区，标题里写「工作区（N 个文件）」 |
| `register_patrol_panel { source: "…", out: "报告.html" }` | 写出单文件 HTML，无外链 |
| `register_patrol_rules { action: "list" }` | 6 条内置规则 + 两个文件路径 |
| `add` 一条自定义规则后再扫 | 新规则立刻生效 |
| `disable` 一条内置规则 | 该类不再出现；`reset` 能撤销 |
| 面板里勾掉一句 → `reject` → 再扫 | 少一句；`unreject` 能复原 |

---

## 四、装不上时，三种错

**A. 工具没出现，但 `package.json` 里有**

bundle 没选中。在 profile 的 `cordis.patch.yml` 里加：

```yaml
- insert:
    - id: register-patrol
      name: 'dsh-register-patrol'
```

**B. 启动报 `Cannot find package '@deepseek-ai/dsh-tools'`**

profile 里解析不到宿主包，在 profile 目录补一个同版本的：

```bash
cd ~/.dsh/profiles/<profile>
pnpm add -D @deepseek-ai/dsh-tools@<和你的 dsh 同版本>
```

**C. 激活时报 `Cannot read properties of undefined (reading 'render')`**

装的是没有 `src/adapt.js` 的旧包。确认 `src/adapt.js` 存在、`src/index.js` 里用了
`defineToolAdapter`，然后重装。

---

## 五、卸载

```bash
dsh plugin --profile <profile> remove dsh-register-patrol
```

再删掉第四节 A 里手动加的那行 insert。规则与否决库在 `~/.dsh/register-patrol/`，要清一起清。

---

## 六、还没验证的

- **重启后是否仍在**：目前是靠 HMR 热加载生效的，没有实测过重启。包和 bundle 行都已落盘，按机制应该保留。
- **模型精判**：默认关。要开就在 profile 的 `register-patrol` 行加 `config.judge`，再单次调用传 `judge: true`。
- **插件图标与本地化**：包里还没有 `locale/*.json` 和 `icon.svg`，插件管理里显示 `package.json` 的 name + description。
