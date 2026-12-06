/** 文本小工具：切句、去说话人前缀、取指纹、数括号。 */

import { createHash } from "node:crypto";

/** 行首的说话人前缀：`她：`、`user:`、`A：` 之类。 */
export const SPEAKER_RE = /^\s*(?:她|他|你|我|助手|用户|assistant|user|A|B|甲|乙)\s*[：:]\s*/;

/** 句末切分，保留标点，方便取「最后一句」。 */
export const SENTENCE_RE = /[^。！？!?…\n]+[。！？!?…]*/g;

export function stripSpeaker(line) {
  return String(line ?? "").replace(SPEAKER_RE, "").trim();
}

export function sentences(text) {
  const out = [];
  const source = String(text ?? "");
  SENTENCE_RE.lastIndex = 0;
  let m;
  while ((m = SENTENCE_RE.exec(source)) !== null) {
    const s = m[0].trim();
    if (s) out.push(s);
  }
  return out;
}

export function lastSentence(text) {
  const list = sentences(text);
  return list.length ? list[list.length - 1] : "";
}

export function fingerprint(text) {
  const bare = String(text ?? "").replace(/[\s，。、！？…—·,.!?"'“”‘’（）()]/g, "");
  return createHash("sha1").update(bare).digest("hex").slice(0, 12);
}

export function bracketsIn(line) {
  const found = [];
  const re = /（[^）]*）|\([^)]*\)/g;
  let m;
  while ((m = re.exec(line)) !== null) found.push(m[0]);
  return found;
}

/** 证据扩到它所在的那整句——报告里要让人一眼看懂，不能截半句。 */
export function sentenceAround(line, fragment) {
  if (!fragment) return line;
  for (const s of sentences(line)) {
    if (s.includes(fragment)) return s.length <= 60 ? s : fragment;
  }
  return fragment.length <= 60 ? fragment : fragment.slice(0, 60) + "…";
}
