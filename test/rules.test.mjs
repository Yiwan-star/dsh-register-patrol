import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DEFAULT_RULES,
  mergeRules,
  validateRule,
  savePack,
  loadPack,
  upsertRule,
  removeRule,
} from "../src/rules.js";
import { scan } from "../src/core.js";
import { createPatrolTools, createPatrolTool } from "../src/tool.js";

const fake = (spec) => spec;

async function tempRulesPath() {
  const dir = await mkdtemp(join(tmpdir(), "patrol-rules-"));
  return join(dir, "rules.json");
}

test("合法规则：通过", () => {
  const problems = validateRule({
    id: "because-chain",
    label: "因果连词",
    why: "一句里两个因为，像在写说明文",
    fix: "删掉前一个因为。",
    matchers: [{ kind: "regex", pattern: "因为.*因为" }],
  });
  assert.deepEqual(problems, []);
});

test("不合法规则：说清楚哪里不对", () => {
  assert.match(validateRule({ id: "X", label: "a", why: "b", fix: "c", matchers: [] }).join(""), /id/);
  assert.match(validateRule({ id: "ok-1", label: "名", fix: "c", matchers: [{ kind: "regex", pattern: "x" }] }).join(""), /why/);
  assert.match(
    validateRule({ id: "ok-2", label: "名", why: "原因", fix: "改法", matchers: [{ kind: "regex", pattern: "([", }] }).join(""),
    /编译不了/,
  );
  assert.match(validateRule({ id: "ok-3", label: "名", why: "原因", fix: "改法", matchers: [] }).join(""), /至少一条/);
  assert.match(
    validateRule({ id: "ok-4", label: "名", why: "原因", fix: "改法", matchers: [{ kind: "nope" }] }).join(""),
    /kind/,
  );
});

test("停用内置规则：报告里不再出现，但定义还在", () => {
  const rules = mergeRules(DEFAULT_RULES, [{ id: "aphorism", enabled: false }]);
  assert.equal(rules.some((r) => r.id === "aphorism"), false);
  const result = scan("原来活着不止一条路", { rules });
  assert.equal(result.findings.length, 0);
});

test("覆写内置规则：只写要改的字段", () => {
  const rules = mergeRules(DEFAULT_RULES, [{ id: "aphorism", label: "拔高收尾" }]);
  const hit = rules.find((r) => r.id === "aphorism");
  assert.equal(hit.label, "拔高收尾");
  assert.ok(hit.matchers.length >= 1);
  assert.equal(hit.builtin, true);
});

test("新增规则：排在后面，能命中", () => {
  const custom = {
    id: "because-chain",
    label: "因果连词",
    why: "一句里两个因为，像在写说明文",
    fix: "删掉前一个因为。",
    matchers: [{ kind: "regex", pattern: "因为.*因为" }],
  };
  const rules = mergeRules(DEFAULT_RULES, [custom]);
  assert.equal(rules[rules.length - 1].id, "because-chain");
  const result = scan("因为你要来，因为我想你", { rules });
  assert.equal(result.findings[0].category, "because-chain");
});

test("三种 matcher 都能用", () => {
  const rules = mergeRules(DEFAULT_RULES, [
    {
      id: "brackets-4",
      label: "括号太多",
      why: "四个以上",
      fix: "少写点",
      matchers: [{ kind: "bracket-count", min: 4 }],
    },
    {
      id: "says-um",
      label: "口头禅",
      why: "嗯开头",
      fix: "删掉嗯",
      matchers: [{ kind: "includes", text: "嗯……" }],
    },
  ]);
  assert.equal(scan("（a）（b）（c）（d）", { rules, categories: ["brackets-4"] }).findings[0]?.category, "brackets-4");
  assert.equal(scan("嗯……我不知道", { rules, categories: ["says-um"] }).findings[0]?.category, "says-um");
});

test("存盘再读回来一致；坏文件读的时候直接报错", async () => {
  const path = await tempRulesPath();
  const custom = {
    id: "because-chain",
    label: "因果连词",
    why: "两个因为",
    fix: "删一个",
    matchers: [{ kind: "regex", pattern: "因为.*因为" }],
  };
  savePack(path, { version: 1, rules: [custom] });
  const back = loadPack(path);
  assert.equal(back.rules[0].id, "because-chain");
  assert.match(await readFile(path, "utf8"), /because-chain/);

  const bad = await tempRulesPath();
  savePack(bad, { version: 1, rules: [] });
  const { writeFile } = await import("node:fs/promises");
  await writeFile(bad, JSON.stringify({ rules: [{ id: "x" }] }), "utf8");
  assert.throws(() => loadPack(bad), /有问题/);
});

test("upsert / remove 都不改原对象", () => {
  const pack = { version: 1, rules: [{ id: "a", label: "A", why: "w", fix: "f", matchers: [{ kind: "regex", pattern: "x" }] }] };
  const next = upsertRule(pack, { id: "b", label: "B", why: "w", fix: "f", matchers: [{ kind: "regex", pattern: "y" }] });
  assert.equal(pack.rules.length, 1);
  assert.equal(next.rules.length, 2);
  const smaller = removeRule(next, "a");
  assert.deepEqual(smaller.rules.map((r) => r.id), ["b"]);
});

test("工具：加一条规则，随后扫描就用它", async () => {
  const path = await tempRulesPath();
  const { tools } = createPatrolTools(fake, { rulesPath: path });
  const [scanTool, rulesTool] = tools;

  await rulesTool.execute({
    action: "add",
    rule: {
      id: "because-chain",
      label: "因果连词",
      why: "一句里两个因为",
      fix: "删掉前一个。",
      matchers: [{ kind: "regex", pattern: "因为.*因为" }],
    },
  });

  const value = await scanTool.execute({ source: "因为你要来，因为我想你" }, {});
  assert.equal(value.findings[0].category, "because-chain");
  assert.match(value.markdown, /因果连词/);
});

test("工具：停用内置规则后报告干净", async () => {
  const path = await tempRulesPath();
  const { tools } = createPatrolTools(fake, { rulesPath: path });
  const [scanTool, rulesTool] = tools;
  await rulesTool.execute({ action: "disable", id: "aphorism" });
  const value = await scanTool.execute({ source: "原来活着不止一条路" }, {});
  assert.equal(value.findings.length, 0);
});

test("工具：内置规则删不掉，只能停用", async () => {
  const path = await tempRulesPath();
  const { tools } = createPatrolTools(fake, { rulesPath: path });
  const rulesTool = tools[1];
  await assert.rejects(() => rulesTool.execute({ action: "remove", id: "aphorism" }), /内置规则/);
});

test("工具：reset 撤掉自定义改动，内置恢复", async () => {
  const path = await tempRulesPath();
  const { tools } = createPatrolTools(fake, { rulesPath: path });
  const [scanTool, rulesTool] = tools;
  await rulesTool.execute({ action: "disable", id: "aphorism" });
  await rulesTool.execute({ action: "reset", id: "aphorism" });
  const value = await scanTool.execute({ source: "原来活着不止一条路" }, {});
  assert.equal(value.findings.length, 1);
});

test("工具：list 会说明哪些是内置", async () => {
  const path = await tempRulesPath();
  const { tools } = createPatrolTools(fake, { rulesPath: path });
  const value = await tools[1].execute({ action: "list" });
  assert.match(value.text, /内置六类可以停用/);
  assert.equal(value.rules.length, 6);
});

test("旧入口 createPatrolTool 还能用", async () => {
  const path = await tempRulesPath();
  const tool = createPatrolTool(fake, { rulesPath: path });
  const value = await tool.execute({ source: "这话我接住了" }, {});
  assert.equal(value.findings[0].category, "broadcast");
});

test("规则文件坏了：报错要带路径，不是裸的 JSON 错", async () => {
  const path = await tempRulesPath();
  const { writeFile } = await import("node:fs/promises");
  await writeFile(path, "{ 这不是 json", "utf8");
  assert.throws(() => loadPack(path), /规则文件读不了.*rules\.json/);
});
