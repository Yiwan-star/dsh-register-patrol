/**
 * 否决库：被人否掉的句子，下次不再出现。
 *
 * 为什么单独一个文件、不塞进 rules.json：
 *  - 规则是「判据」，改得少；否是否决是「裁决」，每天都会涨；
 *  - 两者混在一起，改规则时容易把否决记录一起改坏。
 *
 * 每条记 `{id, label, excerpt, at}`：只留 id 的话，月底复盘时会想不起来当初为什么否掉它。
 * 存盘前按天数（默认 180）和条数（默认 2000）剪一次——否决库要能变短，不然它自己就成了新包袱。
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync } from "node:fs";
import { dirname } from "node:path";

export const DEFAULT_MAX_AGE_DAYS = 180;
export const DEFAULT_MAX_ITEMS = 2000;
export const EXCERPT_MAX = 30;

export function emptyStore() {
  return { version: 1, items: [] };
}

/** 字符串或对象都收：面板导出的是对象，手写时一般只写 id。 */
export function normalizeEntry(raw, now = Date.now()) {
  if (typeof raw === "string") {
    const id = raw.trim();
    return id ? { id, label: "", excerpt: "", reason: "", at: now } : null;
  }
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id ?? "").trim();
  if (!id) return null;
  return {
    id,
    label: String(raw.label ?? ""),
    excerpt: String(raw.excerpt ?? "").slice(0, EXCERPT_MAX),
    reason: String(raw.reason ?? "").slice(0, 40),
    at: Number(raw.at) || now,
  };
}

export function loadRejected(path) {
  if (!path || !existsSync(path)) return emptyStore();
  try {
    const raw = JSON.parse(readFileSync(path, "utf8"));
    const items = Array.isArray(raw?.items) ? raw.items : [];
    return { version: 1, items: items.map((x) => normalizeEntry(x)).filter(Boolean) };
  } catch {
    // 文件坏了不该让整个插件挂掉：当作空库，下次保存时覆盖。
    return emptyStore();
  }
}

export function pruneStore(store, { now = Date.now(), maxAgeDays = DEFAULT_MAX_AGE_DAYS, maxItems = DEFAULT_MAX_ITEMS } = {}) {
  const cutoff = now - maxAgeDays * 86400_000;
  const fresh = (store.items || []).filter((item) => (Number(item.at) || 0) >= cutoff);
  const kept = fresh.length > maxItems ? fresh.slice(fresh.length - maxItems) : fresh;
  return { version: 1, items: kept, pruned: fresh.length - kept.length + ((store.items || []).length - fresh.length) };
}

export function addRejected(store, entries, options = {}) {
  const now = options.now ?? Date.now();
  const maxAgeDays = options.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS;
  const maxItems = options.maxItems ?? DEFAULT_MAX_ITEMS;

  const byId = new Map((store.items || []).map((item) => [item.id, item]));
  let added = 0;
  for (const raw of entries || []) {
    const entry = normalizeEntry(raw, now);
    if (!entry) continue;
    const before = byId.get(entry.id);
    // 已有记录保留第一次的时间，但补上后来才拿到的摘录。
    byId.set(entry.id, {
      ...before,
      ...entry,
      at: before?.at ?? entry.at,
      label: entry.label || before?.label || "",
      excerpt: entry.excerpt || before?.excerpt || "",
      reason: entry.reason || before?.reason || "",
    });
    if (!before) added += 1;
  }
  const merged = pruneStore({ version: 1, items: [...byId.values()] }, { now, maxAgeDays, maxItems });
  return { store: { version: 1, items: merged.items }, added, pruned: merged.pruned };
}

export function removeRejected(store, ids) {
  const drop = new Set((ids || []).map((x) => String(typeof x === "string" ? x : x?.id ?? "").trim()));
  const kept = (store.items || []).filter((item) => !drop.has(item.id));
  return { store: { version: 1, items: kept }, removed: (store.items || []).length - kept.length };
}

export function rejectedIds(store) {
  return new Set((store.items || []).map((item) => item.id));
}

export function saveRejected(path, store) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify({ version: 1, items: store.items || [] }, null, 2) + "\n", "utf8");
  renameSync(tmp, path);
  return store;
}
