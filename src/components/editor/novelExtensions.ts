import Blockquote from "@tiptap/extension-blockquote";
import Bold from "@tiptap/extension-bold";
import Document from "@tiptap/extension-document";
import Heading from "@tiptap/extension-heading";
import History from "@tiptap/extension-history";
import HorizontalRule from "@tiptap/extension-horizontal-rule";
import Italic from "@tiptap/extension-italic";
import Paragraph from "@tiptap/extension-paragraph";
import Placeholder from "@tiptap/extension-placeholder";
import Text from "@tiptap/extension-text";
import type { Extensions } from "@tiptap/core";

/**
 * Restricted novel AST extensions for TipTap.
 * Deliberately excludes StarterKit, Typography (no smart quote/em-dash mangling),
 * lists, code blocks, tables, and raw HTML.
 */
export function createNovelExtensions(placeholderText = "开始书写本章正文…"): Extensions {
  return [
    Document,
    Paragraph,
    Text,
    Heading.configure({
      levels: [2, 3],
    }),
    Bold,
    Italic,
    Blockquote,
    HorizontalRule,
    History,
    Placeholder.configure({
      placeholder: placeholderText,
    }),
  ];
}
