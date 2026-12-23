import { describe, expect, it } from "vitest";
import {
  appendChapterToConfigYaml,
  mergeFrontmatterAndBody,
  parseChapterDocument,
  parseNovelConfig,
  splitFrontmatter,
} from "@/lib/yamlMerge";

describe("yamlMerge CST lossless frontmatter and config updates", () => {
  it("preserves YAML comments, key order, and custom fields when updating frontmatter", () => {
    const original = [
      "---",
      "id: c001 # 不可变章节 ID",
      'title: "雨夜来客"',
      "status: draft # outline | draft | revising | final",
      "pov: char_linmo",
      "custom_tag: noir",
      "---",
      "",
      "雨下得很大，敲打在锈迹斑斑的铁皮屋顶上。",
      "",
      "林默合上手里的旧笔记本，抬头看向门外。",
      "",
    ].join("\n");

    const split = splitFrontmatter(original);
    const updated = mergeFrontmatterAndBody(
      split.rawFrontmatter,
      { title: "雨夜来客（修）", status: "revising" },
      split.body
    );

    expect(updated).toContain("# 不可变章节 ID");
    expect(updated).toContain("custom_tag: noir");
    expect(updated).toContain("status: revising");
    expect(updated).toContain("雨下得很大，敲打在锈迹斑斑的铁皮屋顶上。");

    const reparsed = parseChapterDocument(updated, "c001");
    expect(reparsed.frontmatter.title).toBe("雨夜来客（修）");
    expect(reparsed.frontmatter.status).toBe("revising");
    expect(reparsed.body.trim()).toBe(split.body.trim());
  });

  it("appends a new chapter ID to novel.config.yaml while preserving comments", () => {
    const configYaml = [
      'title: "星海遗迹"',
      'author: "Author"',
      'default_language: "zh" # zh | en',
      "next_chapter_seq: 3 # 递增分配不可变 ID",
      "volumes:",
      '  - id: "vol01"',
      '    title: "第一卷：启程"',
      "    chapters:",
      '      - "c001"',
      '      - "c002"',
      "archived_chapters: []",
      "",
    ].join("\n");

    const { updatedYaml, newChapterId, nextSeq } = appendChapterToConfigYaml(
      configYaml,
      0
    );

    expect(newChapterId).toBe("c003");
    expect(nextSeq).toBe(4);
    expect(updatedYaml).toContain("# 递增分配不可变 ID");

    const parsed = parseNovelConfig(updatedYaml);
    expect(parsed.next_chapter_seq).toBe(4);
    expect(parsed.volumes[0].chapters).toEqual(["c001", "c002", "c003"]);
  });
});
