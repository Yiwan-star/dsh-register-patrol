/**
 * 工具形状：扫描 + 规则管理 + 否决库 + 面板。
 * `defineTool` 由调用方注入，这样这个文件不依赖 DSH 也能测。
 */

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { homedir } from "node:os";

import { DEFAULT_RULES, mergeRules, loadPack, savePack, upsertRule, removeRule, validateRule } from "./rules.js";
import { scan, suggestOne, formatReport } from "./core.js";
import { renderHtml } from "./panel.js";
import { loadRejected, saveRejected, addRejected, removeRejected, rejectedIds, EXCERPT_MAX } from "./rejected.js";
import { readInbox } from "./workspace.js";

export const TOOL_NAME = "register_patrol";
export const RULES_TOOL_NAME = "register_patrol_rules";
export const PANEL_TOOL_NAME = "register_patrol_panel";

export function defaultRulesPath() {
  const home = process.env.DSH_HOME || join(homedir(), ".dsh");
  return join(home, "register-patrol", "rules.json");
}

/**
 * 三种来源：工作区（默认）、单个文件、直接给的文本。
 * 省略 source 就等于「扫工作区」——这是给没有现成导出的用户准备的默认动作。
 */
async function loadText(source, cwd, workspaceDir) {
  const raw = String(source ?? "").trim();
  const base = cwd || process.cwd();
  if (!raw || raw === "inbox" || raw === "工作区") {
    const inbox = readInbox(workspaceDir);
    return { text: inbox.text, path: null, workspace: workspaceDir, files: inbox.files, skipped: inbox.skipped };
  }
  const asPath = isAbsolute(raw) ? raw : resolve(base, raw);
  if (existsSync(asPath) && statSync(asPath).isDirectory()) {
    const inbox = readInbox(asPath);
    return { text: inbox.text, path: null, workspace: asPath, files: inbox.files, skipped: inbox.skipped };
  }
  const looksLikePath = raw.length < 512 && !raw.includes("\n") && /\.(txt|md|json|jsonl|log)$/i.test(raw);
  if (looksLikePath) {
    if (!existsSync(asPath)) throw new Error(`register_patrol: 找不到文件 ${asPath}`);
    return { text: await readFile(asPath, "utf8"), path: asPath };
  }
  return { text: raw, path: null };
}

/** 面板导出的 JSON：{rejected:[...]} / {items:[...]} / [...] 三种都认。 */
async function entriesFromFile(file, cwd) {
  const path = isAbsolute(file) ? file : resolve(cwd || process.cwd(), file);
  if (!existsSync(path)) throw new Error(`找不到文件 ${path}`);
  let raw;
  try {
    raw = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    throw new Error(`读不了 ${path}：${error.message}`);
  }
  const list = Array.isArray(raw) ? raw : raw?.rejected ?? raw?.items ?? [];
  if (!Array.isArray(list)) throw new Error(`${path} 里没有 rejected / items 数组`);
  return list;
}

function rulesFromDisk(path) {
  const pack = loadPack(path);
  return { pack, rules: mergeRules(DEFAULT_RULES, pack.rules) };
}

export function createPatrolTools(defineTool, options = {}) {
  const resolvePath = () => options.rulesPath || defaultRulesPath();
  const resolveWorkspace = () => options.workspace || join(dirname(resolvePath()), "inbox");
  const resolveRejectedPath = () => options.rejectedPath || join(dirname(resolvePath()), "rejected.json");

  const scanTool = defineTool({
    name: TOOL_NAME,
    description:
      "把一段对话里「不像人说的话」按规则挑出来：默认六类（复述结论/解释自己/接话播报/排比对称/动作过载/金句收尾），" +
      "也可以先用 register_patrol_rules 加自己的。只报具体到句子的，每条给「为什么算」和「怎么改」，最后只建议改一处。" +
      "否决过的句子存在本地的否决库里，自动过滤，不用重复传。" +
      "source 可以是对话原文，也可以是文本文件路径。",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: [],
      properties: {
        source: {
          type: "string",
          required: false,
          description: "对话原文、文件路径或目录。省略＝扫工作区（默认 $DSH_HOME/register-patrol/inbox）。",
        },
        max_per_category: { type: "integer", required: false, description: "每类最多报几条，默认 3。" },
        categories: {
          type: "array",
          required: false,
          description: "只跑这几条规则（按 id）。",
          items: { type: "string" },
        },
        rejected: {
          type: "array",
          required: false,
          description: "临时再补几条要跳过的指纹；常驻的否决请用 register_patrol_rules 的 reject。",
          items: { type: "string" },
        },
        judge: {
          type: "boolean",
          required: false,
          description: "打开模型精判：把规则筛出的候选再交给模型判一遍（要花钱，默认关）。",
        },
      },
    },
    async execute(args, exec) {
      const cwd = exec?.agent?.session?.cwd || exec?.cwd || process.cwd();
      const { text, path, workspace, files, skipped } = await loadText(args.source, cwd, resolveWorkspace());
      const { rules } = rulesFromDisk(resolvePath());
      const store = loadRejected(resolveRejectedPath());
      const rejected = [...rejectedIds(store), ...(args.rejected || [])];
      const result = scan(text, {
        rules,
        maxPerCategory: args.max_per_category ?? 3,
        categories: args.categories,
        rejected,
      });
      let final = result; // 精判会替换它
      let judgeNote = "";
      if (args.judge) {
        if (typeof options.judge !== "function") {
          throw new Error("模型精判没开：先在插件配置里开 judge.enabled，或者不要传 judge:true。");
        }
        try {
          const verdicts = await options.judge(result.findings, rules);
          const kept = [];
          const dropped = [];
          for (const f of result.findings) {
            const v = verdicts.get(f.id);
            if (v && v.keep === false) dropped.push({ ...f, reason: v.reason });
            else kept.push(v?.reason ? { ...f, judgeReason: v.reason } : f);
          }
          if (dropped.length) {
            const merged = addRejected(loadRejected(resolveRejectedPath()), dropped.map((f) => ({
              id: f.id,
              label: f.label,
              excerpt: f.evidence,
              reason: `判官：${f.reason || "不像人"}`,
            })));
            saveRejected(resolveRejectedPath(), merged.store);
          }
          final = {
            findings: kept,
            byCategory: Object.fromEntries(rules.map((r) => [r.id, kept.filter((f) => f.category === r.id).length])),
            stats: {
              ...result.stats,
              findings: kept.length,
              categoriesHit: new Set(kept.map((f) => f.category)).size,
            },
          };
          judgeNote = `模型精判：${result.findings.length} 条候选，留下 ${kept.length} 条，否掉 ${dropped.length} 条${dropped.length ? "（已进否决库）" : ""}。`;
        } catch (error) {
          judgeNote = `模型精判失败（${error.message}），这一轮只有规则结果。`;
        }
      }
      const skippedNote = (skipped || []).length
        ? `\n> 工作区里有 ${skipped.length} 个文件超过 4 MB 单次上限，这次没读：${skipped.join("、")}\n`
        : "";
      const markdown = formatReport(final, {
        title: path
          ? `语域巡检 · ${String(path).split("/").pop()}`
          : workspace
            ? `语域巡检 · 工作区（${files.length} 个文件）`
            : "语域巡检",
      }) + skippedNote + (judgeNote ? `\n${judgeNote}\n` : "");
      return {
        markdown,
        stats: final.stats,
        one: suggestOne(final)?.id ?? null,
        findings: final.findings.map((f) => ({
          id: f.id,
          line: f.line,
          category: f.category,
          label: f.label,
          evidence: f.evidence,
        })),
      };
    },
    render(_args, value) {
      return [{ type: "text", text: value.markdown }];
    },
    presentCall(args) {
      return {
        card: "generic",
        title: "语域巡检",
        kind: "other",
        rawInput: { source: String(args.source ?? "").slice(0, 200) },
      };
    },
  });

  const rulesTool = defineTool({
    name: RULES_TOOL_NAME,
    description:
      "管理语域巡检的规则与否决库。" +
      "规则：list 看全部，add 加一条，update 改一条，remove 删掉自己加的，disable/enable 停用或恢复（内置规则只能停用不能删），reset 撤掉改动。" +
      "否决：reject 把面板里勾掉的句子记进否决库（下次扫描自动跳过），unreject 撤销，" +
      "rejected 列出现在都否决了什么。每条规则必须有 label / why / fix，matchers 至少一条。",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["action"],
      properties: {
        action: {
          type: "string",
          required: true,
          enum: ["list", "add", "update", "remove", "disable", "enable", "reset", "reject", "unreject", "rejected"],
        },
        id: { type: "string", required: false, description: "规则 id（remove/disable/enable/reset 用）。" },
        ids: {
          type: "array",
          required: false,
          description: "否决/撤销否决的句子指纹（reject/unreject 用）。",
          items: { type: "string" },
        },
        items_file: {
          type: "string",
          required: false,
          description: "面板导出的 JSON 文件路径（免粘贴）：支持 {rejected:[...]} / {items:[...]} / [...].投给 reject。",
        },
        items: {
          type: "array",
          required: false,
          description: "面板导出的对象数组 [{id,label,excerpt}]（reject 用，和 ids 等价，带摘录）。",
          items: {
            type: "object",
            properties: {
              id: { type: "string", required: true },
              label: { type: "string", required: false },
              excerpt: { type: "string", required: false },
            },
          },
        },
        rule: {
          type: "object",
          required: false,
          description: "完整规则（add/update 用）。只写要改的字段也行。",
          properties: {
            id: { type: "string", required: true },
            label: { type: "string", required: true },
            hint: { type: "string", required: false },
            why: { type: "string", required: true },
            fix: { type: "string", required: true },
            enabled: { type: "boolean", required: false },
            mode: { type: "string", required: false, enum: ["any", "all"] },
            matchers: {
              type: "array",
              required: true,
              items: {
                type: "object",
                properties: {
                  kind: { type: "string", required: true, enum: ["regex", "bracket-count", "includes"] },
                  target: { type: "string", required: false, enum: ["line", "last"] },
                  pattern: { type: "string", required: false },
                  flags: { type: "string", required: false },
                  min: { type: "integer", required: false },
                  maxAvg: { type: "integer", required: false },
                  text: { type: "string", required: false },
                  why: { type: "string", required: false },
                  fix: { type: "string", required: false },
                },
              },
            },
          },
        },
      },
    },
    async execute(args, exec) {
      const cwd = exec?.agent?.session?.cwd || exec?.cwd || process.cwd();
      const path = resolvePath();
      const rejectedPath = resolveRejectedPath();
      const action = args.action;

      if (action === "list") {
        const pack = loadPack(path);
        const rules = mergeRules(DEFAULT_RULES, pack.rules);
        const store = loadRejected(rejectedPath);
        const rows = rules.map(
          (r) => `${r.enabled === false ? "✗" : "✓"} ${r.id} · ${r.label}${r.hint ? `（${r.hint}）` : ""} · ${r.matchers.length} 条判据`,
        );
        return {
          ok: true,
          action,
          path,
          text:
            `# 规则（${rules.length} 条启用）\n\n${rows.join("\n")}\n\n` +
            `否决库：${store.items.length} 条\n规则文件：${path}\n否决库：${rejectedPath}\n` +
            `内置六类可以停用（disable）或改（update），但不能删。`,
          rules: rules.map((r) => ({ id: r.id, label: r.label, builtin: !!r.builtin })),
        };
      }

      if (action === "add" || action === "update") {
        if (!args.rule || typeof args.rule !== "object") throw new Error("缺少 rule 参数");
        const problems = validateRule(args.rule);
        if (problems.length) throw new Error(`规则不合法：${problems.join("；")}`);
        const pack = upsertRule(loadPack(path), args.rule);
        savePack(path, pack);
        return { ok: true, action, path, text: `已保存规则 ${args.rule.id}。` };
      }

      if (action === "remove") {
        if (!args.id) throw new Error("缺少 id");
        if (DEFAULT_RULES.some((r) => r.id === args.id)) {
          throw new Error(`${args.id} 是内置规则，删不掉；要它不出现请用 disable。`);
        }
        const pack = removeRule(loadPack(path), args.id);
        savePack(path, pack);
        return { ok: true, action, path, text: `已删除规则 ${args.id}。` };
      }

      if (action === "disable" || action === "enable") {
        if (!args.id) throw new Error("缺少 id");
        const enabled = action === "enable";
        let pack = loadPack(path);
        if (DEFAULT_RULES.some((r) => r.id === args.id)) {
          pack = upsertRule(pack, { id: args.id, enabled });
        } else {
          const target = pack.rules.find((r) => r.id === args.id);
          if (!target) throw new Error(`没有规则 ${args.id}`);
          pack = upsertRule(pack, { ...target, enabled });
        }
        savePack(path, pack);
        return {
          ok: true,
          action,
          path,
          text: enabled ? `已启用 ${args.id}。` : `已停用 ${args.id}，它不会再出现在报告里。`,
        };
      }

      if (action === "reset") {
        if (!args.id) throw new Error("缺少 id");
        const pack = loadPack(path);
        const before = pack.rules.length;
        const next = removeRule(pack, args.id);
        savePack(path, next);
        return {
          ok: true,
          action,
          path,
          text: before === next.rules.length ? `${args.id} 本来就没有改动。` : `已撤掉对 ${args.id} 的改动，恢复内置定义。`,
        };
      }

      if (action === "reject") {
        const entries = [...(args.ids || []), ...(args.items || [])];
        if (args.items_file) {
          entries.push(...(await entriesFromFile(args.items_file, cwd)));
        }
        if (!entries.length) throw new Error("要给 ids、items 或 items_file");
        const store = loadRejected(rejectedPath);
        const { store: next, added, pruned } = addRejected(store, entries);
        saveRejected(rejectedPath, next);
        return {
          ok: true,
          action,
          path: rejectedPath,
          text:
            `记下 ${added} 条否决（库里有 ${next.items.length} 条）` +
            `${pruned ? `，顺手剪掉 ${pruned} 条过期的` : ""}。下次扫描自动跳过它们。`,
          total: next.items.length,
        };
      }

      if (action === "unreject") {
        const ids = [...(args.ids || [])];
        if (!ids.length) throw new Error("要给 ids");
        const { store: next, removed } = removeRejected(loadRejected(rejectedPath), ids);
        saveRejected(rejectedPath, next);
        return { ok: true, action, path: rejectedPath, text: `撤销 ${removed} 条否决。`, total: next.items.length };
      }

      if (action === "rejected") {
        const store = loadRejected(rejectedPath);
        if (!store.items.length) {
          return { ok: true, action, path: rejectedPath, text: "否决库是空的。", total: 0 };
        }
        const rows = store.items.map(
          (item) =>
            `- ${item.id} · ${item.label || "（未记类别）"} · ${new Date(item.at).toISOString().slice(0, 10)}` +
            `${item.excerpt ? ` · 「${item.excerpt}」` : ""}${item.reason ? ` · ${item.reason}` : ""}`,
        );
        return {
          ok: true,
          action,
          path: rejectedPath,
          text: `# 否决库（${store.items.length} 条）\n\n${rows.join("\n")}`,
          total: store.items.length,
          items: store.items,
        };
      }

      throw new Error(`不认识的 action：${action}`);
    },
    render(_args, value) {
      return [{ type: "text", text: value.text }];
    },
  });

  const panelTool = defineTool({
    name: PANEL_TOOL_NAME,
    description:
      "把一次巡检渲成一个单文件 HTML 面板：勾掉的句子就是否决，导出的 JSON 直接粘给 register_patrol_rules 的 reject。" +
      "文件写到你指定的路径，双击就能看，不起服务、不发请求。",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: [],
      properties: {
        source: { type: "string", required: false, description: "对话原文、文件路径或目录。省略＝扫工作区。" },
        out: { type: "string", required: false, description: "HTML 输出路径，默认 ./patrol-report.html" },
        max_per_category: { type: "integer", required: false, description: "每类最多几条，默认 3。" },
      },
    },
    async execute(args, exec) {
      const cwd = exec?.agent?.session?.cwd || exec?.cwd || process.cwd();
      const { text, path, workspace, files } = await loadText(args.source, cwd, resolveWorkspace());
      const { rules } = rulesFromDisk(resolvePath());
      const store = loadRejected(resolveRejectedPath());
      const result = scan(text, {
        rules,
        maxPerCategory: args.max_per_category ?? 3,
        rejected: [...rejectedIds(store)],
      });
      const html = renderHtml(result, {
        title: path
          ? `语域巡检 · ${String(path).split("/").pop()}`
          : workspace
            ? `语域巡检 · 工作区（${files.length} 个文件）`
            : "语域巡检",
      });
      const out = isAbsolute(args.out || "") ? args.out : resolve(cwd, args.out || "patrol-report.html");
      await mkdir(dirname(out), { recursive: true });
      await writeFile(out, html, "utf8");
      return {
        path: out,
        findings: result.findings.length,
        text: result.findings.length
          ? `面板已写到 ${out}，双击打开。勾掉的句子导出的 JSON 粘给 register_patrol_rules { action: "reject", items: [...] } 就入库。`
          : `面板已写到 ${out}，但这次没挑出句子。`,
      };
    },
    render(_args, value) {
      return [{ type: "text", text: value.text }];
    },
  });

  return {
    tools: [scanTool, rulesTool, panelTool],
    rulesPath: resolvePath,
    rejectedPath: resolveRejectedPath,
    workspacePath: resolveWorkspace,
  };
}

/** 兼容：只要扫描工具。 */
export function createPatrolTool(defineTool, options = {}) {
  return createPatrolTools(defineTool, options).tools[0];
}
