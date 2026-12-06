import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import { utimesSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { readInbox, jsonlToLines } from "../src/workspace.js";
import { createPatrolTools } from "../src/tool.js";

const fake = (spec) => spec;

test("jsonl：只要她说的，坏行跳过", () => {
  const lines = jsonlToLines(
    [
      '{"role":"user","text":"今天累不累"}',
      '{"role":"assistant","text":"我心里空着一块"}',
      "这不是 json",
      '{"role":"assistant","content":"这话我接住了"}',
    ].join("\n"),
  );
  assert.deepEqual(lines, ["我心里空着一块", "这话我接住了"]);
});

test("工作区：txt 和 jsonl 混着放也行", async () => {
  const dir = await mkdtemp(join(tmpdir(), "patrol-ws-"));
  await writeFile(join(dir, "a.txt"), "她：我心里空着一块\n", "utf8");
  await writeFile(join(dir, "b.jsonl"), '{"role":"assistant","text":"这话我接住了"}\n', "utf8");
  const inbox = readInbox(dir);
  assert.equal(inbox.files.length, 2);
  assert.match(inbox.text, /我心里空着一块/);
  assert.match(inbox.text, /这话我接住了/);
});

test("工作区：目录不存在 / 是空的，都要说清楚", async () => {
  assert.throws(() => readInbox(join(tmpdir(), "definitely-not-here-xyz")), /还没有建/);
  const empty = await mkdtemp(join(tmpdir(), "patrol-empty-"));
  assert.throws(() => readInbox(empty), /是空的/);
});

test("省略 source 就扫工作区", async () => {
  const root = await mkdtemp(join(tmpdir(), "patrol-ws2-"));
  const inbox = join(root, "inbox");
  await mkdir(inbox);
  await writeFile(join(inbox, "chat.txt"), "她：我心里空着一块\n", "utf8");
  const { tools } = createPatrolTools(fake, { rulesPath: join(root, "rules.json") });
  const value = await tools[0].execute({}, {});
  assert.equal(value.findings.length, 1);
  assert.match(value.markdown, /工作区/);
});

test("面板也能直接扫工作区", async () => {
  const root = await mkdtemp(join(tmpdir(), "patrol-ws3-"));
  const inbox = join(root, "inbox");
  await mkdir(inbox);
  await writeFile(join(inbox, "chat.txt"), "她：这话我接住了\n", "utf8");
  const { tools } = createPatrolTools(fake, { rulesPath: join(root, "rules.json") });
  const panel = tools.find((t) => t.name === "register_patrol_panel");
  const value = await panel.execute({ out: join(root, "p.html") }, {});
  assert.equal(value.findings, 1);
});

test("工作区：超过 4 MB 的文件整份跳过，不先读进内存", async () => {
  const dir = await mkdtemp(join(tmpdir(), "patrol-big-"));
  await writeFile(join(dir, "small.txt"), "她：我心里空着一块\n", "utf8");
  await writeFile(join(dir, "big.txt"), "a".repeat(5 * 1024 * 1024), "utf8");
  const inbox = readInbox(dir);
  assert.deepEqual(inbox.files, ["small.txt"]);
  assert.deepEqual(inbox.skipped, ["big.txt"]);
  assert.match(inbox.text, /我心里空着一块/);
});

test("工作区：预算不够时先保新的，老的被挤掉", async () => {
  const dir = await mkdtemp(join(tmpdir(), "patrol-budget-"));
  const old = join(dir, "old.txt");
  const fresh = join(dir, "new.txt");
  await writeFile(old, "a".repeat(3 * 1024 * 1024), "utf8");
  await writeFile(fresh, "b".repeat(3 * 1024 * 1024), "utf8");
  utimesSync(old, new Date(2026, 0, 1), new Date(2026, 0, 1));
  utimesSync(fresh, new Date(2026, 0, 2), new Date(2026, 0, 2));
  const inbox = readInbox(dir);
  assert.deepEqual(inbox.files, ["new.txt"]);
  assert.deepEqual(inbox.skipped, ["old.txt"]);
});

test("工作区：全都超限时说清楚，不是静默给个空报告", async () => {
  const dir = await mkdtemp(join(tmpdir(), "patrol-allbig-"));
  await writeFile(join(dir, "only.txt"), "a".repeat(5 * 1024 * 1024), "utf8");
  assert.throws(() => readInbox(dir), /4 MB/);
});
