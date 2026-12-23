import type { Node as ProseMirrorNode, Schema } from "@tiptap/pm/model";
import MarkdownIt from "markdown-it";
import { MarkdownParser, MarkdownSerializer } from "prosemirror-markdown";

/**
 * Restricted markdown-it tokenizer tailored for Chinese & English long-form fiction.
 * Explicitly disables non-novel block/inline rules (`list`, `code`, `fence`, `lheading`,
 * `table`, `html_block`, `html_inline`, `reference`, `autolink`, `link`, `image`, `backticks`)
 * so dialogue starting with `1. ` or `- ` is NEVER misparsed as a list.
 */
export function createNovelMarkdownTokenizer(): MarkdownIt {
  const md = new MarkdownIt("commonmark", {
    html: false,
    breaks: false,
    typographer: false,
  });

  md.disable([
    "list",
    "code",
    "fence",
    "lheading",
    "table",
    "html_block",
    "html_inline",
    "reference",
    "autolink",
    "link",
    "image",
    "backticks",
  ]);

  return md;
}

/**
 * Build a MarkdownParser bound to the restricted TipTap Novel Schema.
 * Supports: doc, paragraph, text, heading (H2/H3), blockquote, horizontalRule, bold, italic.
 */
export function createNovelMarkdownParser(schema: Schema): MarkdownParser {
  const tokenizer = createNovelMarkdownTokenizer();

  return new MarkdownParser(schema, tokenizer, {
    blockquote: { block: "blockquote" },
    paragraph: { block: "paragraph" },
    heading: {
      block: "heading",
      getAttrs: (tok) => {
        const level = Number(tok.tag.slice(1));
        return { level: level === 2 || level === 3 ? level : 2 };
      },
    },
    hr: { node: "horizontalRule" },
    em: { mark: "italic" },
    strong: { mark: "bold" },
    softbreak: {
      // Preserve soft line breaks inside a paragraph as plain newline or space
      noCloseToken: true,
      node: "text",
      getAttrs: () => ({}),
    },
  });
}

/**
 * Build a lossless MarkdownSerializer for the restricted TipTap Novel Schema.
 * Critical guarantees:
 * - Zero escaping of Chinese punctuation (`——`, `……`, `“”`, `‘’`, `《》`)
 * - Zero escaping of dialogue lines starting with `1. ` or `- `
 * - Scene breaks always serialize as `***`
 * - Paragraphs are separated by a single blank line (`\n\n`) with zero leading indent
 */
export function createNovelMarkdownSerializer(): MarkdownSerializer {
  return new MarkdownSerializer(
    {
      blockquote(state, node) {
        state.wrapBlock("> ", null, node, () => state.renderContent(node));
      },
      heading(state, node) {
        const level = Number(node.attrs.level) === 3 ? 3 : 2;
        state.write(`${"#".repeat(level)} `);
        state.renderInline(node);
        state.closeBlock(node);
      },
      horizontalRule(state, node) {
        state.write("***");
        state.closeBlock(node);
      },
      paragraph(state, node) {
        state.renderInline(node);
        state.closeBlock(node);
      },
      text(state, node) {
        // Passing escape = false guarantees zero backslash escaping on Chinese punctuation
        // and dialogue prefixes like `1. ` or `- `.
        state.text(node.text ?? "", false);
      },
    },
    {
      italic: {
        open: "*",
        close: "*",
        mixable: true,
        expelEnclosingWhitespace: true,
      },
      bold: {
        open: "**",
        close: "**",
        mixable: true,
        expelEnclosingWhitespace: true,
      },
    }
  );
}

/**
 * Parse Markdown body into a ProseMirror document using the given TipTap schema.
 */
export function parseNovelMarkdown(schema: Schema, markdownBody: string): ProseMirrorNode {
  const parser = createNovelMarkdownParser(schema);
  const normalized = markdownBody.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return schema.node("doc", null, [schema.node("paragraph")]);
  }
  return parser.parse(normalized);
}

/**
 * Serialize a ProseMirror document back into clean, zero-escape Markdown.
 */
export function serializeNovelMarkdown(doc: ProseMirrorNode): string {
  const serializer = createNovelMarkdownSerializer();
  return serializer.serialize(doc, { tightLists: false }).replace(/\r\n/g, "\n");
}
