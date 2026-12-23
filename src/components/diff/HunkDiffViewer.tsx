import {
  AlertTriangle,
  Ban,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  RotateCcw,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import {
  computeParagraphHunks,
  findBannedPhrasesInText,
  mergeSelectedHunks,
  splitTextWithBannedHighlights,
  type HunkDecision,
  type InlineDiffToken,
  type ParagraphHunk,
} from "@/lib/diffEngine";

interface HunkDiffViewerProps {
  originalBody: string;
  proposedBody: string;
  bannedPhrases: string[];
  confirmLabel?: string;
  busy?: boolean;
  onConfirmMerge: (mergedBody: string) => void;
  onAddBannedPhrase: (phrase: string) => Promise<void>;
}

export function HunkDiffViewer({
  originalBody,
  proposedBody,
  bannedPhrases,
  confirmLabel = "合并采纳选中段落",
  busy = false,
  onConfirmMerge,
  onAddBannedPhrase,
}: HunkDiffViewerProps) {
  const hunks = useMemo(
    () => computeParagraphHunks(originalBody, proposedBody),
    [originalBody, proposedBody]
  );

  const changedHunks = useMemo(
    () => hunks.filter((h) => h.kind !== "unchanged"),
    [hunks]
  );

  const [decisions, setDecisions] = useState<Record<string, HunkDecision>>({});
  const [expandedUnchanged, setExpandedUnchanged] = useState<Record<string, boolean>>({});
  const [selectedPhrase, setSelectedPhrase] = useState<string>("");
  const [addingPhrase, setAddingPhrase] = useState(false);

  // Default all changed hunks to "accept" when proposal changes
  useEffect(() => {
    const initial: Record<string, HunkDecision> = {};
    for (const h of changedHunks) {
      initial[h.id] = "accept";
    }
    setDecisions(initial);
    setSelectedPhrase("");
  }, [changedHunks]);

  const acceptedCount = useMemo(
    () => changedHunks.filter((h) => (decisions[h.id] ?? "accept") === "accept").length,
    [changedHunks, decisions]
  );

  const bannedHitsInProposal = useMemo(
    () => findBannedPhrasesInText(proposedBody, bannedPhrases),
    [proposedBody, bannedPhrases]
  );

  function setAllDecisions(decision: HunkDecision) {
    const next: Record<string, HunkDecision> = {};
    for (const h of changedHunks) {
      next[h.id] = decision;
    }
    setDecisions(next);
  }

  function handleSelectionCapture() {
    const sel = window.getSelection()?.toString().trim() ?? "";
    if (sel.length >= 2 && sel.length <= 28 && !sel.includes("\n")) {
      setSelectedPhrase(sel);
    } else {
      setSelectedPhrase("");
    }
  }

  async function handleBlacklistSelected() {
    if (!selectedPhrase) return;
    setAddingPhrase(true);
    try {
      await onAddBannedPhrase(selectedPhrase);
      setSelectedPhrase("");
      window.getSelection()?.removeAllRanges();
    } finally {
      setAddingPhrase(false);
    }
  }

  function handleConfirm() {
    const merged = mergeSelectedHunks(hunks, decisions);
    onConfirmMerge(merged);
  }

  return (
    <div className="flex flex-col gap-4" onMouseUp={handleSelectionCapture}>
      {/* 顶部汇总与快捷操作栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-medium text-stone-700">
            共 <strong className="font-mono text-stone-950">{changedHunks.length}</strong>{" "}
            处段落差异 · 已采纳{" "}
            <strong className="font-mono text-emerald-700">{acceptedCount}</strong> 处
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setAllDecisions("accept")}
              className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-white px-2 py-1 text-[11px] text-stone-700 hover:bg-stone-100"
            >
              <CheckCheck className="h-3 w-3 text-emerald-600" />
              全部采纳
            </button>
            <button
              type="button"
              onClick={() => setAllDecisions("keep")}
              className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-white px-2 py-1 text-[11px] text-stone-700 hover:bg-stone-100"
            >
              <RotateCcw className="h-3 w-3 text-stone-500" />
              全部保留原文
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {selectedPhrase && (
            <button
              type="button"
              disabled={addingPhrase}
              onClick={() => void handleBlacklistSelected()}
              className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-900 transition hover:bg-amber-100"
            >
              <Ban className="h-3 w-3 text-amber-700" />
              拉黑“{selectedPhrase.length > 10 ? `${selectedPhrase.slice(0, 10)}…` : selectedPhrase}”
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={handleConfirm}
            className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-stone-800 disabled:opacity-50"
          >
            <Check className="h-3.5 w-3.5" />
            {busy ? "写入中…" : confirmLabel}
          </button>
        </div>
      </div>

      {/* AI 腔禁用词命中总提醒 */}
      {bannedHitsInProposal.length > 0 && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <span className="font-semibold">
              检测到 {bannedHitsInProposal.length} 个禁用词（AI 腔套话）：
            </span>
            <span className="ml-1 font-mono text-[11px]">
              {bannedHitsInProposal.join("、")}
            </span>
            <span className="ml-1.5 text-amber-800">
              — 已在下方用琥珀色波浪线标出；划选任意新套话可一键加入禁用词表。
            </span>
          </div>
        </div>
      )}

      {changedHunks.length === 0 ? (
        <div className="rounded-xl border border-stone-200 bg-white p-6 text-center text-xs text-stone-500">
          提案正文与当前磁盘正文内容完全一致，无差异块。
        </div>
      ) : (
        <div className="space-y-3">
          {hunks.map((hunk) => {
            if (hunk.kind === "unchanged") {
              const isOpen = Boolean(expandedUnchanged[hunk.id]);
              return (
                <div
                  key={hunk.id}
                  className="rounded-xl border border-stone-200/70 bg-stone-50/50 text-xs text-stone-500"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedUnchanged((prev) => ({
                        ...prev,
                        [hunk.id]: !prev[hunk.id],
                      }))
                    }
                    className="flex w-full items-center gap-1.5 px-3 py-2 text-left hover:text-stone-800"
                  >
                    {isOpen ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    <span>未改动段落（{hunk.originalParagraphs.length} 段）</span>
                  </button>
                  {isOpen && (
                    <div className="space-y-2 border-t border-stone-200/60 px-4 py-3 font-serif text-sm leading-relaxed text-stone-600">
                      {hunk.originalParagraphs.map((p, idx) => (
                        <p key={idx}>{p}</p>
                      ))}
                    </div>
                  )}
                </div>
              );
            }

            const decision = decisions[hunk.id] ?? "accept";
            return (
              <ChangedHunkCard
                key={hunk.id}
                hunk={hunk}
                decision={decision}
                bannedPhrases={bannedPhrases}
                onChangeDecision={(next) =>
                  setDecisions((prev) => ({ ...prev, [hunk.id]: next }))
                }
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

function ChangedHunkCard({
  hunk,
  decision,
  bannedPhrases,
  onChangeDecision,
}: {
  hunk: ParagraphHunk;
  decision: HunkDecision;
  bannedPhrases: string[];
  onChangeDecision: (next: HunkDecision) => void;
}) {
  const kindMeta =
    hunk.kind === "added"
      ? { label: "新增段落", color: "bg-emerald-100 text-emerald-800" }
      : hunk.kind === "removed"
        ? { label: "删除段落", color: "bg-rose-100 text-rose-800" }
        : { label: "润色修改", color: "bg-sky-100 text-sky-800" };

  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border bg-white transition",
        decision === "accept"
          ? "border-emerald-300 shadow-xs"
          : "border-stone-200 opacity-85"
      )}
    >
      <div className="flex items-center justify-between border-b border-stone-100 bg-stone-50/70 px-3.5 py-2 text-xs">
        <span className={cn("rounded px-2 py-0.5 text-[11px] font-medium", kindMeta.color)}>
          {kindMeta.label}
        </span>

        <div className="inline-flex rounded-lg border border-stone-200 bg-white p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => onChangeDecision("accept")}
            className={cn(
              "rounded-md px-2.5 py-1 font-medium transition",
              decision === "accept"
                ? "bg-emerald-600 text-white"
                : "text-stone-600 hover:text-stone-900"
            )}
          >
            采纳提案
          </button>
          <button
            type="button"
            onClick={() => onChangeDecision("keep")}
            className={cn(
              "rounded-md px-2.5 py-1 font-medium transition",
              decision === "keep"
                ? "bg-stone-800 text-white"
                : "text-stone-600 hover:text-stone-900"
            )}
          >
            保留原文
          </button>
        </div>
      </div>

      {/* 块内字符级精确行内 Diff + 禁用词琥珀色波浪高亮 */}
      <div className="space-y-2.5 px-4 py-3.5 font-serif text-[15px] leading-8 text-stone-800">
        {hunk.inlineRows.map((row, rowIdx) => (
          <p key={rowIdx} className="whitespace-pre-wrap">
            {row.map((token, tokIdx) => (
              <InlineTokenSpan
                key={tokIdx}
                token={token}
                bannedPhrases={bannedPhrases}
              />
            ))}
          </p>
        ))}
      </div>
    </div>
  );
}

function InlineTokenSpan({
  token,
  bannedPhrases,
}: {
  token: InlineDiffToken;
  bannedPhrases: string[];
}) {
  if (token.type === "delete") {
    return (
      <del className="rounded bg-rose-100/90 px-0.5 text-rose-800 line-through decoration-rose-400">
        {token.text}
      </del>
    );
  }

  const segments = splitTextWithBannedHighlights(token.text, bannedPhrases);

  return (
    <span
      className={cn(
        token.type === "insert" && "rounded bg-emerald-100/80 px-0.5 text-emerald-950"
      )}
    >
      {segments.map((seg, i) =>
        seg.bannedPhrase ? (
          <mark
            key={i}
            title={`命中禁用词（AI 腔）: ${seg.bannedPhrase}`}
            className="rounded bg-amber-200/90 px-0.5 text-amber-950 underline decoration-amber-600 decoration-wavy underline-offset-4"
          >
            {seg.text}
          </mark>
        ) : (
          <span key={i}>{seg.text}</span>
        )
      )}
    </span>
  );
}
