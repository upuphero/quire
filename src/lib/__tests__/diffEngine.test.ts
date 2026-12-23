import { describe, expect, it } from "vitest";
import {
  computeInlineDiff,
  computeParagraphHunks,
  mergeSelectedHunks,
  splitTextWithBannedHighlights,
} from "@/lib/diffEngine";

describe("diffEngine two-layer paragraph + inline character diff", () => {
  it("computes character-level inline diff for Chinese prose edits", () => {
    const tokens = computeInlineDiff(
      "雨下得很大，敲打在锈迹斑斑的铁皮屋顶上。",
      "雨砸在锈迹斑斑的铁皮屋顶上。"
    );

    const deleted = tokens
      .filter((t) => t.type === "delete")
      .map((t) => t.text)
      .join("");
    const inserted = tokens
      .filter((t) => t.type === "insert")
      .map((t) => t.text)
      .join("");

    expect(deleted).toBe("下得很大，敲打");
    expect(inserted).toBe("砸");
  });

  it("groups paragraph hunks and selectively merges accepted vs kept hunks", () => {
    const original = [
      "第一段保持不变。",
      "",
      "第二段原句很长很啰嗦。",
      "",
      "第三段原句将被修改。",
    ].join("\n");

    const proposed = [
      "第一段保持不变。",
      "",
      "第二段精简后更有力。",
      "",
      "第三段改写后节奏更快。",
    ].join("\n");

    const hunks = computeParagraphHunks(original, proposed);
    expect(hunks.length).toBe(2);
    expect(hunks[0].kind).toBe("unchanged");
    expect(hunks[1].kind).toBe("modified");
    expect(hunks[1].inlineRows.length).toBe(2);

    // Keep original
    expect(mergeSelectedHunks(hunks, { [hunks[1].id]: "keep" })).toBe(original);
    // Accept proposal
    expect(mergeSelectedHunks(hunks, { [hunks[1].id]: "accept" })).toBe(proposed);
  });

  it("handles independent hunks separated by unchanged paragraphs", () => {
    const orig = ["段落A", "", "段落B原", "", "段落C不变", "", "段落D原"].join("\n");
    const prop = ["段落A", "", "段落B新", "", "段落C不变", "", "段落D新"].join("\n");

    const hunks = computeParagraphHunks(orig, prop);
    const changed = hunks.filter((h) => h.kind !== "unchanged");
    expect(changed.length).toBe(2);

    const merged = mergeSelectedHunks(hunks, {
      [changed[0].id]: "accept",
      [changed[1].id]: "keep",
    });
    expect(merged).toBe(["段落A", "", "段落B新", "", "段落C不变", "", "段落D原"].join("\n"));
  });

  it("highlights multiple banned phrases preferring longest match first", () => {
    const segments = splitTextWithBannedHighlights(
      "他嘴角勾起一抹冷笑，空气仿佛凝固了。",
      ["嘴角勾起", "嘴角勾起一抹", "空气仿佛凝固"]
    );
    const hits = segments.filter((s) => s.bannedPhrase !== null);
    expect(hits.map((h) => h.bannedPhrase)).toEqual(["嘴角勾起一抹", "空气仿佛凝固"]);
  });
});
