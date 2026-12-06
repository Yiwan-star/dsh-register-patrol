/**
 * 语域巡检 · 核心（纯函数，不碰网络、不调模型）
 *
 * 判据来自规则包：默认六类可以被停用、被覆写，也可以加自己的。
 * 这里只做**筛子**，不做裁判：只报具体到句子的，每条给「为什么算」和「怎么改」。
 * 一次只建议改一处——改多了验证不了。
 */

import { DEFAULT_RULES, mergeRules } from "./rules.js";
import {
  stripSpeaker,
  sentences,
  lastSentence,
  fingerprint,
  bracketsIn,
  sentenceAround,
} from "./text.js";

export { stripSpeaker, sentences } from "./text.js";

/** 兼容旧调用：六类的 key/label/hint。 */
export const CATEGORIES = DEFAULT_RULES.map((r) => ({ key: r.id, label: r.label, hint: r.hint }));

const REGEX_CACHE = new Map();
function regexOf(pattern, flags = "") {
  const key = `${flags}\u0000${pattern}`;
  let re = REGEX_CACHE.get(key);
  if (!re) {
    re = new RegExp(pattern, flags);
    REGEX_CACHE.set(key, re);
  }
  re.lastIndex = 0;
  return re;
}

/** 单条 matcher 命中返回证据片段，不命中返回 null。 */
export function matchOne(matcher, line) {
  const text = matcher.target === "last" ? lastSentence(line) : line;
  if (!text) return null;
  switch (matcher.kind) {
    case "regex": {
      const m = regexOf(matcher.pattern, matcher.flags || "").exec(text);
      return m ? m[0] || text : null;
    }
    case "bracket-count": {
      const brackets = bracketsIn(line);
      if (brackets.length < (matcher.min ?? 1)) return null;
      // 长括号是场景描写（「（声音从浴室里飘过来）累呀」），短括号连发才是舞台提示。
      if (matcher.maxAvg) {
        const avg = brackets.reduce((n, b) => n + b.length - 2, 0) / brackets.length;
        if (avg > matcher.maxAvg) return null;
      }
      return brackets.slice(0, 3).join("") + (brackets.length > 3 ? "…" : "");
    }
    case "includes": {
      return line.includes(matcher.text) ? matcher.text : null;
    }
    default:
      return null;
  }
}

export function matchRule(rule, line) {
  const matchers = rule.matchers || [];
  if (rule.mode === "all") {
    // 「全部命中」才算——少一条都不报。以前这里和 any 一样，是 bug。
    let first = null;
    for (const matcher of matchers) {
      const hit = matchOne(matcher, line);
      if (!hit) return null;
      if (!first) first = { evidence: hit, why: matcher.why || rule.why, fix: matcher.fix || rule.fix };
    }
    return first;
  }
  for (const matcher of matchers) {
    const hit = matchOne(matcher, line);
    if (hit) {
      return { evidence: hit, why: matcher.why || rule.why, fix: matcher.fix || rule.fix };
    }
  }
  return null;
}

/**
 * 扫一段对话。每行一条消息；行首的 `她：`/`user:` 会被去掉。
 *
 * @param {string} text
 * @param {{rules?: object[], maxPerCategory?: number, rejected?: string[], categories?: string[]}} [options]
 */
export function scan(text, options = {}) {
  // 注意：传了空数组是「一条规则都不要」，不能悄悄退回默认六类。
  const rules = Array.isArray(options.rules) ? options.rules : mergeRules(DEFAULT_RULES, []);
  const maxPerCategory = Number.isInteger(options.maxPerCategory) ? options.maxPerCategory : 3;
  const rejected = new Set((options.rejected || []).map(String));
  const only = options.categories && options.categories.length ? new Set(options.categories) : null;

  const lines = String(text ?? "").split(/\r?\n/);
  const findings = [];
  const seen = new Set();
  const perRule = new Map();
  let seenLines = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = stripSpeaker(lines[i]);
    if (!line || /^[-—…\s]+$/.test(line)) continue;
    seenLines += 1;

    for (const rule of rules) {
      if (rule.enabled === false) continue;
      if (only && !only.has(rule.id)) continue;

      const hit = matchRule(rule, line);
      if (!hit) continue;

      const evidence = sentenceAround(line, hit.evidence);
      const id = fingerprint(hit.evidence || line);
      if (rejected.has(id) || seen.has(id)) continue;

      const count = perRule.get(rule.id) || 0;
      if (count >= maxPerCategory) continue;

      perRule.set(rule.id, count + 1);
      seen.add(id);
      findings.push({
        id,
        line: i + 1,
        category: rule.id,
        label: rule.label,
        hint: rule.hint || "",
        sentence: line,
        evidence,
        why: hit.why,
        fix: hit.fix,
      });
    }
  }

  const byCategory = {};
  for (const rule of rules) byCategory[rule.id] = findings.filter((f) => f.category === rule.id).length;

  return {
    findings,
    byCategory,
    stats: {
      lines: seenLines,
      findings: findings.length,
      categoriesHit: Object.values(byCategory).filter(Boolean).length,
      rules: rules.filter((r) => r.enabled !== false).length,
    },
  };
}

/** 今天只改哪一处：按命中数最多的规则挑一条，其余进明天的清单。 */
export function suggestOne(result) {
  if (!result.findings.length) return null;
  const ids = [...new Set(result.findings.map((f) => f.category))];
  ids.sort((a, b) => (result.byCategory[b] || 0) - (result.byCategory[a] || 0));
  return result.findings.find((f) => f.category === ids[0]) || result.findings[0];
}

/** 渲染成 Markdown：先一句结论，再按规则分组，最后「今天改这一处」。 */
export function formatReport(result, { title = "语域巡检" } = {}) {
  if (!result.findings.length) {
    return `# ${title}\n\n这一类里没挑出句子。可能真的干净，也可能是判据没覆盖到——别急着下结论。\n`;
  }
  const one = suggestOne(result);
  const lines = [];
  lines.push(`# ${title}`);
  lines.push("");
  lines.push(
    `扫了 ${result.stats.lines} 条消息，挑出 ${result.stats.findings} 句，落在 ${result.stats.categoriesHit} 类里。` +
      `今天只改一处：**${one.label}**。`,
  );
  lines.push("");

  const seenLabels = new Set();
  for (const f of result.findings) {
    if (seenLabels.has(f.category)) continue;
    seenLabels.add(f.category);
    const hits = result.findings.filter((x) => x.category === f.category);
    lines.push(`## ${f.label}${f.hint ? `（${f.hint}）` : ""}`);
    lines.push("");
    for (const h of hits) {
      lines.push(`- 第 ${h.line} 行：「${h.evidence}」`);
      lines.push(`  - 为什么算：${h.why}`);
      lines.push(`  - 怎么改：${h.fix}`);
    }
    lines.push("");
  }

  lines.push("---");
  lines.push("");
  lines.push(`**今天改这一处**：第 ${one.line} 行「${one.evidence}」——${one.fix}`);
  lines.push("");
  lines.push("改完先别下结论：同一配置连跑三遍，差异稳定才算改对了。");
  return lines.join("\n") + "\n";
}
