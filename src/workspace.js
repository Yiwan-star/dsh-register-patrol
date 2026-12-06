/**
 * 工作区：不是某个产品，是**一个目录 + 一种格式**。
 *
 * 为什么不做「自动连你的聊天软件」：每家导出格式都在变，绑一家就是一笔债，
 * 而且绑的那家一定不是所有人用的那家。所以这里只约定落盘位置和行格式，
 * 谁来喂都行——灯下导出、SillyTavern 导出、自己手抄，进这个目录就是同一件事。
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
 * @returns {{text: string, files: string[], lines: number}}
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
        return st.isFile() ? { name, path, mtime: st.mtimeMs } : null;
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

  const lines = [];
  const used = [];
  let bytes = 0;
  for (const file of picked) {
    const raw = readFileSync(file.path, "utf8");
    bytes += Buffer.byteLength(raw, "utf8");
    if (bytes > INBOX_MAX_BYTES) break;
    const body = extname(file.name).toLowerCase() === ".jsonl" ? jsonlToLines(raw) : raw.split(/\r?\n/);
    for (const line of body) {
      const trimmed = String(line ?? "").trim();
      if (trimmed) lines.push(trimmed);
    }
    used.push(file.name);
  }
  return { text: lines.join("\n"), files: used, lines: lines.length };
}
