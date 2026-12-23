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
