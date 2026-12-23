import { getSchema } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { createNovelExtensions } from "@/components/editor/novelExtensions";
import {
  parseNovelMarkdown,
  serializeNovelMarkdown,
} from "@/lib/markdownSerializer";

const schema = getSchema(createNovelExtensions());

function roundTrip(input: string): string {
  const doc = parseNovelMarkdown(schema, input);
  return serializeNovelMarkdown(doc);
}

describe("Novel Markdown round-trip serializer", () => {
  it("preserves Chinese punctuation with zero backslash escaping and keeps blank lines", () => {
    const sample = [
      "“不要相信钟楼……”陌生人咳出一口血——他的手指死死扣住铜牌边缘。",
      "",
      "‘三年前的信号塔，真的只是磁暴？’林默没有退后，反而向前半步。",
      "",
      "窗外远处，《第七避难所宵禁令》的广播声在雨幕中拉长～",
    ].join("\n");

    const output = roundTrip(sample);
    expect(output).toBe(sample);
    expect(output).not.toContain("\\");
  });

  it("never misparses dialogue starting with '1. ' or '- ' as lists and never escapes them", () => {
    const sample = [
      "1. 先找出口，不要在正门停留。",
      "",
      "- 喂！你站住！",
      "",
      "204. 这是观测站最后的编号。",
    ].join("\n");

    const doc = parseNovelMarkdown(schema, sample);
    // Every top-level child must remain a plain paragraph node
    for (let i = 0; i < doc.childCount; i++) {
      expect(doc.child(i).type.name).toBe("paragraph");
    }

    const output = roundTrip(sample);
    expect(output).toBe(sample);
    expect(output).not.toContain("\\.");
    expect(output).not.toContain("\\-");
  });

  it("preserves restricted novel formatting nodes (H2, H3, bold, italic, blockquote, ***)", () => {
    const sample = [
      "## 第一节 雨夜来客",
      "",
      "他听见了**极轻**的脚步声，像*某种金属*擦过地面。",
      "",
      "> 观测日志 041：旧频段在零点出现规律脉冲。",
      "",
      "***",
      "",
      "### 尾声",
      "",
      "探照灯扫过山脊。",
    ].join("\n");

    const output = roundTrip(sample);
    expect(output).toBe(sample);
  });

  it("normalizes CRLF and handles empty markdown safely", () => {
    const crlf = "第一段。\r\n\r\n第二段。";
    expect(roundTrip(crlf)).toBe("第一段。\n\n第二段。");
    expect(roundTrip("")).toBe("");
  });
});
