import { describe, expect, it } from "vitest";
import { computeForeshadowAlerts } from "@/lib/foreshadowUtils";
import type { ForeshadowItem, NovelConfig } from "@/lib/schemas";

describe("computeForeshadowAlerts index-distance calculation", () => {
  it("computes urgency strictly by novel.config.yaml chapter array index, never ID numbers", () => {
    // Notice c099 is inserted right after c001, before c002
    const config: NovelConfig = {
      title: "测试",
      author: "Author",
      default_language: "zh",
      next_chapter_seq: 100,
      export_preset: {
        paragraph_indent: "　　",
        blank_line_between_paragraphs: false,
      },
      volumes: [
        {
          id: "vol01",
          title: "第一卷",
          chapters: ["c001", "c099", "c002", "c003"],
        },
      ],
      archived_chapters: [],
    };

    const items: ForeshadowItem[] = [
      {
        id: "fs_c001_01",
        title: "目标 c099（紧邻 c001 后一章）",
        planted_chapter: "c001",
        target_chapter: "c099",
        status: "open",
        importance: "high",
        description: "",
        history: [],
      },
      {
        id: "fs_c001_02",
        title: "已回收伏笔应过滤",
        planted_chapter: "c001",
        target_chapter: "c001",
        status: "resolved",
        importance: "low",
        description: "",
        history: [],
      },
    ];

    const alertsAtC001 = computeForeshadowAlerts(items, config, "c001", 2);
    expect(alertsAtC001.length).toBe(1);
    expect(alertsAtC001[0].distance).toBe(1);
    expect(alertsAtC001[0].urgency).toBe("upcoming");

    const alertsAtC099 = computeForeshadowAlerts(items, config, "c099", 2);
    expect(alertsAtC099[0].distance).toBe(0);
    expect(alertsAtC099[0].urgency).toBe("due");

    const alertsAtC002 = computeForeshadowAlerts(items, config, "c002", 2);
    expect(alertsAtC002[0].distance).toBe(-1);
    expect(alertsAtC002[0].urgency).toBe("overdue");
  });
});
