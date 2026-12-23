import { describe, expect, it } from "vitest";
import type {
  ChapterSnapshot,
  CharacterCardFrontmatter,
  NovelConfig,
} from "@/lib/schemas";
import { reduceCharacterTimeline } from "@/lib/stateReducer";

const sampleCharacter: CharacterCardFrontmatter = {
  id: "char_linmo",
  name: "林默",
  aliases: ["阿默"],
  role: "protagonist",
  initial_state: {
    location: "北郊废弃观测站",
    status: "健康、隐居",
    inventory: ["旧星图笔记本"],
  },
};

const snapshots: Record<string, ChapterSnapshot> = {
  c001: {
    chapter_id: "c001",
    in_story_time: "第1夜",
    summary: "收下带裂缝的铜牌。",
    character_deltas: {
      char_linmo: {
        location: "北郊废弃观测站",
        status: "警觉",
        inventory_add: ["带裂缝的铜牌"],
        inventory_remove: [],
        goal_shift: "携铜牌撤离",
      },
    },
  },
  c002: {
    chapter_id: "c002",
    in_story_time: "第2夜",
    summary: "用铜牌换取隧道通行权。",
    character_deltas: {
      char_linmo: {
        location: "旧铁道隧道",
        status: "轻伤",
        inventory_add: ["通行证"],
        inventory_remove: ["带裂缝的铜牌"],
      },
    },
  },
};

describe("reduceCharacterTimeline vertical character evolution reducer", () => {
  it("accumulates location, status, and inventory deltas along novel.config.yaml order", () => {
    const config: NovelConfig = {
      title: "星海遗迹",
      author: "Author",
      default_language: "zh",
      next_chapter_seq: 3,
      export_preset: {
        paragraph_indent: "　　",
        blank_line_between_paragraphs: false,
      },
      volumes: [{ id: "vol01", title: "第一卷", chapters: ["c001", "c002"] }],
      archived_chapters: [],
    };

    const res = reduceCharacterTimeline(sampleCharacter, config, snapshots, {
      c001: "雨夜来客",
      c002: "隧道突围",
    });

    expect(res.totalConflicts).toBe(0);
    expect(res.steps.length).toBe(2);
    expect(res.steps[0].inventory).toEqual(["旧星图笔记本", "带裂缝的铜牌"]);
    expect(res.steps[0].inventoryAdded).toEqual(["带裂缝的铜牌"]);
    expect(res.steps[1].location).toBe("旧铁道隧道");
    expect(res.steps[1].inventory).toEqual(["旧星图笔记本", "通行证"]);
    expect(res.steps[1].inventoryRemoved).toEqual(["带裂缝的铜牌"]);
  });

  it("flags inventory conflicts when chapter reordering causes removing an unacquired item", () => {
    // Reorder c002 BEFORE c001: Linmo tries to remove the copper badge before obtaining it!
    const reorderedConfig: NovelConfig = {
      title: "星海遗迹",
      author: "Author",
      default_language: "zh",
      next_chapter_seq: 3,
      export_preset: {
        paragraph_indent: "　　",
        blank_line_between_paragraphs: false,
      },
      volumes: [{ id: "vol01", title: "第一卷", chapters: ["c002", "c001"] }],
      archived_chapters: [],
    };

    const res = reduceCharacterTimeline(sampleCharacter, reorderedConfig, snapshots, {
      c001: "雨夜来客",
      c002: "隧道突围",
    });

    expect(res.totalConflicts).toBe(1);
    expect(res.steps[0].chapterId).toBe("c002");
    expect(res.steps[0].inventoryConflicts).toEqual(["带裂缝的铜牌"]);
  });
});
