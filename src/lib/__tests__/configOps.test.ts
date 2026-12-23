import { describe, expect, it } from "vitest";
import {
  archiveChapterInConfigYaml,
  mergeCharacterCard,
  parseCharacterCard,
  parseForeshadowingYaml,
  parseNovelConfig,
  removeBannedPhraseYaml,
  reorderChapterInConfigYaml,
  restoreArchivedChapterInConfigYaml,
  upsertForeshadowItemYaml,
} from "@/lib/yamlMerge";

const SAMPLE_CONFIG = [
  'title: "星海遗迹"',
  'author: "Author"',
  'default_language: "zh"',
  "next_chapter_seq: 5 # 不可变章节递增计数器",
  "volumes:",
  '  - id: "vol01"',
  '    title: "第一卷"',
  "    chapters:",
  '      - "c001"',
  '      - "c002"',
  '      - "c003"',
  '  - id: "vol02"',
  '    title: "第二卷"',
  "    chapters:",
  '      - "c004"',
  "archived_chapters: []",
  "",
].join("\n");

describe("Phase 5 CST config reorder, soft-archive, character card, and foreshadow CRUD", () => {
  it("reorders chapters within a volume and across volumes while preserving comments", () => {
    const intra = reorderChapterInConfigYaml(SAMPLE_CONFIG, 0, "c003", 0, 0);
    expect(intra).toContain("# 不可变章节递增计数器");
    expect(parseNovelConfig(intra).volumes[0].chapters).toEqual(["c003", "c001", "c002"]);

    const cross = reorderChapterInConfigYaml(intra, 0, "c002", 1, 0);
    const parsed = parseNovelConfig(cross);
    expect(parsed.volumes[0].chapters).toEqual(["c003", "c001"]);
    expect(parsed.volumes[1].chapters).toEqual(["c002", "c004"]);
  });

  it("soft-archives a chapter and restores it without losing IDs or comments", () => {
    const archived = archiveChapterInConfigYaml(SAMPLE_CONFIG, 0, "c002");
    const parsedArch = parseNovelConfig(archived);
    expect(parsedArch.volumes[0].chapters).toEqual(["c001", "c003"]);
    expect(parsedArch.archived_chapters).toEqual(["c002"]);

    const restored = restoreArchivedChapterInConfigYaml(archived, "c002", 0);
    const parsedRestored = parseNovelConfig(restored);
    expect(parsedRestored.volumes[0].chapters).toEqual(["c001", "c003", "c002"]);
    expect(parsedRestored.archived_chapters).toEqual([]);
    expect(restored).toContain("# 不可变章节递增计数器");
  });

  it("losslessly parses and merges character card frontmatter and body", () => {
    const raw = [
      "---",
      "id: char_linmo # 主角ID",
      'name: "林默"',
      'aliases: ["阿默"]',
      "role: protagonist",
      "initial_state:",
      '  location: "观测站"',
      '  status: "隐居"',
      '  inventory: ["星图"]',
      "---",
      "",
      "## 性格",
      "沉默寡言。",
      "",
    ].join("\n");

    const parsed = parseCharacterCard(raw, "char_linmo");
    const updated = mergeCharacterCard(
      parsed.rawFrontmatter,
      {
        ...parsed.frontmatter,
        initial_state: {
          location: "观测站",
          status: "警觉",
          inventory: ["星图", "铜牌"],
        },
      },
      parsed.body
    );

    expect(updated).toContain("# 主角ID");
    const reparsed = parseCharacterCard(updated, "char_linmo");
    expect(reparsed.frontmatter.initial_state.inventory).toEqual(["星图", "铜牌"]);
    expect(reparsed.body.trim()).toBe("## 性格\n沉默寡言。");
  });

  it("upserts foreshadow items and removes banned phrases preserving YAML comments", () => {
    const existingFs = "# 伏笔清单\nitems: []\n";
    const added = upsertForeshadowItemYaml(existingFs, {
      id: "fs_c001_01",
      title: "裂纹铜牌",
      planted_chapter: "c001",
      target_chapter: "c010",
      status: "open",
      importance: "high",
      description: "测试",
      history: [],
    });
    expect(added).toContain("# 伏笔清单");
    expect(parseForeshadowingYaml(added).length).toBe(1);

    const updated = upsertForeshadowItemYaml(added, {
      id: "fs_c001_01",
      title: "裂纹铜牌",
      planted_chapter: "c001",
      target_chapter: "c010",
      status: "resolved",
      importance: "high",
      description: "已回收",
      history: [],
    });
    expect(parseForeshadowingYaml(updated)[0].status).toBe("resolved");

    const banned = '# 黑名单\nphrases:\n  - "嘴角勾起一抹"\n  - "空气仿佛凝固"\n';
    const removed = removeBannedPhraseYaml(banned, "嘴角勾起一抹");
    expect(removed.updatedYaml).toContain("# 黑名单");
    expect(removed.phrases).toEqual(["空气仿佛凝固"]);
  });
});
