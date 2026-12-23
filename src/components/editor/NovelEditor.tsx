import { EditorContent, useEditor } from "@tiptap/react";
import { Bold, Heading2, Heading3, Italic, Minus, Quote } from "lucide-react";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/cn";
import {
  parseNovelMarkdown,
  serializeNovelMarkdown,
} from "@/lib/markdownSerializer";
import type { NovelLanguage } from "@/lib/schemas";
import { createNovelExtensions } from "./novelExtensions";

export interface QuoteJumpRequest {
  text: string;
  nonce: number;
}

interface NovelEditorProps {
  /** Unique document identity + reload token so switching chapters or external reload cleanly resets content */
  documentKey: string;
  /** Markdown body without YAML frontmatter */
  markdownBody: string;
  language: NovelLanguage;
  highlightQuote?: QuoteJumpRequest | null;
  onChange: (nextMarkdownBody: string) => void;
  onCompositionChange?: (composing: boolean) => void;
  onQuoteJumpResult?: (found: boolean) => void;
}

export function NovelEditor({
  documentKey,
  markdownBody,
  language,
  highlightQuote,
  onChange,
  onCompositionChange,
  onQuoteJumpResult,
}: NovelEditorProps) {
  const isComposingRef = useRef(false);
  const isApplyingExternalRef = useRef(false);
  const lastAppliedKeyRef = useRef<string>("");
  const lastSerializedRef = useRef<string>(markdownBody);

  const editor = useEditor({
    extensions: createNovelExtensions(
      language === "zh" ? "在这里写下本章正文…" : "Begin writing this chapter…"
    ),
    content: "",
    editorProps: {
      attributes: {
        spellcheck: language === "en" ? "true" : "false",
        class: "focus:outline-none",
      },
      handleDOMEvents: {
        compositionstart: () => {
          isComposingRef.current = true;
          onCompositionChange?.(true);
          return false;
        },
        compositionend: (view) => {
          isComposingRef.current = false;
          onCompositionChange?.(false);
          if (!isApplyingExternalRef.current) {
            const serialized = serializeNovelMarkdown(view.state.doc);
            lastSerializedRef.current = serialized;
            onChange(serialized);
          }
          return false;
        },
      },
    },
    onUpdate: ({ editor: instance }) => {
      if (isApplyingExternalRef.current || isComposingRef.current) {
        return;
      }
      const serialized = serializeNovelMarkdown(instance.state.doc);
      if (serialized !== lastSerializedRef.current) {
        lastSerializedRef.current = serialized;
        onChange(serialized);
      }
    },
  });

  // Sync incoming document body when chapter changes or explicit external reload occurs.
  // Never interrupts an active Chinese IME composition session.
  useEffect(() => {
    if (!editor || isComposingRef.current) return;
    if (lastAppliedKeyRef.current === documentKey) return;

    isApplyingExternalRef.current = true;
    try {
      const pmDoc = parseNovelMarkdown(editor.schema, markdownBody);
      const tr = editor.state.tr.replaceWith(
        0,
        editor.state.doc.content.size,
        pmDoc.content
      );
      tr.setMeta("addToHistory", false);
      editor.view.dispatch(tr);
      lastAppliedKeyRef.current = documentKey;
      lastSerializedRef.current = serializeNovelMarkdown(editor.state.doc);
    } finally {
      isApplyingExternalRef.current = false;
    }
  }, [editor, documentKey, markdownBody]);

  // Jump to and select quoted text when clicked in the Reviews drawer
  useEffect(() => {
    if (!editor || !highlightQuote?.text) return;
    const rawNeedle = highlightQuote.text.trim();
    if (!rawNeedle) return;

    const candidates = [rawNeedle];
    if (rawNeedle.length > 16) {
      candidates.push(rawNeedle.slice(0, 16));
    }
    if (rawNeedle.length > 10) {
      candidates.push(rawNeedle.slice(0, 10));
    }

    let matchRange: { from: number; to: number } | null = null;

    for (const needle of candidates) {
      editor.state.doc.descendants((node, pos) => {
        if (matchRange) return false;
        if (!node.isTextblock) return true;
        const blockText = node.textContent;
        const idx = blockText.indexOf(needle);
        if (idx !== -1) {
          const from = pos + 1 + idx;
          const to = from + needle.length;
          matchRange = { from, to };
          return false;
        }
        return true;
      });
      if (matchRange) break;
    }

    if (matchRange) {
      const { from, to } = matchRange;
      editor.chain().focus().setTextSelection({ from, to }).run();
      try {
        const domAt = editor.view.domAtPos(from);
        const el =
          domAt.node instanceof Element
            ? domAt.node
            : domAt.node.parentElement;
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
      } catch {
        // Fallback if DOM node cannot be scrolled
      }
      onQuoteJumpResult?.(true);
    } else {
      onQuoteJumpResult?.(false);
    }
  }, [editor, highlightQuote, onQuoteJumpResult]);

  if (!editor) {
    return (
      <div className="py-12 text-center text-sm text-stone-400">
        正在初始化编辑器…
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      {/* 极简格式化工具条（仅限受限小说 AST 节点） */}
      <div className="mb-6 flex items-center gap-1 border-b border-stone-200/80 pb-2 text-stone-500">
        <ToolbarButton
          active={editor.isActive("heading", { level: 2 })}
          title="小节标题 (H2)"
          onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
        >
          <Heading2 className="h-4 w-4" />
        </ToolbarButton>
        <ToolbarButton
          active={editor.isActive("heading", { level: 3 })}
          title="次级标题 (H3)"
          onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
        >
          <Heading3 className="h-4 w-4" />
        </ToolbarButton>
        <div className="mx-1 h-4 w-px bg-stone-200" />
        <ToolbarButton
          active={editor.isActive("bold")}
          title="加粗"
          onClick={() => editor.chain().focus().toggleBold().run()}
        >
          <Bold className="h-4 w-4" />
        </ToolbarButton>
        <ToolbarButton
          active={editor.isActive("italic")}
          title="斜体"
          onClick={() => editor.chain().focus().toggleItalic().run()}
        >
          <Italic className="h-4 w-4" />
        </ToolbarButton>
        <ToolbarButton
          active={editor.isActive("blockquote")}
          title="引用块"
          onClick={() => editor.chain().focus().toggleBlockquote().run()}
        >
          <Quote className="h-4 w-4" />
        </ToolbarButton>
        <ToolbarButton
          active={false}
          title="场景分割线 (***)"
          onClick={() => editor.chain().focus().setHorizontalRule().run()}
        >
          <Minus className="h-4 w-4" />
        </ToolbarButton>
      </div>

      <div className={cn(language === "zh" ? "prose-zh" : "prose-en")}>
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}

interface ToolbarButtonProps {
  active: boolean;
  title: string;
  onClick: () => void;
  children: React.ReactNode;
}

function ToolbarButton({ active, title, onClick, children }: ToolbarButtonProps) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={cn(
        "inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors",
        active
          ? "bg-stone-900 text-stone-50"
          : "hover:bg-stone-200/70 hover:text-stone-900"
      )}
    >
      {children}
    </button>
  );
}
