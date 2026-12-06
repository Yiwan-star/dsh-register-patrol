# 在电脑上装一下：《语域巡检》

这个包是为了**在真实 DSH 里装一次**，看看能不能跑起来。

预计五分钟。如果哪一步卡住，把报错整段发回来就行。

---

## 0. 先决条件

- Node 18 或更高：`node -v`
- 有 `dsh` 命令（能跑 `dsh --help`）
- 有 pnpm（`dsh` 自己带分发，通常不用另装）

解压后应该看到这个目录：

```
dsh-register-patrol/
├── src/                 代码
├── bin/patrol.js        命令行入口
├── test/                73 条测试
├── cordis.patch.yml     装进 profile 时插入的那一行
├── package.json
├── README.md
└── INSTALL.md           本文件
```

---

## 1. 命令行自检（先不碰 DSH，30 秒）

```bash
cd dsh-register-patrol
node --test test/*.test.mjs        # 应该 73 全过
mkdir -p ~/.dsh/register-patrol/inbox
cp 随便一份对话.txt ~/.dsh/register-patrol/inbox/
node bin/patrol.js                 # 出报告
node bin/patrol.js --html 报告.html # 出面板，双击能开
```

**这一步过了，说明工具本身没问题**；下面只是「装进 DSH」这一层。

---

## 2. 装进 profile

```bash
dsh plugin --profile web add "D:\path\to\dsh-register-patrol"
```

- 路径写**解压后的那个目录**，不是压缩包。
- 它会以 `link:` 方式装进去（本地目录，改代码不用重装）。

装完看一眼：

```bash
cat ~/.dsh/profiles/web/package.json
```

`dependencies` 里应该有 `dsh-register-patrol`，`dsh.profile.bundles` 里应该多一项。

---

## 3. 重启并确认

```bash
dsh web
```

新开一个会话，问它：**「列出你所有的工具，有没有 register_patrol」**。

- 有 → 成功了，直接试：`register_patrol {}`（不传参数就是扫工作区）
- 没有 → 看第 4 节

---

## 4. 装不上时，最可能的两种错

**A. 工具没出现，但 `package.json` 里有**

bundle 没被选中。手动加一行到 `~/.dsh/profiles/web/cordis.patch.yml`：

```yaml
- insert:
    - id: register-patrol
      name: 'dsh-register-patrol'
```

**B. 启动报 `Cannot find package '@deepseek-ai/dsh-tools'`**

profile 里解析不到宿主包。在 profile 目录里补一个同版本的：

```bash
cd ~/.dsh/profiles/web
pnpm add -D @deepseek-ai/dsh-tools@<和你的 dsh 同版本>
```

（版本看 `dsh --version`。）

---

## 5. 想拆掉

```bash
dsh plugin --profile web remove dsh-register-patrol
```

再删掉 `cordis.patch.yml` 里那一行 insert（如果第 4 节 A 手动加过）。

---

## 6. 回话给我什么

有错就把这段整段贴回来：

```bash
dsh --version
cat ~/.dsh/profiles/web/package.json
```

加上启动时的那段报错。**不用发任何对话内容**——装不上和聊什么无关。
