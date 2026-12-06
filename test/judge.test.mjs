import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildJudgePrompt, parseVerdicts, createLlmJudge } from "../src/judge.js";
import { DEFAULT_RULES } from "../src/rules.js";
import { createPatrolTools } from "../src/tool.js";

const fake = (spec) => spec;

const cands = [
  { id: "aaa", label: "复述结论", evidence: "我心里空着一块" },
  { id: "bbb", label: "排比对称", evidence: "也不是不干，就是别按着我" },
];

test("判词：带上候选和判据，不许把正则塞进去", () => {
  const prompt = buildJudgePrompt(cands, DEFAULT_RULES);
  assert.match(prompt, /aaa/);
  assert.match(prompt, /也不是不干/);
  assert.match(prompt, /复述结论/);
  assert.equal(prompt.includes("[^，。"), false, "不该把正则给模型看");
  assert.match(prompt, /不确定就判 keep/);
});

test("解析：容忍代码块和前后废话", () => {
  const text = '好的，结果如下：\n```json\n{"verdicts":[{"id":"aaa","keep":false,"reason":"像念仪表盘"},{"id":"bbb","keep":true}]}\n```';
  const map = parseVerdicts(text, cands);
  assert.equal(map.get("aaa").keep, false);
  assert.equal(map.get("aaa").reason, "像念仪表盘");
  assert.equal(map.get("bbb").keep, true);
});

test("解析：不认识的 id 丢掉，缺的当作保留", () => {
  const map = parseVerdicts('{"verdicts":[{"id":"zzz","keep":false},{"id":"aaa","keep":false}]}', cands);
  assert.equal(map.has("zzz"), false);
  assert.equal(map.has("bbb"), false, "没判的就不在表里，调用方按保留处理");
});

test("解析：没有 JSON 就报错", () => {
  assert.throws(() => parseVerdicts("我觉得都还行", cands), /没有 JSON/);
});

test("判官：串流拼文本，拿到结论", async () => {
  const judge = createLlmJudge({
    provider: "p",
    model: "m",
    stream: async function* () {
      yield { kind: "text-delta", text: '{"verdicts":[{"id":"aaa",' };
      yield { kind: "text-delta", text: '"keep":false,"reason":"念仪表盘"}]}' };
      yield { kind: "finish" };
    },
  });
  const map = await judge(cands, DEFAULT_RULES);
  assert.equal(map.get("aaa").keep, false);
});

test("判官：流里报错要抛出来", async () => {
  const judge = createLlmJudge({
    provider: "p",
    model: "m",
    stream: async function* () {
      yield { kind: "finish", failure: { code: "QUOTA" } };
    },
  });
  await assert.rejects(() => judge(cands, DEFAULT_RULES), /QUOTA/);
});

test("判官：没给 provider/model 就当场报错", () => {
  assert.throws(() => createLlmJudge({ stream: () => {} }), /provider/);
});

test("集成：judge:true 时按模型结论过滤，并记进否决库", async () => {
  const rulesPath = join(await mkdtemp(join(tmpdir(), "patrol-judge-")), "rules.json");
  const judge = async (candidates) => new Map([[candidates[0].id, { keep: false, reason: "念仪表盘" }]]);
  const { tools } = createPatrolTools(fake, { rulesPath, judge });
  const [scanTool, rulesTool] = tools;

  const value = await scanTool.execute({ source: "我心里空着一块\n这话我接住了", judge: true }, {});
  assert.equal(value.findings.length, 1, "被否掉一条");
  assert.match(value.markdown, /模型精判：2 条候选，留下 1 条，否掉 1 条/);

  const listed = await rulesTool.execute({ action: "rejected" });
  assert.match(listed.text, /判官：念仪表盘/);
});

test("集成：精判失败不拖垮这一轮", async () => {
  const rulesPath = join(await mkdtemp(join(tmpdir(), "patrol-judge2-")), "rules.json");
  const judge = async () => {
    throw new Error("网络炸了");
  };
  const { tools } = createPatrolTools(fake, { rulesPath, judge });
  const value = await tools[0].execute({ source: "我心里空着一块", judge: true }, {});
  assert.equal(value.findings.length, 1);
  assert.match(value.markdown, /模型精判失败（网络炸了）/);
});

test("集成：没接判官时传 judge:true 要明确报错", async () => {
  const rulesPath = join(await mkdtemp(join(tmpdir(), "patrol-judge3-")), "rules.json");
  const { tools } = createPatrolTools(fake, { rulesPath });
  await assert.rejects(() => tools[0].execute({ source: "我心里空着一块", judge: true }, {}), /没开/);
});

test("免粘贴：直接读面板导出的 JSON 文件", async () => {
  const dir = await mkdtemp(join(tmpdir(), "patrol-import-"));
  const rulesPath = join(dir, "rules.json");
  const { tools } = createPatrolTools(fake, { rulesPath });
  const [scanTool, rulesTool] = tools;

  const first = await scanTool.execute({ source: "这话我接住了" }, {});
  const file = join(dir, "patrol-rejected.json");
  await writeFile(file, JSON.stringify({ rejected: [{ id: first.findings[0].id, label: "接话播报", excerpt: "这话我接住了" }] }), "utf8");

  const rejected = await rulesTool.execute({ action: "reject", items_file: file }, { cwd: dir });
  assert.match(rejected.text, /记下 1 条否决/);

  const second = await scanTool.execute({ source: "这话我接住了" }, {});
  assert.equal(second.findings.length, 0);
});

test("免粘贴：文件里是裸数组也认", async () => {
  const dir = await mkdtemp(join(tmpdir(), "patrol-import2-"));
  const { tools } = createPatrolTools(fake, { rulesPath: join(dir, "rules.json") });
  const first = await tools[0].execute({ source: "我心里空着一块" }, {});
  const file = join(dir, "r.json");
  await writeFile(file, JSON.stringify([{ id: first.findings[0].id }]), "utf8");
  const rejected = await tools[1].execute({ action: "reject", items_file: file }, { cwd: dir });
  assert.match(rejected.text, /记下 1 条否决/);
});
