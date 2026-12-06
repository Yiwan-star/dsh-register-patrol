import test from "node:test";
import assert from "node:assert/strict";

import { scan, suggestOne, formatReport, stripSpeaker, sentences } from "../src/core.js";

const cases = [
  ["我心里空着一块", "dashboard"],
  ["我没生气，就是有点累", "explain"],
  ["这话我接住了", "broadcast"],
  ["不想闹，不想争，也不想再要什么", "parallel"],
  ["（把书放下）（走过去）（靠着你）", "action"],
  ["原来活着不止一条路", "aphorism"],
];

for (const [line, expected] of cases) {
  test(`命中：${line} → ${expected}`, () => {
    const result = scan(line);
    assert.ok(result.findings.length >= 1, "应当至少命中一条");
    assert.equal(result.findings[0].category, expected);
    assert.ok(result.findings[0].evidence.length > 0, "要给出原句里的证据");
  });
}

test("不误报：口语短句", () => {
  const result = scan("累呀……不过泡在水里就还好");
  assert.equal(result.findings.length, 0);
});

test("不误报：单个括号的场景描写", () => {
  const result = scan("（声音从浴室里飘过来，隔着走廊有点远）累呀……不过泡在水里就还好");
  assert.equal(result.findings.length, 0);
});

test("行首说话人会被去掉", () => {
  assert.equal(stripSpeaker("她：我心里空着一块"), "我心里空着一块");
  assert.equal(stripSpeaker("user: hello"), "hello");
  assert.equal(stripSpeaker("我说：我心里空着一块"), "我说：我心里空着一块");
});

test("同一句只报一次", () => {
  const result = scan("我心里空着一块\n我心里空着一块");
  assert.equal(result.findings.length, 1);
});

test("否决库里有的句子不再报", () => {
  const first = scan("我心里空着一块");
  const rejected = first.findings.map((f) => f.id);
  const second = scan("我心里空着一块", { rejected });
  assert.equal(second.findings.length, 0);
});

test("每类最多报三条", () => {
  const text = ["我心里空着一块", "胸口堵着", "心里空落落的", "整个人空了"].join("\n");
  const result = scan(text, { maxPerCategory: 3 });
  assert.equal(result.findings.filter((f) => f.category === "dashboard").length, 3);
});

test("只跑指定类", () => {
  const text = "我心里空着一块\n这话我接住了";
  const result = scan(text, { categories: ["broadcast"] });
  assert.deepEqual(result.findings.map((f) => f.category), ["broadcast"]);
});

test("今天只改一处：挑命中最多的那一类", () => {
  const text = ["我心里空着一块", "胸口堵着", "这话我接住了"].join("\n");
  const result = scan(text);
  assert.equal(suggestOne(result).category, "dashboard");
});

test("报告里有结论、分组和唯一的那一处", () => {
  const result = scan("我心里空着一块\n这话我接住了");
  const md = formatReport(result);
  assert.match(md, /今天只改一处/);
  assert.match(md, /复述结论/);
  assert.match(md, /接话播报/);
  assert.match(md, /连跑三遍/);
});

test("干净的时候不装作挑到了", () => {
  const result = scan("我回来了\n今天累不累");
  assert.equal(result.findings.length, 0);
  assert.match(formatReport(result), /别急着下结论/);
});

test("空输入不炸", () => {
  assert.equal(scan("").findings.length, 0);
  assert.equal(scan(null).findings.length, 0);
  assert.deepEqual(sentences(""), []);
});

test("句末切分保留标点", () => {
  assert.deepEqual(sentences("好的。走吧！"), ["好的。", "走吧！"]);
});

// —— 真语料校准（2026-12-06，某个长期对话项目最近 300 条）——
// 这三句原来的规则会误报，收紧后必须不再报。
test("误报回归：口语里的「不是A，就是B」不算排比", () => {
  const result = scan("（抬眼看他，声音放软）也不是不干，就是别按着我。");
  assert.equal(result.findings.filter((f) => f.category === "parallel").length, 0);
  const second = scan("不是暗号那张，是那张转身的小鲸鱼草稿，我还捏在手里没发出去。");
  assert.equal(second.findings.filter((f) => f.category === "parallel").length, 0);
});

test("排比仍要抓到「而是」", () => {
  const result = scan("不是你不重要，而是我不想说。");
  assert.equal(result.findings.filter((f) => f.category === "parallel").length, 1);
});

test("误报回归：两个长括号是场景描写，不是舞台提示", () => {
  const line = "（腰往前逃了半寸，被他的手按回来，腿抖得夹都夹不住）（脸偏过来喘，声音软下去）";
  const result = scan(line);
  assert.equal(result.findings.filter((f) => f.category === "action").length, 0);
});

test("动作过载仍要抓到短括号连发", () => {
  const result = scan("（把书放下）（走过去）（靠着你）");
  assert.equal(result.findings.filter((f) => f.category === "action").length, 1);
});

test("误报回归：口语里的「原来…」不是金句收尾", () => {
  for (const line of [
    "原来真的是尝啊",
    "原来卡在这儿，我还在想你怎么这么急",
    "原来这钱是想花在我身上，我本来还以为你就是想攒点钱",
  ]) {
    assert.equal(scan(line).findings.filter((f) => f.category === "aphorism").length, 0, line);
  }
});

test("mode:all 要求每条 matcher 都命中（回归）", () => {
  const rule = {
    id: "both",
    label: "两样都有",
    why: "要同时满足",
    fix: "改掉",
    mode: "all",
    matchers: [
      { kind: "regex", pattern: "因为" },
      { kind: "regex", pattern: "所以" },
    ],
  };
  assert.equal(scan("因为你来，所以我来了", { rules: [rule] }).findings.length, 1);
  assert.equal(scan("因为你来", { rules: [rule] }).findings.length, 0, "只满足一条不该报");
});

test("传空规则数组＝一条都不要，不退回默认六类（回归）", () => {
  const result = scan("我心里空着一块\n这话我接住了", { rules: [] });
  assert.equal(result.findings.length, 0);
});
