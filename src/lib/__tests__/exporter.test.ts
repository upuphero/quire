import { describe, expect, it } from "vitest";
import { exportWebNovelPlainText } from "@/lib/exporter";

describe("exportWebNovelPlainText web-novel publisher exporter", () => {
  it("strips frontmatter and Markdown markers while prepending two full-width spaces for Chinese", () => {
    const md = [
      "---",
      "id: c001",
      'title: "雨夜来客"',
      "---",
      "",
      "雨下得**很大**，敲打在*铁皮屋顶*上。",
      "",
      "林默合上旧笔记本。",
      "",
      "***",
      "",
      "> 远处传来钟声。",
    ].join("\n");

    const out = exportWebNovelPlainText(
      md,
      { paragraph_indent: "　　", blank_line_between_paragraphs: false },
      "zh"
    );

    expect(out).toBe(
      [
        "　　雨下得很大，敲打在铁皮屋顶上。",
        "　　林默合上旧笔记本。",
        "***",
        "　　远处传来钟声。",
      ].join("\n")
    );
  });

  it("supports blank lines between paragraphs and English non-indented output", () => {
    const md = "First **paragraph**.\n\nSecond *paragraph*.";
    const out = exportWebNovelPlainText(md, {}, "en");
    expect(out).toBe("First paragraph.\n\nSecond paragraph.");
  });
});
