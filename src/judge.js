/**
 * 模型精判（可选）：规则筛出来的候选，交给模型逐条判「这句真像人说的话吗」。
 *
 * 默认关闭。打开的方式有两种：
 *  - 配置里开：config.judge = { enabled: true, provider, model, maxCandidates }
 *  - 单次调用开：register_patrol { judge: true }
 *
 * 为什么它必须是可选的：规则那一遍零 token、零网络；加上这一遍就开始花钱了。
 * 真语料上 explain / broadcast 一条都抓不到，这个坑只有模型能补——但值不值得补，得由人决定。
 */

export const JUDGE_MAX_CANDIDATES = 12;

/** 给模型看的判据：只给类别和「什么样算」，不给正则——正则会把模型带偏。 */
export function buildJudgePrompt(candidates, rules = []) {
  const ruleLines = rules
    .filter((r) => r.enabled !== false && r.label)
    .map((r) => `- ${r.id}｜${r.label}${r.hint ? `：${r.hint}` : ""}`)
    .join("\n");
  const candLines = candidates
    .map((c) => `- ${c.id}｜${c.label}｜${String(c.evidence).slice(0, 80)}`)
    .join("\n");

  return `你在帮我做语域判断。下面是从一段对话里按表面特征筛出来的候选句，规则会误报，你要逐条判断：**它真的像不像人说的话**。

判据类别：
${ruleLines || "- （无）"}

候选：
${candLines}

判断标准（按这个来，别自己发明）：
- 像人说的话＝有信息、有具体对象、有情绪但不用解释自己；短、糙、跑题都算正常。
- 不像人：把自己的状态说成形状或刻度、说完感受再补原因、先评价对方这句话再接内容、三连/对偶的整齐节奏、括号动作堆成舞台提示、最后一句升华留白。
- 不确定就判 keep：宁可漏，不要误杀。误杀的代价比漏报大——漏一条明天还有机会，误杀会让她的说法被改掉。

只输出 JSON，不要解释、不要 Markdown 代码块：
{"verdicts":[{"id":"<候选 id>","keep":true,"reason":"不超过 12 个字"}]}
候选有几条就给几条，id 必须原样照抄。`;
}

/** 从模型回复里抠 JSON：容忍 ```json 包裹、前后废话、多余空白。 */
export function parseVerdicts(text, candidates = []) {
  const ids = new Set(candidates.map((c) => c.id));
  const raw = String(text ?? "");
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : raw;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("模型精判：回复里没有 JSON");
  let parsed;
  try {
    parsed = JSON.parse(body.slice(start, end + 1));
  } catch (error) {
    throw new Error(`模型精判：JSON 解析失败（${error.message}）`);
  }
  const list = Array.isArray(parsed?.verdicts) ? parsed.verdicts : [];
  const out = new Map();
  for (const item of list) {
    const id = String(item?.id ?? "").trim();
    if (!ids.has(id)) continue;
    out.set(id, { keep: item?.keep !== false, reason: String(item?.reason ?? "").slice(0, 40) });
  }
  return out;
}

/**
 * 造一个判官。`stream` 由宿主注入（DSH 里是 ctx.llm.stream），测试里可以是个假函数。
 * 没给 provider/model 就直接报错——默默退化成规则模式，比报错更糟。
 */
export function createLlmJudge({ stream, provider, model, maxCandidates = JUDGE_MAX_CANDIDATES, timeoutMs = 20000 }) {
  if (typeof stream !== "function") throw new Error("模型精判：没有可用的模型服务");
  if (!provider || !model) throw new Error("模型精判：要先在配置里写 judge.provider 和 judge.model");

  return async function judge(candidates, rules) {
    const picked = candidates.slice(0, maxCandidates);
    const prompt = buildJudgePrompt(picked, rules);
    let text = "";
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    try {
      const streamIt = stream({
        provider,
        model,
        signal: abort.signal,
        messages: [{ role: "user", content: [{ type: "text", text: prompt }] }],
      });
      for await (const chunk of streamIt) {
        if (chunk?.kind === "finish" && chunk?.failure) {
          throw new Error(`模型精判失败：${chunk.failure.code || chunk.failure.message || "unknown"}`);
        }
        if (typeof chunk?.text === "string") text += chunk.text;
        else if (typeof chunk?.delta === "string") text += chunk.delta;
      }
    } finally {
      clearTimeout(timer);
    }
    if (!text.trim()) throw new Error("模型精判：模型没有返回内容");
    return parseVerdicts(text, picked);
  };
}
