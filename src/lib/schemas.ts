import { z } from "zod";

export const chapterStatusSchema = z.enum(["outline", "draft", "revising", "final"]);
export type ChapterStatus = z.infer<typeof chapterStatusSchema>;

export const languageSchema = z.enum(["zh", "en"]);
export type NovelLanguage = z.infer<typeof languageSchema>;

export const volumeSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  chapters: z.array(z.string().min(1)).default([]),
});

export const exportPresetSchema = z
  .object({
    paragraph_indent: z.string().default("　　"),
    blank_line_between_paragraphs: z.boolean().default(false),
  })
  .default({
    paragraph_indent: "　　",
    blank_line_between_paragraphs: false,
  });

export type ExportPreset = z.infer<typeof exportPresetSchema>;

export const novelConfigSchema = z.object({
  title: z.string().min(1),
  author: z.string().default("Author"),
  default_language: languageSchema.default("zh"),
  next_chapter_seq: z.number().int().positive().default(1),
  export_preset: exportPresetSchema,
  volumes: z.array(volumeSchema).default([]),
  archived_chapters: z.array(z.string()).default([]),
});

export type NovelConfig = z.infer<typeof novelConfigSchema>;

export const chapterFrontmatterSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().default("未命名章节"),
    status: chapterStatusSchema.default("draft"),
    language: languageSchema.optional(),
    pov: z.string().optional(),
    updated_at: z.string().optional(),
  })
  .passthrough();

export type ChapterFrontmatter = z.infer<typeof chapterFrontmatterSchema>;

// ---------------------------------------------------------------------------
// Phase 3 Schemas: Blueprint, Foreshadowing, Banned Phrases, Proposals, StatePatch
// ---------------------------------------------------------------------------

export const blueprintBeatSchema = z.object({
  text: z.string(),
  done: z.boolean().default(false),
});

export const blueprintSchema = z.object({
  chapter_id: z.string().min(1),
  goal: z.string().default(""),
  pov: z.string().default(""),
  location: z.string().default(""),
  characters: z.array(z.string()).default([]),
  beats: z.array(blueprintBeatSchema).default([]),
  hook: z.string().default(""),
  notes: z.string().default(""),
});

export type ChapterBlueprint = z.infer<typeof blueprintSchema>;

export const foreshadowStatusSchema = z.enum([
  "open",
  "hinted",
  "resolved",
  "abandoned",
]);
export type ForeshadowStatus = z.infer<typeof foreshadowStatusSchema>;

export const foreshadowImportanceSchema = z.enum(["low", "medium", "high"]);

export const foreshadowHistoryEntrySchema = z.object({
  chapter_id: z.string().min(1),
  note: z.string(),
});

export const foreshadowItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  planted_chapter: z.string().min(1),
  target_window: z.string().optional(),
  target_chapter: z.string().optional(),
  status: foreshadowStatusSchema.default("open"),
  importance: foreshadowImportanceSchema.default("medium"),
  description: z.string().default(""),
  history: z.array(foreshadowHistoryEntrySchema).default([]),
});

export type ForeshadowItem = z.infer<typeof foreshadowItemSchema>;

export const foreshadowingFileSchema = z.object({
  items: z.array(foreshadowItemSchema).default([]),
});

export const bannedPhrasesSchema = z.object({
  phrases: z.array(z.string()).default([]),
});

export const proposalTypeSchema = z.enum([
  "draft",
  "revision",
  "review",
  "blueprint",
  "state_patch",
]);
export type ProposalType = z.infer<typeof proposalTypeSchema>;

export const proposalStatusSchema = z.enum(["pending", "accepted", "rejected"]);
export type ProposalStatus = z.infer<typeof proposalStatusSchema>;

export const proposalMetaSchema = z
  .object({
    target_chapter: z.string().min(1),
    type: proposalTypeSchema,
    base_sha256: z.string().optional(),
    agent: z.string().default("agent"),
    summary: z.string().default(""),
    created_at: z.string().default(""),
    status: proposalStatusSchema.default("pending"),
  })
  .passthrough();

export type ProposalMeta = z.infer<typeof proposalMetaSchema>;

export const characterDeltaSchema = z.object({
  location: z.string().optional(),
  status: z.string().optional(),
  inventory_add: z.array(z.string()).default([]),
  inventory_remove: z.array(z.string()).default([]),
  goal_shift: z.string().optional(),
});

export const chapterSnapshotSchema = z.object({
  chapter_id: z.string().min(1),
  in_story_time: z.string().default(""),
  summary: z.string().default(""),
  character_deltas: z.record(z.string(), characterDeltaSchema).default({}),
});

export type ChapterSnapshot = z.infer<typeof chapterSnapshotSchema>;

export const foreshadowUpdatePatchSchema = z.object({
  id: z.string().min(1),
  status: foreshadowStatusSchema.optional(),
  target_chapter: z.string().optional(),
  target_window: z.string().optional(),
  importance: foreshadowImportanceSchema.optional(),
  description: z.string().optional(),
  note: z.string().optional(),
  chapter_id: z.string().optional(),
});

export const statePatchPayloadSchema = z.object({
  snapshot: chapterSnapshotSchema,
  foreshadowing: z
    .object({
      add: z.array(foreshadowItemSchema).default([]),
      update: z.array(foreshadowUpdatePatchSchema).default([]),
    })
    .default({ add: [], update: [] }),
});

export type StatePatchPayload = z.infer<typeof statePatchPayloadSchema>;

// ---------------------------------------------------------------------------
// Phase 5 Schemas: Character Cards
// ---------------------------------------------------------------------------

export const characterRoleSchema = z.enum([
  "protagonist",
  "deuteragonist",
  "antagonist",
  "supporting",
]);
export type CharacterRole = z.infer<typeof characterRoleSchema>;

export const characterInitialStateSchema = z
  .object({
    location: z.string().default(""),
    status: z.string().default(""),
    inventory: z.array(z.string()).default([]),
  })
  .default({
    location: "",
    status: "",
    inventory: [],
  });

export const characterCardFrontmatterSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    aliases: z.array(z.string()).default([]),
    role: characterRoleSchema.default("supporting"),
    initial_state: characterInitialStateSchema,
  })
  .passthrough();

export type CharacterCardFrontmatter = z.infer<typeof characterCardFrontmatterSchema>;

