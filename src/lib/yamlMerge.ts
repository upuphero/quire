import { isMap, isSeq, parse, parseDocument, stringify } from "yaml";
import {
  bannedPhrasesSchema,
  blueprintSchema,
  characterCardFrontmatterSchema,
  chapterFrontmatterSchema,
  chapterSnapshotSchema,
  foreshadowingFileSchema,
  foreshadowItemSchema,
  novelConfigSchema,
  proposalMetaSchema,
  statePatchPayloadSchema,
  type ChapterBlueprint,
  type ChapterFrontmatter,
  type ChapterSnapshot,
  type CharacterCardFrontmatter,
  type ForeshadowItem,
  type NovelConfig,
  type ProposalMeta,
  type ProposalStatus,
  type StatePatchPayload,
} from "./schemas";

export interface SplitFrontmatterResult {
  rawFrontmatter: string | null;
  data: Record<string, unknown>;
  body: string;
}

/**
 * Split YAML Frontmatter from Markdown body without modifying the body text.
 */
export function splitFrontmatter(markdown: string): SplitFrontmatterResult {
  const normalized = markdown.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return { rawFrontmatter: null, data: {}, body: normalized };
  }

  const endIdx = normalized.indexOf("\n---", 4);
  if (endIdx === -1) {
    return { rawFrontmatter: null, data: {}, body: normalized };
  }

  const rawFrontmatter = normalized.slice(4, endIdx);
  let rest = normalized.slice(endIdx + 4);
  if (rest.startsWith("\n")) rest = rest.slice(1);
  if (rest.startsWith("\n")) rest = rest.slice(1);

  const parsed = parse(rawFrontmatter);
  const data =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};

  return { rawFrontmatter, data, body: rest };
}

/**
 * Merge metadata updates into raw YAML frontmatter using YAML CST (`parseDocument`)
 * so comments, field ordering, and unknown custom fields are preserved losslessly.
 */
export function mergeFrontmatterAndBody(
  rawFrontmatter: string | null,
  updates: Partial<ChapterFrontmatter>,
  body: string
): string {
  const doc = rawFrontmatter ? parseDocument(rawFrontmatter) : parseDocument("{}\n");

  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined) continue;
    doc.set(key, value);
  }

  const yamlText = doc.toString({ lineWidth: 0 }).trimEnd();
  const cleanBody = body.replace(/\r\n/g, "\n").replace(/\n+$/g, "");
  if (!cleanBody) {
    return `---\n${yamlText}\n---\n`;
  }
  return `---\n${yamlText}\n---\n\n${cleanBody}\n`;
}

export function parseChapterDocument(
  markdown: string,
  fallbackId: string
): {
  rawFrontmatter: string | null;
  frontmatter: ChapterFrontmatter;
  body: string;
} {
  const { rawFrontmatter, data, body } = splitFrontmatter(markdown);
  const frontmatter = chapterFrontmatterSchema.parse({
    id: fallbackId,
    title: "未命名章节",
    status: "draft",
    ...data,
  });
  return { rawFrontmatter, frontmatter, body };
}

export function parseNovelConfig(yamlText: string): NovelConfig {
  const raw = parse(yamlText);
  return novelConfigSchema.parse(raw ?? {});
}

/**
 * Add a new chapter ID to a volume in `novel.config.yaml` while preserving
 * all comments and original field order via YAML CST.
 */
export function appendChapterToConfigYaml(
  configYaml: string,
  volumeIndex: number
): { updatedYaml: string; newChapterId: string; nextSeq: number } {
  const parsed = parseNovelConfig(configYaml);
  const seq = parsed.next_chapter_seq;
  const newChapterId = `c${String(seq).padStart(3, "0")}`;
  const nextSeq = seq + 1;

  const doc = parseDocument(configYaml);
  doc.set("next_chapter_seq", nextSeq);

  const volumesNode = doc.get("volumes");
  if (isSeq(volumesNode)) {
    const targetVol = volumesNode.items[volumeIndex];
    if (isMap(targetVol)) {
      const chaptersNode = targetVol.get("chapters");
      if (isSeq(chaptersNode)) {
        chaptersNode.add(newChapterId);
      } else {
        targetVol.set("chapters", [newChapterId]);
      }
    }
  } else {
    const fallback = {
      ...parsed,
      next_chapter_seq: nextSeq,
      volumes: [
        {
          id: "vol01",
          title: "第一卷",
          chapters: [newChapterId],
        },
      ],
    };
    return { updatedYaml: stringify(fallback), newChapterId, nextSeq };
  }

  return {
    updatedYaml: doc.toString({ lineWidth: 0 }),
    newChapterId,
    nextSeq,
  };
}

// ---------------------------------------------------------------------------
// Blueprint, Foreshadowing, Banned Phrases, Proposals & StatePatch CST Helpers
// ---------------------------------------------------------------------------

export function parseBlueprintYaml(yamlText: string, chapterId: string): ChapterBlueprint {
  const raw = parse(yamlText);
  const obj = raw && typeof raw === "object" ? raw : {};
  return blueprintSchema.parse({ chapter_id: chapterId, ...obj });
}

export function serializeBlueprintYaml(blueprint: ChapterBlueprint): string {
  return stringify(blueprintSchema.parse(blueprint), { lineWidth: 0 });
}

export function parseForeshadowingYaml(yamlText: string): ForeshadowItem[] {
  const raw = parse(yamlText);
  return foreshadowingFileSchema.parse(raw ?? { items: [] }).items;
}

export function parseBannedPhrasesYaml(yamlText: string): string[] {
  const raw = parse(yamlText);
  return bannedPhrasesSchema.parse(raw ?? { phrases: [] }).phrases;
}

/**
 * Append a newly flagged AI-cliché phrase to `style/banned-phrases.yaml`
 * while preserving YAML comments and deduplicating.
 */
export function appendBannedPhraseYaml(
  existingYaml: string | null,
  phrase: string
): { updatedYaml: string; added: boolean; phrases: string[] } {
  const trimmed = phrase.trim();
  const current = existingYaml ? parseBannedPhrasesYaml(existingYaml) : [];
  if (!trimmed || current.includes(trimmed)) {
    return {
      updatedYaml: existingYaml ?? stringify({ phrases: current }),
      added: false,
      phrases: current,
    };
  }

  const doc = existingYaml ? parseDocument(existingYaml) : parseDocument("phrases: []\n");
  const seq = doc.get("phrases");
  if (isSeq(seq)) {
    seq.add(trimmed);
  } else {
    doc.set("phrases", [...current, trimmed]);
  }

  return {
    updatedYaml: doc.toString({ lineWidth: 0 }),
    added: true,
    phrases: [...current, trimmed],
  };
}

export interface ParsedProposal {
  relPath: string;
  fileName: string;
  ext: "md" | "yaml";
  rawContent: string;
  rawFrontmatter: string | null;
  meta: ProposalMeta;
  body: string;
  yamlData: Record<string, unknown> | null;
}

export function parseProposalContent(
  relPath: string,
  rawContent: string
): ParsedProposal {
  const fileName = relPath.split("/").pop() ?? relPath;
  const ext: "md" | "yaml" = fileName.toLowerCase().endsWith(".yaml") ? "yaml" : "md";

  if (ext === "md") {
    const { rawFrontmatter, data, body } = splitFrontmatter(rawContent);
    const meta = proposalMetaSchema.parse(data);
    return {
      relPath,
      fileName,
      ext,
      rawContent,
      rawFrontmatter,
      meta,
      body,
      yamlData: null,
    };
  }

  const parsed = parse(rawContent);
  const obj =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  const meta = proposalMetaSchema.parse(obj);
  return {
    relPath,
    fileName,
    ext,
    rawContent,
    rawFrontmatter: null,
    meta,
    body: "",
    yamlData: obj,
  };
}

/**
 * Update proposal `status` to `accepted` or `rejected` losslessly before archiving.
 */
export function markProposalStatus(
  proposal: ParsedProposal,
  nextStatus: ProposalStatus
): string {
  if (proposal.ext === "md") {
    const doc = proposal.rawFrontmatter
      ? parseDocument(proposal.rawFrontmatter)
      : parseDocument("{}\n");
    doc.set("status", nextStatus);
    const fm = doc.toString({ lineWidth: 0 }).trimEnd();
    const cleanBody = proposal.body.replace(/\r\n/g, "\n").replace(/\n+$/g, "");
    return cleanBody ? `---\n${fm}\n---\n\n${cleanBody}\n` : `---\n${fm}\n---\n`;
  }

  const doc = parseDocument(proposal.rawContent);
  doc.set("status", nextStatus);
  return doc.toString({ lineWidth: 0 });
}

export function extractBlueprintFromProposal(proposal: ParsedProposal): ChapterBlueprint {
  const raw = proposal.yamlData ?? {};
  const inner =
    raw.blueprint && typeof raw.blueprint === "object"
      ? (raw.blueprint as Record<string, unknown>)
      : raw;
  return blueprintSchema.parse({
    chapter_id: proposal.meta.target_chapter,
    ...inner,
  });
}

export interface AppliedStatePatchResult {
  payload: StatePatchPayload;
  snapshotRelPath: string;
  snapshotYaml: string;
  foreshadowingChanged: boolean;
  updatedForeshadowingYaml: string;
}

/**
 * Validate a `state_patch` proposal with Zod and losslessly merge foreshadowing
 * additions/updates into `state/foreshadowing.yaml` via YAML CST.
 */
export function applyStatePatchToVaultDocs(
  proposal: ParsedProposal,
  existingForeshadowYaml: string | null
): AppliedStatePatchResult {
  const raw = proposal.yamlData ?? {};
  const payload = statePatchPayloadSchema.parse({
    snapshot: raw.snapshot,
    foreshadowing: raw.foreshadowing ?? { add: [], update: [] },
  });

  const snapshotRelPath = `state/snapshots/${payload.snapshot.chapter_id}.yaml`;
  const snapshotYaml = stringify(payload.snapshot, { lineWidth: 0 });

  const hasAdd = payload.foreshadowing.add.length > 0;
  const hasUpdate = payload.foreshadowing.update.length > 0;
  const foreshadowingChanged = hasAdd || hasUpdate;

  if (!foreshadowingChanged) {
    return {
      payload,
      snapshotRelPath,
      snapshotYaml,
      foreshadowingChanged: false,
      updatedForeshadowingYaml: existingForeshadowYaml ?? "items: []\n",
    };
  }

  const doc = existingForeshadowYaml
    ? parseDocument(existingForeshadowYaml)
    : parseDocument("items: []\n");

  let itemsSeq = doc.get("items");
  if (!isSeq(itemsSeq)) {
    doc.set("items", []);
    itemsSeq = doc.get("items");
  }

  if (isSeq(itemsSeq)) {
    // 1. Apply updates in-place on matching YAML Map nodes to preserve comments & ordering
    for (const upd of payload.foreshadowing.update) {
      const targetNode = itemsSeq.items.find(
        (node) => isMap(node) && String(node.get("id") ?? "") === upd.id
      );
      if (!targetNode || !isMap(targetNode)) continue;

      if (upd.status !== undefined) targetNode.set("status", upd.status);
      if (upd.target_chapter !== undefined)
        targetNode.set("target_chapter", upd.target_chapter);
      if (upd.target_window !== undefined)
        targetNode.set("target_window", upd.target_window);
      if (upd.importance !== undefined) targetNode.set("importance", upd.importance);
      if (upd.description !== undefined)
        targetNode.set("description", upd.description);

      if (upd.note) {
        const entry = {
          chapter_id: upd.chapter_id || payload.snapshot.chapter_id,
          note: upd.note,
        };
        const historyNode = targetNode.get("history");
        if (isSeq(historyNode)) {
          historyNode.add(doc.createNode(entry));
        } else {
          targetNode.set("history", [entry]);
        }
      }
    }

    // 2. Append new foreshadowing items (skipping duplicate IDs)
    const existingIds = new Set(
      itemsSeq.items
        .filter((n) => isMap(n))
        .map((n) => String((n as { get: (k: string) => unknown }).get("id") ?? ""))
    );

    for (const newItem of payload.foreshadowing.add) {
      if (existingIds.has(newItem.id)) continue;
      itemsSeq.add(doc.createNode(newItem));
      existingIds.add(newItem.id);
    }
  }

  return {
    payload,
    snapshotRelPath,
    snapshotYaml,
    foreshadowingChanged: true,
    updatedForeshadowingYaml: doc.toString({ lineWidth: 0 }),
  };
}

// ---------------------------------------------------------------------------
// Phase 5 Helpers: Drag-Reorder, Soft-Archive, Character Cards, Foreshadowing CRUD
// ---------------------------------------------------------------------------

/**
 * Reorder a chapter within the same volume or across volumes in `novel.config.yaml`
 * while preserving YAML comments and immutable chapter IDs.
 */
export function reorderChapterInConfigYaml(
  configYaml: string,
  fromVolIdx: number,
  fromChapterId: string,
  toVolIdx: number,
  toIndex: number
): string {
  const doc = parseDocument(configYaml);
  const volumesNode = doc.get("volumes");
  if (!isSeq(volumesNode)) return configYaml;

  const fromVol = volumesNode.items[fromVolIdx];
  const toVol = volumesNode.items[toVolIdx];
  if (!isMap(fromVol) || !isMap(toVol)) return configYaml;

  const fromSeq = fromVol.get("chapters");
  const toSeq = toVol.get("chapters");
  if (!isSeq(fromSeq)) return configYaml;

  const srcIdx = fromSeq.items.findIndex((item) => {
    const val =
      item && typeof item === "object" && "value" in item
        ? String((item as { value: unknown }).value)
        : String(item);
    return val === fromChapterId;
  });
  if (srcIdx === -1) return configYaml;

  const [movedNode] = fromSeq.items.splice(srcIdx, 1);

  if (isSeq(toSeq)) {
    let clampedIndex = Math.max(0, Math.min(toIndex, toSeq.items.length));
    if (fromVolIdx === toVolIdx && srcIdx < toIndex) {
      clampedIndex = Math.max(0, Math.min(toIndex - 1, toSeq.items.length));
    }
    toSeq.items.splice(clampedIndex, 0, movedNode);
  } else {
    toVol.set("chapters", [fromChapterId]);
  }

  return doc.toString({ lineWidth: 0 });
}

/**
 * Soft-archive a chapter: remove it from `volumes[].chapters` and record it in
 * `archived_chapters` without deleting any files from disk.
 */
export function archiveChapterInConfigYaml(
  configYaml: string,
  volumeIndex: number,
  chapterId: string
): string {
  const doc = parseDocument(configYaml);
  const volumesNode = doc.get("volumes");
  if (isSeq(volumesNode)) {
    const vol = volumesNode.items[volumeIndex];
    if (isMap(vol)) {
      const chSeq = vol.get("chapters");
      if (isSeq(chSeq)) {
        const idx = chSeq.items.findIndex((item) => {
          const val =
            item && typeof item === "object" && "value" in item
              ? String((item as { value: unknown }).value)
              : String(item);
          return val === chapterId;
        });
        if (idx !== -1) chSeq.items.splice(idx, 1);
      }
    }
  }

  const archived = doc.get("archived_chapters");
  if (isSeq(archived)) {
    const exists = archived.items.some((item) => {
      const val =
        item && typeof item === "object" && "value" in item
          ? String((item as { value: unknown }).value)
          : String(item);
      return val === chapterId;
    });
    if (!exists) archived.add(chapterId);
  } else {
    doc.set("archived_chapters", [chapterId]);
  }

  return doc.toString({ lineWidth: 0 });
}

/**
 * Restore a soft-archived chapter back to the end of `targetVolumeIndex`.
 */
export function restoreArchivedChapterInConfigYaml(
  configYaml: string,
  chapterId: string,
  targetVolumeIndex = 0
): string {
  const doc = parseDocument(configYaml);
  const archived = doc.get("archived_chapters");
  if (isSeq(archived)) {
    const idx = archived.items.findIndex((item) => {
      const val =
        item && typeof item === "object" && "value" in item
          ? String((item as { value: unknown }).value)
          : String(item);
      return val === chapterId;
    });
    if (idx !== -1) archived.items.splice(idx, 1);
  }

  const volumesNode = doc.get("volumes");
  if (isSeq(volumesNode)) {
    const vol = volumesNode.items[targetVolumeIndex] ?? volumesNode.items[0];
    if (isMap(vol)) {
      const chSeq = vol.get("chapters");
      if (isSeq(chSeq)) {
        const exists = chSeq.items.some((item) => {
          const val =
            item && typeof item === "object" && "value" in item
              ? String((item as { value: unknown }).value)
              : String(item);
          return val === chapterId;
        });
        if (!exists) chSeq.add(chapterId);
      } else {
        vol.set("chapters", [chapterId]);
      }
    }
  }

  return doc.toString({ lineWidth: 0 });
}

export interface ParsedCharacterCard {
  rawFrontmatter: string | null;
  frontmatter: CharacterCardFrontmatter;
  body: string;
}

export function parseCharacterCard(
  markdown: string,
  fallbackId: string
): ParsedCharacterCard {
  const { rawFrontmatter, data, body } = splitFrontmatter(markdown);
  const frontmatter = characterCardFrontmatterSchema.parse({
    id: fallbackId,
    name: fallbackId,
    ...data,
  });
  return { rawFrontmatter, frontmatter, body };
}

export function mergeCharacterCard(
  rawFrontmatter: string | null,
  frontmatter: CharacterCardFrontmatter,
  body: string
): string {
  const validated = characterCardFrontmatterSchema.parse(frontmatter);
  const doc = rawFrontmatter ? parseDocument(rawFrontmatter) : parseDocument("{}\n");
  for (const [key, value] of Object.entries(validated)) {
    if (value === undefined) continue;
    doc.set(key, value);
  }
  const fm = doc.toString({ lineWidth: 0 }).trimEnd();
  const cleanBody = body.replace(/\r\n/g, "\n").replace(/\n+$/g, "");
  return cleanBody ? `---\n${fm}\n---\n\n${cleanBody}\n` : `---\n${fm}\n---\n`;
}

export function parseSnapshotYaml(yamlText: string): ChapterSnapshot {
  const raw = parse(yamlText);
  return chapterSnapshotSchema.parse(raw ?? {});
}

export function upsertForeshadowItemYaml(
  existingYaml: string | null,
  item: ForeshadowItem
): string {
  const validated = foreshadowItemSchema.parse(item);
  const doc = existingYaml
    ? parseDocument(existingYaml)
    : parseDocument("items: []\n");
  let itemsSeq = doc.get("items");
  if (!isSeq(itemsSeq)) {
    doc.set("items", []);
    itemsSeq = doc.get("items");
  }
  if (isSeq(itemsSeq)) {
    const existingIdx = itemsSeq.items.findIndex(
      (node) => isMap(node) && String(node.get("id") ?? "") === validated.id
    );
    if (existingIdx !== -1) {
      const targetNode = itemsSeq.items[existingIdx];
      if (isMap(targetNode)) {
        targetNode.set("title", validated.title);
        targetNode.set("planted_chapter", validated.planted_chapter);
        if (validated.target_window !== undefined) {
          targetNode.set("target_window", validated.target_window);
        }
        if (validated.target_chapter !== undefined) {
          targetNode.set("target_chapter", validated.target_chapter);
        }
        targetNode.set("status", validated.status);
        targetNode.set("importance", validated.importance);
        targetNode.set("description", validated.description);
        targetNode.set("history", validated.history);
      }
    } else {
      itemsSeq.add(doc.createNode(validated));
    }
  }
  return doc.toString({ lineWidth: 0 });
}

export function removeBannedPhraseYaml(
  existingYaml: string | null,
  phrase: string
): { updatedYaml: string; phrases: string[] } {
  const current = existingYaml ? parseBannedPhrasesYaml(existingYaml) : [];
  const next = current.filter((p) => p !== phrase);
  const doc = existingYaml ? parseDocument(existingYaml) : parseDocument("phrases: []\n");
  const seq = doc.get("phrases");
  if (isSeq(seq)) {
    const idx = seq.items.findIndex((item) => {
      const val =
        item && typeof item === "object" && "value" in item
          ? String((item as { value: unknown }).value)
          : String(item);
      return val === phrase;
    });
    if (idx !== -1) seq.items.splice(idx, 1);
  } else {
    doc.set("phrases", next);
  }
  return { updatedYaml: doc.toString({ lineWidth: 0 }), phrases: next };
}
