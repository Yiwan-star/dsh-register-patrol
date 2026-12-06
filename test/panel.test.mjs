import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { renderHtml } from "../src/panel.js";
import { scan } from "../src/core.js";
import { createPatrolTools } from "../src/tool.js";

const fake = (spec) => spec;

async function tempPath(name = "rules.json") {
  const dir = await mkdtemp(join(tmpdir(), "patrol-panel-"));
  return { dir, path: join(dir, name) };
}

test("面板：句子会被转义，不会把 HTML 注进来", () => {
  const evil = {
    findings: [
      {
        id: "abc123",
        line: 1,
        category: "dashboard",
        label: "复述结论",
        hint: "",
        sentence: "x",
        evidence: "<img src=x onerror=alert(1)>",
        why: "为什么",
        fix: "怎么改",
      },
    ],
    stats: { lines: 1, findings: 1, categoriesHit: 1 },
  };
  const html = renderHtml(evil);
  assert.equal(html.includes("<img src=x onerror=alert(1)>"), false);
  assert.match(html, /&lt;img src=x/);
});

test("面板：有勾选框和 id，一份文件能直接用", () => {
  const result = scan("我心里空着一块\n这话我接住了");
  const html = renderHtml(result, { title: "测试" });
  assert.equal((html.match(/type="checkbox"/g) || []).length, 2);
  assert.match(html, /data-id="/);
  assert.match(html, /复制否决清单/);
  assert.match(html, /rejected/);
  assert.equal(html.includes("http://"), false, "不能有外部请求");
  assert.equal(html.includes("https://"), false, "不能有外部请求");
});

test("面板：干净的时候不假装挑到了", () => {
  const html = renderHtml(scan("我回来了"));
  assert.match(html, /别急着下结论/);
  assert.equal((html.match(/type="checkbox"/g) || []).length, 0);
});

test("面板工具：写出文件，内容能用", async () => {
  const { dir, path } = await tempPath();
  const { tools } = createPatrolTools(fake, { rulesPath: path });
  const panel = tools.find((t) => t.name === "register_patrol_panel");
  const value = await panel.execute({ source: "我心里空着一块", out: "report.html" }, { cwd: dir });
  assert.equal(value.findings, 1);
  const html = await readFile(value.path, "utf8");
  assert.match(html, /<!doctype html>/);
  assert.match(html, /复述结论/);
});

test("面板：生成时间用本地时间，不是 UTC（回归）", async () => {
  const { localStamp } = await import("../src/panel.js");
  assert.equal(localStamp(new Date(2026, 11, 6, 11, 35)), "2026-12-06 11:35");
  const html = renderHtml(scan("我心里空着一块"));
  assert.match(html, /生成于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
});
