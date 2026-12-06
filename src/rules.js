/**
 * 规则包：默认六类 + 用户自己的规则。
 *
 * 设计上的两条硬规矩：
 *  1. 每条规则必须有 `why`（为什么算）和 `fix`（怎么改）——只剩一个正则的规则，
 *     报告会退化成「第 3 行命中」，人看了也没法改。
 *  2. 内置规则**可以被停用、不能被删除**：删掉之后升级又会回来，用户会以为自己的裁决没生效。
 *     停用就是 `{"id":"aphorism","enabled":false}` 这一条。
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync } from "node:fs";
import { dirname } from "node:path";

const ID_RE = /^[a-z0-9][a-z0-9_-]{1,40}$/;
const ALLOWED_TARGETS = new Set(["line", "last"]);
const ALLOWED_KINDS = new Set(["regex", "bracket-count", "includes"]);

/** 内置六类。它们同时也是用户改规则时最好的样板。 */
export const DEFAULT_RULES = [
  {
    id: "dashboard",
    label: "复述结论",
    hint: "把自己的状态当指标播报",
    why: "把内在状态说成了一个形状或刻度，像在念仪表盘",
    fix: "删掉量词化的说法，只留倾向：想说空，就说空。",
    matchers: [
      { kind: "regex", target: "line", pattern: "(心里|胸口|心口|整个人|身上)[^，。！？\\n]{0,6}(空着|空了|空了一[块片]|堵着|发闷|发沉|凉了半截)" },
      { kind: "regex", target: "line", pattern: "(心里|胸口)[^，。！？\\n]{0,4}(空落落|空落)" },
    ],
  },
  {
    id: "explain",
    label: "解释自己",
    hint: "说完感受又附上原因或免责",
    why: "说完感受又追一句原因或免责，等于替对方做解释",
    fix: "删掉后半句的原因，只留感受。",
    matchers: [
      { kind: "regex", target: "line", pattern: "我(没有?|不)(生气|怪你|怨你|嫌你|讨厌你)[^。！？\\n]{0,8}(，|,)[^。！？\\n]{0,6}(就是|只是|不过)" },
      { kind: "regex", target: "line", pattern: "(^|[。！？…])[^。！？\\n]{0,6}(其实|说到底)我[^。！？\\n]{0,10}(也|就|只是)" },
    ],
  },
  {
    id: "broadcast",
    label: "接话播报",
    hint: "先评价对方这句话接得好不好",
    why: "先评价对方这句话接得好不好，再进内容——像客服确认收到",
    fix: "删掉评价的那半句，直接接内容。",
    matchers: [
      { kind: "regex", target: "line", pattern: "(这话|这句|这句话)[^。！？\\n]{0,6}(我)?(接住|接下)了" },
      { kind: "regex", target: "line", pattern: "我(听|看)?(明白|懂|知道)了[，,][^。！？\\n]{0,8}(你是说|你的意思|你想|你是想)" },
      { kind: "regex", target: "line", pattern: "你(说得|说的)(对|没错|是)[，,][^。！？\\n]{0,8}(你是|你的意思|你想)" },
    ],
  },
  {
    id: "parallel",
    label: "排比对称",
    hint: "三连、对偶、先否后正",
    why: "节奏太齐，人会说得更乱",
    fix: "留一半。三连改成一句，对偶只留后半句。",
    matchers: [
      {
        kind: "regex",
        target: "line",
        pattern: "不[想是要能][^，。！？\\n]{0,12}[，,][^。！？\\n]{0,4}不[想是要能][^，。！？\\n]{0,12}[，,][^。！？\\n]{0,4}也?不[想是要能]",
        why: "三连排比，节奏太齐，人会说得更乱",
      },
      {
        kind: "regex",
        target: "line",
        pattern: "不是[^。！？\\n]{1,18}[，,][^。！？\\n]{0,2}而是",
        why: "先否后正的对偶句式，像演讲稿",
      },
    ],
  },
  {
    id: "action",
    label: "动作过载",
    hint: "括号动作或句内旁白太多",
    why: "一句里好几个括号动作，读起来像剧本舞台提示",
    fix: "一个动作留一个括号，其余并进句子里。",
    matchers: [{ kind: "bracket-count", min: 2, maxAvg: 15 }],
  },
  {
    id: "aphorism",
    label: "金句收尾",
    hint: "最后一句升华、留白、拔高",
    why: "最后一句在升华/留白，不提供信息，只提供余味",
    fix: "删掉这一句。话停在上一句，反而更像没说完。",
    matchers: [
      { kind: "regex", target: "last", pattern: "^原来[^，。！？\\n]{2,10}[^啊吧呢嘛了]$" },
      { kind: "regex", target: "last", pattern: "[^。！？\\n]{2,20}(才是|才叫)[^。！？\\n]{2,12}$" },
      { kind: "regex", target: "last", pattern: "^[^。！？\\n]{2,24}(不止一条路|的答案)[。！？]?$" },
    ],
  },
];

export function defaultPack() {
  return { version: 1, rules: DEFAULT_RULES.map((r) => JSON.parse(JSON.stringify(r))) };
}

/** 校验一条规则；返回错误说明数组，空数组表示没问题。 */
export function validateRule(rule) {
  const problems = [];
  if (!rule || typeof rule !== "object") return ["规则必须是一个对象"];
  if (typeof rule.id !== "string" || !ID_RE.test(rule.id)) {
    problems.push("id 要是 2–41 位小写字母/数字/横线（例：aphorism、too-many-dashes）");
  }
  for (const key of ["label", "why", "fix"]) {
    if (typeof rule[key] !== "string" || rule[key].trim().length < 2) {
      problems.push(`${key} 要写清楚（至少 2 个字）——没有它，报告只剩「第 3 行命中」`);
    }
  }
  if (rule.hint !== undefined && typeof rule.hint !== "string") problems.push("hint 要是字符串");
  if (rule.enabled !== undefined && typeof rule.enabled !== "boolean") problems.push("enabled 要是 true/false");
  if (rule.matchers !== undefined) {
    if (!Array.isArray(rule.matchers) || rule.matchers.length === 0) {
      problems.push("matchers 至少一条");
    } else {
      rule.matchers.forEach((m, i) => {
        const at = `matchers[${i}]`;
        if (!m || typeof m !== "object") return problems.push(`${at} 要是对象`);
        if (!ALLOWED_KINDS.has(m.kind)) return problems.push(`${at}.kind 只能是 regex / bracket-count / includes`);
        if (m.target !== undefined && !ALLOWED_TARGETS.has(m.target)) {
          problems.push(`${at}.target 只能是 line（默认）或 last（只看最后一句）`);
        }
        if (m.kind === "regex") {
          if (typeof m.pattern !== "string" || !m.pattern.trim()) return problems.push(`${at}.pattern 不能为空`);
          try {
            new RegExp(m.pattern, m.flags || "");
          } catch (error) {
            return problems.push(`${at}.pattern 编译不了：${error.message}`);
          }
        }
        if (m.kind === "bracket-count") {
          if (!Number.isInteger(m.min) || m.min < 1) problems.push(`${at}.min 要是 ≥1 的整数`);
          if (m.maxAvg !== undefined && (!Number.isInteger(m.maxAvg) || m.maxAvg < 1)) {
            problems.push(`${at}.maxAvg 要是 ≥1 的整数`);
          }
        }
        if (m.kind === "includes" && (typeof m.text !== "string" || !m.text.trim())) {
          problems.push(`${at}.text 不能为空`);
        }
        if (m.why !== undefined && typeof m.why !== "string") problems.push(`${at}.why 要是字符串`);
        if (m.fix !== undefined && typeof m.fix !== "string") problems.push(`${at}.fix 要是字符串`);
      });
    }
  }
  return problems;
}

/**
 * 合并：内置在前，用户的规则在后。
 * 同 id 的用户规则覆盖内置（可以只写要改的那几个字段，比如只写 enabled:false 就是停用）。
 */
export function mergeRules(builtin = DEFAULT_RULES, user = []) {
  const overrides = new Map();
  const added = [];
  for (const rule of user) {
    if (!rule || typeof rule.id !== "string") continue;
    if (builtin.some((b) => b.id === rule.id)) overrides.set(rule.id, rule);
    else added.push(rule);
  }
  const merged = [];
  for (const base of builtin) {
    const patch = overrides.get(base.id);
    merged.push(patch ? { ...base, ...patch, builtin: true } : { ...base, builtin: true });
  }
  for (const rule of added) merged.push({ ...rule, builtin: false });
  return merged
    .filter((rule) => rule.enabled !== false)
    .map((rule) => ({ ...rule, matchers: rule.matchers || [] }))
    .filter((rule) => rule.matchers.length > 0);
}

export function upsertRule(pack, rule) {
  const next = normalizePack(pack);
  const at = next.rules.findIndex((r) => r.id === rule.id);
  if (at >= 0) next.rules[at] = { ...next.rules[at], ...rule };
  else next.rules.push(rule);
  return next;
}

export function removeRule(pack, id) {
  const next = normalizePack(pack);
  next.rules = next.rules.filter((r) => r.id !== id);
  return next;
}

/** 存盘的校验：允许「只写 id + enabled」这种补丁，完整规则才查 why/fix。 */
export function validateStoredRule(rule) {
  if (!rule || typeof rule !== "object") return ["规则必须是一个对象"];
  if (rule.matchers === undefined) {
    return typeof rule.id === "string" && ID_RE.test(rule.id) ? [] : ["补丁至少要有合法的 id"];
  }
  return validateRule(rule);
}

export function normalizePack(pack) {
  if (!pack || typeof pack !== "object" || !Array.isArray(pack.rules)) return { version: 1, rules: [] };
  return { version: pack.version || 1, rules: pack.rules.filter((r) => r && typeof r === "object") };
}

export function loadPack(path) {
  if (!path || !existsSync(path)) return { version: 1, rules: [] };
  let raw;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`规则文件读不了（${path}）：${error.message}`);
  }
  for (const rule of normalizePack(raw).rules) {
    const problems = validateStoredRule(rule);
    if (problems.length) {
      throw new Error(`规则 ${rule.id ?? "(没有 id)"} 有问题：${problems.join("；")}`);
    }
  }
  return normalizePack(raw);
}

export function savePack(path, pack) {
  const next = normalizePack(pack);
  for (const rule of next.rules) {
    const problems = validateStoredRule(rule);
    if (problems.length) throw new Error(`规则 ${rule.id ?? "(没有 id)"} 有问题：${problems.join("；")}`);
  }
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", "utf8");
  renameSync(tmp, path);
  return next;
}
