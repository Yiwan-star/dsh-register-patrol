#!/usr/bin/env node
/**
 * 命令行：不装 DSH 也能用。
 *
 *   patrol                      扫工作区（默认 $DSH_HOME/register-patrol/inbox）
 *   patrol 昨天.txt              扫一个文件，或一个目录
 *   patrol --html out.html      顺手出面板（单文件，双击能开）
 *   patrol --rules              看规则
 *   patrol --reject 3f2a… 9b1c…  把句子记进否决库
 *
 * 零依赖、零网络。模型精判只在 DSH 插件里可用（需要宿主提供模型），CLI 不带。
 */

import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";

import { DEFAULT_RULES, mergeRules, loadPack } from "../src/rules.js";
import { scan, formatReport } from "../src/core.js";
import { renderHtml } from "../src/panel.js";
import { readInbox } from "../src/workspace.js";
import { loadRejected, saveRejected, addRejected, rejectedIds } from "../src/rejected.js";

const home = process.env.DSH_HOME || join(homedir(), ".dsh");
const base = join(home, "register-patrol");
const rulesPath = process.env.PATROL_RULES || join(base, "rules.json");
const rejectedPath = process.env.PATROL_REJECTED || join(base, "rejected.json");
const workspace = process.env.PATROL_WORKSPACE || join(base, "inbox");

const USAGE = `语域巡检 · 命令行

  patrol [来源]              扫一段对话：来源可以是文件、目录；省略＝扫工作区
  patrol --html [输出路径]    同时写一个单文件面板（默认 patrol-report.html）
  patrol --rules             列出当前规则
  patrol --reject <id...>    把句子记进否决库
  patrol --show-rejected     看看否决了什么

环境变量：PATROL_RULES / PATROL_REJECTED / PATROL_WORKSPACE / DSH_HOME
工作区默认：${workspace}`;

function readSource(arg) {
  if (!arg) return readInbox(workspace);
  const path = resolve(arg);
  if (!existsSync(path)) throw new Error(`找不到 ${path}`);
  if (statSync(path).isDirectory()) return readInbox(path);
  return { text: readFileSync(path, "utf8"), files: [arg] };
}

function main(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return;
  }

  if (argv.includes("--rules")) {
    const rules = mergeRules(DEFAULT_RULES, loadPack(rulesPath).rules);
    for (const r of rules) console.log(`${r.id} · ${r.label}${r.hint ? `（${r.hint}）` : ""} · ${r.matchers.length} 条判据`);
    console.log(`\n规则文件：${rulesPath}`);
    return;
  }

  if (argv.includes("--reject")) {
    const at = argv.indexOf("--reject");
    const ids = argv.slice(at + 1).filter((a) => !a.startsWith("--"));
    if (!ids.length) throw new Error("--reject 后面要给句子指纹");
    const { store, added } = addRejected(loadRejected(rejectedPath), ids);
    saveRejected(rejectedPath, store);
    console.log(`记下 ${added} 条否决，库里现在 ${store.items.length} 条。`);
    return;
  }

  if (argv.includes("--show-rejected")) {
    const store = loadRejected(rejectedPath);
    if (!store.items.length) return console.log("否决库是空的。");
    for (const i of store.items) console.log(`${i.id} · ${i.label || "（未记类别）"} · ${i.excerpt || ""}`);
    return;
  }

  const rest = [...argv];
  const flagAt = rest.indexOf("--html");
  let htmlOut = null;
  if (flagAt >= 0) {
    htmlOut = resolve(rest[flagAt + 1] || "patrol-report.html");
    rest.splice(flagAt, 2);
  }
  const source = rest.find((a) => !a.startsWith("--"));

  const { text, files } = readSource(source);
  const rules = mergeRules(DEFAULT_RULES, loadPack(rulesPath).rules);
  const result = scan(text, { rules, maxPerCategory: 3, rejected: [...rejectedIds(loadRejected(rejectedPath))] });
  const title = source ? `语域巡检 · ${source.split("/").pop()}` : `语域巡检 · 工作区（${files.length} 个文件）`;

  console.log(formatReport(result, { title }));
  if (htmlOut) {
    writeFileSync(htmlOut, renderHtml(result, { title }), "utf8");
    console.log(`\n面板已写到 ${htmlOut}`);
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(`出错了：${error.message}`);
  process.exitCode = 1;
}
