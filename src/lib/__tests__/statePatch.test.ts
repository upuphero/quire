import { describe, expect, it } from "vitest";
import {
  appendBannedPhraseYaml,
  applyStatePatchToVaultDocs,
  parseForeshadowingYaml,
  parseProposalContent,
} from "@/lib/yamlMerge";

describe("state_patch CST merge and banned-phrase append", () => {
  it("merges foreshadowing updates and additions losslessly while preserving YAML comments", () => {
    const existingForeshadow = [
      "# 全局伏笔表注释",
      "items:",
      "  - id: fs_c001_01 # 铜牌伏笔",
      '    title: "带裂缝的铜牌"',
      "    planted_chapter: c001",
      "    target_chapter: c012",
      "    status: open",
      "    importance: high",
      '    description: "陌生人交出的铜牌"',
      "    history:",
      "      - chapter_id: c001",
      '        note: "雨夜交出"',
      "",
    ].join("\n");

    const patchRaw = [
      "target_chapter: c002",
      "type: state_patch",
      'agent: "archivist"',
      'summary: "更新铜牌状态并新增钟楼伏笔"',
      'created_at: "2026-12-23T10:00:00Z"',
      "status: pending",
      "snapshot:",
      "  chapter_id: c002",
      '  in_story_time: "新历 204 年 10 月 15 日 01:00"',
      '  summary: "林默突围并发现铜牌暗纹。"',
      "  character_deltas:",
      "    char_linmo:",
      '      location: "旧铁道隧道"',
      '      status: "潜逃中"',
      '      inventory_add: ["旧地图"]',
      "      inventory_remove: []",
      "foreshadowing:",
      "  add:",
      "    - id: fs_c002_01",
      '      title: "不要相信钟楼"',
      "      planted_chapter: c002",
      "      target_chapter: c010",
      "      status: open",
      "      importance: high",
      '      description: "陌生人留下的警告"',
      "      history: []",
      "  update:",
      "    - id: fs_c001_01",
      "      status: hinted",
      '      note: "林默在火光下辨认出徽记"',
      "",
    ].join("\n");

    const proposal = parseProposalContent(
      "proposals/c002_state_patch_20261223_100000.yaml",
      patchRaw
    );
    const result = applyStatePatchToVaultDocs(proposal, existingForeshadow);

    expect(result.snapshotRelPath).toBe("state/snapshots/c002.yaml");
    expect(result.foreshadowingChanged).toBe(true);
    expect(result.updatedForeshadowingYaml).toContain("# 全局伏笔表注释");
    expect(result.updatedForeshadowingYaml).toContain("# 铜牌伏笔");

    const items = parseForeshadowingYaml(result.updatedForeshadowingYaml);
    expect(items.length).toBe(2);
    expect(items[0].status).toBe("hinted");
    expect(items[0].history.length).toBe(2);
    expect(items[1].id).toBe("fs_c002_01");
  });

  it("appends a new banned phrase while preserving comments and skipping duplicates", () => {
    const raw = "# AI 套话黑名单\nphrases:\n  - \"嘴角勾起一抹\"\n";
    const first = appendBannedPhraseYaml(raw, "瞳孔骤然一缩");
    expect(first.added).toBe(true);
    expect(first.updatedYaml).toContain("# AI 套话黑名单");
    expect(first.phrases).toEqual(["嘴角勾起一抹", "瞳孔骤然一缩"]);

    const dup = appendBannedPhraseYaml(first.updatedYaml, "瞳孔骤然一缩");
    expect(dup.added).toBe(false);
    expect(dup.phrases.length).toBe(2);
  });
});
