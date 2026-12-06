/**
 * 工作区：不是某个产品，是**一个目录 + 一种格式**。
 *
 * 为什么不做「自动连你的聊天软件」：每家导出格式都在变，绑一家就是一笔债，
 * 而且绑的那家一定不是所有人用的那家。所以这里只约定落盘位置和行格式，
 * 谁来喂都行——各种导出、自己手抄、脚本定时落盘，进这个目录就是同一件事。
 *
 * 默认目录：`$DSH_HOME/register-patrol/inbox/`
 * 格式：
 *   - `.txt / .md / .log`：一行一条她说过的话（行首 `她：` 会被去掉）
 *   - `.jsonl`：每行一个对象，取 `text`；有 `role` 时只要 `assistant`（也就是「她」）
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";

export const INBOX_EXTS = new Set([".txt", ".md", ".jsonl", ".log"]);
export const INBOX_MAX_FILES = 200;
export const INBOX_MAX_BYTES = 4 * 1024 * 1024;

/** 一个 .jsonl 文件 → 句子数组。坏行跳过，不因为一行崩溃。 */
export function jsonlToLines(text) {
  const out = [];
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    const role = String(row?.role ?? row?.speaker ?? "").toLowerCase();
    if (role && role !== "assistant" && role !== "她" && role !== "bot") continue;
    const body = typeof row?.text === "string" ? row.text : typeof row?.content === "string" ? row.content : "";
    if (body.trim()) out.push(body.trim());
  }
  return out;
}

/**
 * 读一个收件目录。按修改时间从旧到新拼起来，太老的文件不会挤掉新的。
 *
 * 4 MB 的预算按「从新到旧」先挑：新的先保住，老到放不下整份的才被跳过（记进 `skipped`）。
 * 预算用 `statSync().size` 预检，**不靠读完之后再数**——否则 inbox 里扔一个几百 MB 的导出，
 * 会先整份读进内存再被丢掉。
 *
 * @returns {{text: string, files: string[], lines: number, skipped: string[]}}
 */
export function readInbox(dir) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    throw new Error(`工作区还没有建：${dir}。把导出的对话放进去，或者用 source 直接传文本/路径。`);
  }
  const picked = names
    .filter((name) => INBOX_EXTS.has(extname(name).toLowerCase()))
    .map((name) => {
      const path = join(dir, name);
      try {
        const st = statSync(path);
        return st.isFile() ? { name, path, mtime: st.mtimeMs, size: st.size } : null;
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => a.mtime - b.mtime)
    .slice(-INBOX_MAX_FILES);

  if (!picked.length) {
    throw new Error(`工作区是空的：${dir}。支持的格式是 .txt / .md / .log / .jsonl。`);
  }

  const chosen = [];
  const skipped = [];
  let bytes = 0;
  for (let i = picked.length - 1; i >= 0; i--) {
    const file = picked[i];
    if (file.size > INBOX_MAX_BYTES - bytes) {
      skipped.push(file.name);
      continue;
    }
    bytes += file.size;
    chosen.push(file);
  }
  chosen.reverse(); // 报告里仍按从旧到新读

  if (!chosen.length) {
    throw new Error(
      `工作区里的文件都超过单次 4 MB 上限：${dir}。把导出切小一点，或者用 source 直接指定其中一个文件。`,
    );
  }

  const lines = [];
  const used = [];
  for (const file of chosen) {
    const raw = readFileSync(file.path, "utf8");
    const body = extname(file.name).toLowerCase() === ".jsonl" ? jsonlToLines(raw) : raw.split(/\r?\n/);
    for (const line of body) {
      const trimmed = String(line ?? "").trim();
      if (trimmed) lines.push(trimmed);
    }
    used.push(file.name);
  }
  return { text: lines.join("\n"), files: used, lines: lines.length, skipped };
}
