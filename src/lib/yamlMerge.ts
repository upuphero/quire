import { isMap, isSeq, parse, parseDocument, stringify } from "yaml";
import {
  bannedPhrasesSchema,
  blueprintSchema,
  chapterFrontmatterSchema,
  foreshadowingFileSchema,
  novelConfigSchema,
  proposalMetaSchema,
  statePatchPayloadSchema,
  type ChapterBlueprint,
  type ChapterFrontmatter,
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
