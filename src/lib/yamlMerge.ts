import { parse, parseDocument, stringify } from "yaml";
import {
  chapterFrontmatterSchema,
  novelConfigSchema,
  type ChapterFrontmatter,
  type NovelConfig,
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
  if (volumesNode && typeof volumesNode === "object" && "items" in volumesNode) {
    const volItems = (volumesNode as { items: unknown[] }).items;
    const targetVol = volItems[volumeIndex] as
      | { get: (k: string) => unknown; set: (k: string, v: unknown) => void }
      | undefined;
    if (targetVol) {
      const chaptersNode = targetVol.get("chapters") as
        | { add: (v: string) => void }
        | undefined;
      if (chaptersNode && typeof chaptersNode.add === "function") {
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
