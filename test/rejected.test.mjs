import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { addRejected, removeRejected, pruneStore, rejectedIds, emptyStore } from "../src/rejected.js";
import { createPatrolTools } from "../src/tool.js";

const fake = (spec) => spec;

async function tempRulesPath() {
  const dir = await mkdtemp(join(tmpdir(), "patrol-rej-"));
  return join(dir, "rules.json");
}

test("否决：字符串和对象都收，重复的只留一条", () => {
  const now = 1_700_000_000_000;
  const { store, added } = addRejected(emptyStore(), ["a", { id: "b", label: "复述结论", excerpt: "我心里空着一块" }], { now });
  assert.equal(added, 2);
  assert.equal(store.items.length, 2);
  const again = addRejected(store, [{ id: "a", label: "补上类别" }], { now: now + 1000 });
  assert.equal(again.added, 0);
  assert.equal(again.store.items.length, 2);
  assert.equal(again.store.items.find((i) => i.id === "a").at, now, "保留第一次的时间");
  assert.equal(again.store.items.find((i) => i.id === "a").label, "补上类别");
});

test("否决：按天数剪掉旧的", () => {
  const now = 1_700_000_000_000;
  const store = { version: 1, items: [{ id: "old", at: now - 200 * 86400_000 }] };
  const added = addRejected(store, [{ id: "new", at: now }], { now });
  assert.deepEqual(added.store.items.map((i) => i.id), ["new"]);
  assert.equal(added.pruned, 1);
});

test("否决：超过条数上限时留最新的", () => {
  const now = 1_700_000_000_000;
  const items = [1, 2, 3].map((n) => ({ id: `i${n}`, at: now - (4 - n) * 1000 }));
  const pruned = pruneStore({ version: 1, items }, { now, maxItems: 2 });
  assert.deepEqual(pruned.items.map((i) => i.id), ["i2", "i3"]);
});

test("否决：撤销", () => {
  const { store } = addRejected(emptyStore(), ["a", "b"]);
  const { store: next, removed } = removeRejected(store, ["a"]);
  assert.equal(removed, 1);
  assert.deepEqual([...rejectedIds(next)], ["b"]);
});

test("闭环：否掉的句子下次扫描不再出现，撤销后又出现", async () => {
  const rulesPath = await tempRulesPath();
  const { tools } = createPatrolTools(fake, { rulesPath });
  const [scanTool, rulesTool] = tools;

  const first = await scanTool.execute({ source: "我心里空着一块" }, {});
  assert.equal(first.findings.length, 1);
  const id = first.findings[0].id;

  const rejected = await rulesTool.execute({ action: "reject", items: [{ id, label: "复述结论", excerpt: "我心里空着一块" }] });
  assert.match(rejected.text, /记下 1 条否决/);

  const second = await scanTool.execute({ source: "我心里空着一块" }, {});
  assert.equal(second.findings.length, 0, "否决过的句子不该再报");

  const listed = await rulesTool.execute({ action: "rejected" });
  assert.match(listed.text, /我心里空着一块/);
  assert.equal(listed.total, 1);

  await rulesTool.execute({ action: "unreject", ids: [id] });
  const third = await scanTool.execute({ source: "我心里空着一块" }, {});
  assert.equal(third.findings.length, 1, "撤销后应该重新报");
});

test("面板也会自动过滤否决库", async () => {
  const rulesPath = await tempRulesPath();
  const { tools } = createPatrolTools(fake, { rulesPath });
  const [scanTool, , panelTool] = tools;
  const first = await scanTool.execute({ source: "这话我接住了" }, {});
  await tools[1].execute({ action: "reject", ids: [first.findings[0].id] });

  const { readFile } = await import("node:fs/promises");
  const { dirname } = await import("node:path");
  const value = await panelTool.execute({ source: "这话我接住了", out: "p.html" }, { cwd: dirname(rulesPath) });
  const html = await readFile(value.path, "utf8");
  assert.equal((html.match(/type="checkbox"/g) || []).length, 0, "面板里也不该再出现");
});
