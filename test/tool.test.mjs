import test from "node:test";
import assert from "node:assert/strict";
import { writeFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createPatrolTool, TOOL_NAME } from "../src/tool.js";

/** 假的 defineTool：只把 spec 原样收下，用来验证形状和 execute 行为。 */
function fakeDefineTool(spec) {
  return spec;
}

test("工具形状：名字、必填参数、有渲染", () => {
  const spec = createPatrolTool(fakeDefineTool);
  assert.equal(spec.name, TOOL_NAME);
  assert.deepEqual(spec.parameters.required, []);
  assert.equal(spec.parameters.properties.max_per_category.type, "integer");
  assert.equal(spec.parameters.properties.categories.type, "array");
  assert.equal(typeof spec.render, "function");
  assert.equal(typeof spec.presentCall, "function");
});

test("传原文：出报告", async () => {
  const spec = createPatrolTool(fakeDefineTool);
  const value = await spec.execute(
    { source: "我心里空着一块\n这话我接住了" },
    { cwd: process.cwd() },
  );
  assert.match(value.markdown, /今天只改一处/);
  assert.equal(value.findings.length, 2);
  assert.ok(value.one);
  const rendered = spec.render({}, value);
  assert.equal(rendered[0].type, "text");
  assert.match(rendered[0].text, /复述结论/);
});

test("传文件路径：读得到", async () => {
  const dir = await mkdtemp(join(tmpdir(), "patrol-"));
  const file = join(dir, "chat.txt");
  await writeFile(file, "她：原来活着不止一条路\n", "utf8");
  const spec = createPatrolTool(fakeDefineTool);
  const value = await spec.execute({ source: "chat.txt" }, { cwd: dir });
  assert.equal(value.findings.length, 1);
  assert.equal(value.findings[0].category, "aphorism");
});

test("文件不存在：报错说清楚", async () => {
  const spec = createPatrolTool(fakeDefineTool);
  await assert.rejects(
    () => spec.execute({ source: "nope.txt" }, { cwd: tmpdir() }),
    /找不到文件/,
  );
});

test("空 source：去工作区找，找不到就说清楚", async () => {
  // 显式指一个没有 inbox 的临时目录：不依赖本机真实的 $DSH_HOME，
  // 否则开发机上（或装过插件之后）那个工作区一旦存在，这条就假失败。
  const dir = await mkdtemp(join(tmpdir(), "patrol-nohome-"));
  const spec = createPatrolTool(fakeDefineTool, { rulesPath: join(dir, "rules.json") });
  await assert.rejects(() => spec.execute({ source: "  " }, { cwd: "/tmp" }), /工作区/);
});

test("分类过滤会传下去", async () => {
  const spec = createPatrolTool(fakeDefineTool);
  const value = await spec.execute(
    { source: "我心里空着一块\n这话我接住了", categories: ["broadcast"] },
    {},
  );
  assert.deepEqual(value.findings.map((f) => f.category), ["broadcast"]);
});
