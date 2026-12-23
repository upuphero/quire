import { describe, expect, it } from "vitest";
import { countBilingualWords } from "@/lib/wordCount";

describe("countBilingualWords dual-metric bilingual word counter", () => {
  it("counts Chinese hanzi, punctuation, symbols (～, ￥), and netChars accurately", () => {
    const text = "“不要相信钟楼……”林默低声道——￥100～";
    const stats = countBilingualWords(text);

    // 汉字：不 要 相 信 钟 楼 林 默 低 声 道 = 11
    expect(stats.hanzi).toBe(11);
    // 数字词组：100 = 1
    expect(stats.latinWords).toBe(1);
    // 标点与符号：“ ” … … — — ￥ ～ = 8
    expect(stats.punctuation).toBe(8);
    expect(stats.coreTotal).toBe(12);
    // 含标点非空总字符数：11汉字 + 3数字字符 + 8标点符号 = 22
    expect(stats.netChars).toBe(22);
  });

  it("counts English words, contractions, and hyphenated words without corrupting underscores", () => {
    const text = "Don't trust the well-known clock_tower in sector 7.";
    const stats = countBilingualWords(text);

    expect(stats.hanzi).toBe(0);
    // Don't, trust, the, well-known, clock, tower, in, sector, 7 -> 9
    expect(stats.latinWords).toBe(9);
    expect(stats.coreTotal).toBe(9);
  });

  it("strips Markdown syntax without inflating word counts", () => {
    const md = [
      "## 雨夜来客",
      "",
      "> **不要**相信*钟楼*。",
      "",
      "***",
    ].join("\n");

    const stats = countBilingualWords(md);
    // 雨夜来客(4) + 不要相信钟楼(6) = 10 汉字，句号(1)
    expect(stats.hanzi).toBe(10);
    expect(stats.punctuation).toBe(1);
    expect(stats.coreTotal).toBe(10);
    expect(stats.netChars).toBe(11);
  });

  it("handles CJK Extension B rare characters properly as single Unicode code points", () => {
    // 𠀀 is U+20000 (surrogate pair in UTF-16)
    const stats = countBilingualWords("𠀀字。");
    expect(stats.hanzi).toBe(2);
    expect(stats.netChars).toBe(3);
  });
});
