import type { ExportPreset } from "./schemas";
import { splitFrontmatter } from "./yamlMerge";

const DEFAULT_PRESET: ExportPreset = {
  paragraph_indent: "　　",
  blank_line_between_paragraphs: false,
};

function stripInlineMarkdown(line: string): string {
  return line
    .replace(/^#{1,6}\s+/, "")
    .replace(/^>\s+/, "")
    .replace(/(\*\*|__)(?=\S)(.*?)(?<=\S)\1/g, "$2")
    .replace(/(\*|_)(?=\S)(.*?)(?<=\S)\1/g, "$2")
    .trim();
}

/**
 * Convert chapter Markdown (with or without frontmatter) into clean plain text
 * ready to paste directly into Chinese web-novel platforms (起点/晋江/番茄/豆瓣) or Substack.
 */
export function exportWebNovelPlainText(
  markdown: string,
  preset: Partial<ExportPreset> = {},
  language: "zh" | "en" = "zh"
): string {
  const effective: ExportPreset = {
    paragraph_indent:
      preset.paragraph_indent !== undefined
        ? preset.paragraph_indent
        : language === "zh"
          ? DEFAULT_PRESET.paragraph_indent
          : "",
    blank_line_between_paragraphs:
      preset.blank_line_between_paragraphs !== undefined
        ? preset.blank_line_between_paragraphs
        : language === "en",
  };

  const { body } = splitFrontmatter(markdown);
  const rawParagraphs = body
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0);

  const formatted: string[] = [];
  for (const block of rawParagraphs) {
    if (/^(\*{3,}|-{3,}|_{3,})$/.test(block)) {
      formatted.push("***");
      continue;
    }

    const joined = block
      .split("\n")
      .map((l) => stripInlineMarkdown(l))
      .filter((l) => l.length > 0)
      .join("");

    if (!joined) continue;
    const indent = language === "zh" ? effective.paragraph_indent : "";
    formatted.push(`${indent}${joined}`);
  }

  const separator = effective.blank_line_between_paragraphs ? "\n\n" : "\n";
  return formatted.join(separator);
}
