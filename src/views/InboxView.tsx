import {
  AlertTriangle,
  Archive,
  Ban,
  Check,
  ExternalLink,
  FileWarning,
  Inbox,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { HunkDiffViewer } from "@/components/diff/HunkDiffViewer";
import { cn } from "@/lib/cn";
import {
  findBannedPhrasesInText,
  splitTextWithBannedHighlights,
} from "@/lib/diffEngine";
import type { ProposalType } from "@/lib/schemas";
import {
  archiveProposal,
  atomicWriteText,
  readTextWithHash,
} from "@/lib/tauriApi";
import {
  appendBannedPhraseYaml,
  applyStatePatchToVaultDocs,
  extractBlueprintFromProposal,
  markProposalStatus,
  mergeFrontmatterAndBody,
  parseBannedPhrasesYaml,
  parseChapterDocument,
  parseProposalContent,
  serializeBlueprintYaml,
  type ParsedProposal,
} from "@/lib/yamlMerge";

interface InboxViewProps {
  pendingProposalPaths: string[];
  fsRefreshTick: number;
  onVaultMutated: () => void;
  onJumpToChapterReview: (chapterId: string) => void;
}

interface LoadedProposalEntry {
  relPath: string;
  fileName: string;
  proposal: ParsedProposal | null;
  parseError: string | null;
}

interface TargetChapterDiskState {
  exists: boolean;
  rawFrontmatter: string | null;
  body: string;
  sha256: string;
}

const TYPE_BADGES: Record<ProposalType, { label: string; style: string }> = {
  draft: { label: "初稿", style: "bg-amber-100 text-amber-800" },
  revision: { label: "改稿", style: "bg-sky-100 text-sky-800" },
  review: { label: "批注", style: "bg-purple-100 text-purple-800" },
  blueprint: { label: "蓝图", style: "bg-teal-100 text-teal-800" },
  state_patch: { label: "状态补丁", style: "bg-emerald-100 text-emerald-800" },
};

export function InboxView({
  pendingProposalPaths,
  fsRefreshTick,
  onVaultMutated,
  onJumpToChapterReview,
}: InboxViewProps) {
  const [entries, setEntries] = useState<LoadedProposalEntry[]>([]);
  const [selectedRelPath, setSelectedRelPath] = useState<string | null>(null);
  const [bannedPhrases, setBannedPhrases] = useState<string[]>([]);
  const [bannedRaw, setBannedRaw] = useState<string | null>(null);
  const [bannedSha, setBannedSha] = useState<string>("");

  const [targetChapterDisk, setTargetChapterDisk] = useState<TargetChapterDiskState | null>(null);
  const [existingForeshadowRaw, setExistingForeshadowRaw] = useState<string | null>(null);
  const [existingForeshadowSha, setExistingForeshadowSha] = useState<string>("");

  const [busy, setBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [draftSelection, setDraftSelection] = useState<string>("");

  const loadBannedPhrases = useCallback(async () => {
    try {
      const file = await readTextWithHash("style/banned-phrases.yaml");
      setBannedRaw(file.content);
      setBannedSha(file.sha256);
      setBannedPhrases(parseBannedPhrasesYaml(file.content));
    } catch {
      setBannedRaw(null);
      setBannedSha("");
      setBannedPhrases([]);
    }
  }, []);

  const loadAllProposals = useCallback(async () => {
    const sorted = [...pendingProposalPaths].sort((a, b) => b.localeCompare(a));
    const list: LoadedProposalEntry[] = [];

    for (const relPath of sorted) {
      const fileName = relPath.split("/").pop() ?? relPath;
      try {
        const file = await readTextWithHash(relPath);
        const proposal = parseProposalContent(relPath, file.content);
        list.push({ relPath, fileName, proposal, parseError: null });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        list.push({ relPath, fileName, proposal: null, parseError: msg });
      }
    }

    setEntries(list);
    setSelectedRelPath((prev) => {
      if (prev && list.some((e) => e.relPath === prev)) return prev;
      return list[0]?.relPath ?? null;
    });
  }, [pendingProposalPaths]);

  useEffect(() => {
    void loadAllProposals();
    void loadBannedPhrases();
  }, [loadAllProposals, loadBannedPhrases, fsRefreshTick]);

  const selectedEntry = useMemo(
    () => entries.find((e) => e.relPath === selectedRelPath) ?? null,
    [entries, selectedRelPath]
  );

  // Load target disk context (chapter or foreshadowing) whenever selection changes
  useEffect(() => {
    setActionError(null);
    setDraftSelection("");
    const proposal = selectedEntry?.proposal;
    if (!proposal) {
      setTargetChapterDisk(null);
      return;
    }

    const chapterId = proposal.meta.target_chapter;
    if (proposal.meta.type === "draft" || proposal.meta.type === "revision") {
      readTextWithHash(`chapters/${chapterId}.md`)
        .then((file) => {
          const parsed = parseChapterDocument(file.content, chapterId);
          setTargetChapterDisk({
            exists: true,
            rawFrontmatter: parsed.rawFrontmatter,
            body: parsed.body,
            sha256: file.sha256,
          });
        })
        .catch(() => {
          setTargetChapterDisk({
            exists: false,
            rawFrontmatter: null,
            body: "",
            sha256: "",
          });
        });
    } else if (proposal.meta.type === "state_patch") {
      readTextWithHash("state/foreshadowing.yaml")
        .then((file) => {
          setExistingForeshadowRaw(file.content);
          setExistingForeshadowSha(file.sha256);
        })
        .catch(() => {
          setExistingForeshadowRaw(null);
          setExistingForeshadowSha("");
        });
    }
  }, [selectedEntry, fsRefreshTick]);

  const handleAddBannedPhrase = useCallback(
    async (phrase: string) => {
      const { updatedYaml, added, phrases } = appendBannedPhraseYaml(bannedRaw, phrase);
      if (!added) return;
      const res = await atomicWriteText(
        "style/banned-phrases.yaml",
        updatedYaml,
        bannedSha || undefined
      );
      setBannedRaw(updatedYaml);
      setBannedSha(res.sha256);
      setBannedPhrases(phrases);
      setActionMessage(`已将「${phrase}」加入禁用词表 style/banned-phrases.yaml`);
    },
    [bannedRaw, bannedSha]
  );

  async function handleAcceptTextBody(proposal: ParsedProposal, mergedBody: string) {
    setBusy(true);
    setActionError(null);
    try {
      const chId = proposal.meta.target_chapter;
      const relPath = `chapters/${chId}.md`;
      const nowIso = new Date().toISOString();
      const updatedChapter = mergeFrontmatterAndBody(
        targetChapterDisk?.rawFrontmatter ?? null,
        {
          id: chId,
          status: proposal.meta.type === "draft" ? "draft" : "revising",
          updated_at: nowIso,
        },
        mergedBody
      );

      await atomicWriteText(
        relPath,
        updatedChapter,
        targetChapterDisk?.exists ? targetChapterDisk.sha256 : undefined
      );

      const acceptedProposal = markProposalStatus(proposal, "accepted");
      await archiveProposal(proposal.relPath, acceptedProposal);
      setActionMessage(`已采纳并写入 ${relPath}，原提案已归档。`);
      onVaultMutated();
    } catch (err) {
      setActionError(formatUnknownError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleAcceptBlueprint(proposal: ParsedProposal) {
    setBusy(true);
    setActionError(null);
    try {
      const bp = extractBlueprintFromProposal(proposal);
      const yaml = serializeBlueprintYaml(bp);
      const targetRel = `blueprints/${bp.chapter_id}.yaml`;
      await atomicWriteText(targetRel, yaml);
      await archiveProposal(proposal.relPath, markProposalStatus(proposal, "accepted"));
      setActionMessage(`已采纳蓝图并写入 ${targetRel}，原提案已归档。`);
      onVaultMutated();
    } catch (err) {
      setActionError(formatUnknownError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleAcceptStatePatch(proposal: ParsedProposal) {
    setBusy(true);
    setActionError(null);
    try {
      const applied = applyStatePatchToVaultDocs(proposal, existingForeshadowRaw);
      await atomicWriteText(applied.snapshotRelPath, applied.snapshotYaml);
      if (applied.foreshadowingChanged) {
        await atomicWriteText(
          "state/foreshadowing.yaml",
          applied.updatedForeshadowingYaml,
          existingForeshadowSha || undefined
        );
      }
      await archiveProposal(proposal.relPath, markProposalStatus(proposal, "accepted"));
      setActionMessage(
        `已写入快照 ${applied.snapshotRelPath}${applied.foreshadowingChanged ? " 并无损更新 state/foreshadowing.yaml" : ""}，提案已归档。`
      );
      onVaultMutated();
    } catch (err) {
      setActionError(formatUnknownError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRejectOrArchive(
    entry: LoadedProposalEntry,
    status: "accepted" | "rejected"
  ) {
    setBusy(true);
    setActionError(null);
    try {
      const updated = entry.proposal
        ? markProposalStatus(entry.proposal, status)
        : undefined;
      await archiveProposal(entry.relPath, updated);
      setActionMessage(
        status === "rejected"
          ? `已拒绝并归档 ${entry.fileName}`
          : `已归档 ${entry.fileName}`
      );
      onVaultMutated();
    } catch (err) {
      setActionError(formatUnknownError(err));
    } finally {
      setBusy(false);
    }
  }

  // Precompute preview objects for blueprint & state_patch
  const statePatchPreview = useMemo(() => {
    const p = selectedEntry?.proposal;
    if (!p || p.meta.type !== "state_patch") return null;
    try {
      return {
        result: applyStatePatchToVaultDocs(p, existingForeshadowRaw),
        error: null as string | null,
      };
    } catch (err) {
      return { result: null, error: formatUnknownError(err) };
    }
  }, [selectedEntry, existingForeshadowRaw]);

  const blueprintPreview = useMemo(() => {
    const p = selectedEntry?.proposal;
    if (!p || p.meta.type !== "blueprint") return null;
    try {
      return {
        bp: extractBlueprintFromProposal(p),
        error: null as string | null,
      };
    } catch (err) {
      return { bp: null, error: formatUnknownError(err) };
    }
  }, [selectedEntry]);

  return (
    <div className="flex flex-1 overflow-hidden bg-stone-50">
      {/* 左侧待审提案列表 */}
      <aside className="flex w-76 shrink-0 flex-col border-r border-stone-200 bg-white">
        <div className="flex items-center justify-between border-b border-stone-200 px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
            <Inbox className="h-4 w-4 text-stone-600" />
            <span>清样收件箱</span>
          </div>
          <span className="rounded-full bg-stone-100 px-2 py-0.5 font-mono text-xs text-stone-600">
            {entries.length}
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-2.5">
          {entries.length === 0 ? (
            <div className="px-3 py-10 text-center text-xs leading-relaxed text-stone-400">
              收件箱已清空。外部 Agent 向{" "}
              <code className="font-mono">proposals/</code> 写入新提案时会自动出现在这里。
            </div>
          ) : (
            <ul className="space-y-1.5">
              {entries.map((entry) => {
                const isSelected = entry.relPath === selectedRelPath;
                const typeBadge = entry.proposal
                  ? TYPE_BADGES[entry.proposal.meta.type]
                  : { label: "格式异常", style: "bg-red-100 text-red-700" };

                return (
                  <li key={entry.relPath}>
                    <button
                      type="button"
                      onClick={() => setSelectedRelPath(entry.relPath)}
                      className={cn(
                        "flex w-full flex-col gap-1 rounded-xl border p-3 text-left transition",
                        isSelected
                          ? "border-stone-900 bg-stone-50 shadow-xs"
                          : "border-stone-200/80 bg-white hover:border-stone-300"
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={cn(
                            "rounded px-1.5 py-0.5 text-[10px] font-semibold",
                            typeBadge.style
                          )}
                        >
                          {typeBadge.label}
                        </span>
                        <span className="font-mono text-[10px] text-stone-400">
                          {entry.proposal?.meta.target_chapter ?? "?"}
                        </span>
                      </div>
                      <div className="line-clamp-2 text-xs font-medium text-stone-800">
                        {entry.proposal?.meta.summary || entry.fileName}
                      </div>
                      <div className="truncate font-mono text-[10px] text-stone-400">
                        {entry.fileName}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>

      {/* 右侧提案审阅与采纳工作区 */}
      <section className="flex min-w-0 flex-1 flex-col overflow-y-auto px-6 py-5">
        {actionMessage && (
          <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900">
            {actionMessage}
          </div>
        )}
        {actionError && (
          <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
            {actionError}
          </div>
        )}

        {!selectedEntry ? (
          <div className="flex flex-1 items-center justify-center text-sm text-stone-400">
            请选择左侧一条待审提案进行核对与采纳。
          </div>
        ) : selectedEntry.parseError || !selectedEntry.proposal ? (
          <div className="mx-auto w-full max-w-3xl rounded-2xl border border-red-200 bg-white p-6">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-red-700">
              <FileWarning className="h-4 w-4" />
              <span>提案解析失败：{selectedEntry.fileName}</span>
            </div>
            <p className="mb-4 font-mono text-xs text-red-600">
              {selectedEntry.parseError}
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRejectOrArchive(selectedEntry, "rejected")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100"
            >
              <XCircle className="h-3.5 w-3.5" />
              拒绝并移入归档
            </button>
          </div>
        ) : (
          <div className="mx-auto w-full max-w-4xl space-y-4">
            {/* 提案元信息头 */}
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-stone-200 bg-white p-4">
              <div>
                <div className="mb-1 flex items-center gap-2">
                  <span
                    className={cn(
                      "rounded px-2 py-0.5 text-[11px] font-semibold",
                      TYPE_BADGES[selectedEntry.proposal.meta.type].style
                    )}
                  >
                    {TYPE_BADGES[selectedEntry.proposal.meta.type].label}
                  </span>
                  <span className="font-mono text-xs text-stone-500">
                    目标章节：{selectedEntry.proposal.meta.target_chapter}
                  </span>
                  <span className="font-mono text-[11px] text-stone-400">
                    {selectedEntry.proposal.meta.created_at}
                  </span>
                </div>
                <h2 className="text-base font-semibold text-stone-900">
                  {selectedEntry.proposal.meta.summary || selectedEntry.fileName}
                </h2>
                <p className="mt-0.5 font-mono text-[11px] text-stone-400">
                  {selectedEntry.relPath}
                </p>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRejectOrArchive(selectedEntry, "rejected")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-3 py-1.5 text-xs font-medium text-stone-600 transition hover:border-red-300 hover:bg-red-50 hover:text-red-700"
              >
                <XCircle className="h-3.5 w-3.5" />
                拒绝并归档
              </button>
            </div>

            {/* 1. REVISION 审校：base_sha256 陈旧检测 + 双层 HunkDiffViewer */}
            {selectedEntry.proposal.meta.type === "revision" && (
              <>
                {selectedEntry.proposal.meta.base_sha256 &&
                  targetChapterDisk?.exists &&
                  selectedEntry.proposal.meta.base_sha256.toLowerCase() !==
                    targetChapterDisk.sha256.toLowerCase() && (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                      <div>
                        <div className="font-semibold">
                          陈旧改稿提醒（base_sha256 与当前磁盘正文不一致）
                        </div>
                        <p className="mt-0.5 text-amber-800">
                          你在提交润色后又手动修改过本章正文。下方 Diff 已以当前磁盘正文作为基准对比，请逐段核对，避免误覆盖刚改好的句子。
                        </p>
                      </div>
                    </div>
                  )}

                <HunkDiffViewer
                  originalBody={targetChapterDisk?.body ?? ""}
                  proposedBody={selectedEntry.proposal.body}
                  bannedPhrases={bannedPhrases}
                  confirmLabel="合入选中段落并归档"
                  busy={busy}
                  onConfirmMerge={(merged) =>
                    void handleAcceptTextBody(selectedEntry.proposal!, merged)
                  }
                  onAddBannedPhrase={handleAddBannedPhrase}
                />
              </>
            )}

            {/* 2. DRAFT 审校：若目标章节非空强制切 Diff 防静默覆写 */}
            {selectedEntry.proposal.meta.type === "draft" && (
              <>
                {targetChapterDisk?.body.trim() ? (
                  <>
                    <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                      <div>
                        <div className="font-semibold">
                          防静默覆写保护：目标章节已有正文内容
                        </div>
                        <p className="mt-0.5 text-amber-800">
                          已自动切换为逐段 Diff 对比模式，你可以按段落块自由决定采纳新初稿或保留已有手写内容。
                        </p>
                      </div>
                    </div>
                    <HunkDiffViewer
                      originalBody={targetChapterDisk.body}
                      proposedBody={selectedEntry.proposal.body}
                      bannedPhrases={bannedPhrases}
                      confirmLabel="按勾选结果写入章节并归档"
                      busy={busy}
                      onConfirmMerge={(merged) =>
                        void handleAcceptTextBody(selectedEntry.proposal!, merged)
                      }
                      onAddBannedPhrase={handleAddBannedPhrase}
                    />
                  </>
                ) : (
                  <div
                    className="rounded-2xl border border-stone-200 bg-white p-5"
                    onMouseUp={() => {
                      const sel = window.getSelection()?.toString().trim() ?? "";
                      setDraftSelection(
                        sel.length >= 2 && sel.length <= 28 && !sel.includes("\n")
                          ? sel
                          : ""
                      );
                    }}
                  >
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
                      <div className="text-xs text-stone-500">
                        目标章节正文当前为空，可直接一键采纳为初稿。
                      </div>
                      <div className="flex items-center gap-2">
                        {draftSelection && (
                          <button
                            type="button"
                            onClick={() => {
                              void handleAddBannedPhrase(draftSelection);
                              setDraftSelection("");
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
                          >
                            <Ban className="h-3 w-3" />
                            拉黑“{draftSelection}”
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleAcceptTextBody(
                              selectedEntry.proposal!,
                              selectedEntry.proposal!.body
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                        >
                          <Check className="h-3.5 w-3.5" />
                          采纳为初稿并归档
                        </button>
                      </div>
                    </div>

                    {findBannedPhrasesInText(selectedEntry.proposal.body, bannedPhrases)
                      .length > 0 && (
                      <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        初稿命中禁用词：
                        {findBannedPhrasesInText(
                          selectedEntry.proposal.body,
                          bannedPhrases
                        ).join("、")}
                      </div>
                    )}

                    <div className="space-y-3 font-serif text-[15px] leading-8 text-stone-800">
                      {selectedEntry.proposal.body
                        .replace(/\r\n/g, "\n")
                        .split(/\n{2,}/)
                        .map((para, i) => (
                          <p key={i} className="indent-8">
                            {splitTextWithBannedHighlights(para, bannedPhrases).map(
                              (seg, j) =>
                                seg.bannedPhrase ? (
                                  <mark
                                    key={j}
                                    className="rounded bg-amber-200 px-0.5 text-amber-950 underline decoration-amber-600 decoration-wavy underline-offset-4"
                                  >
                                    {seg.text}
                                  </mark>
                                ) : (
                                  <span key={j}>{seg.text}</span>
                                )
                            )}
                          </p>
                        ))}
                    </div>
                  </div>
                )}
              </>
            )}

            {/* 3. REVIEW 审稿批注报告 */}
            {selectedEntry.proposal.meta.type === "review" && (
              <div className="rounded-2xl border border-stone-200 bg-white p-5">
                <div className="mb-4 flex items-center justify-between border-b border-stone-100 pb-3">
                  <span className="text-xs text-stone-500">
                    推荐在写作台右侧批注抽屉对照正文逐条精修，支持点击原文摘录定位跳转。
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onJumpToChapterReview(selectedEntry.proposal!.meta.target_chapter)
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      在写作台对照修改
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRejectOrArchive(selectedEntry, "accepted")}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-3 py-1.5 text-xs text-stone-700 hover:bg-stone-100"
                    >
                      <Archive className="h-3.5 w-3.5" />
                      已阅归档
                    </button>
                  </div>
                </div>
                <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-stone-700">
                  {selectedEntry.proposal.body}
                </pre>
              </div>
            )}

            {/* 4. BLUEPRINT 蓝图提案 */}
            {selectedEntry.proposal.meta.type === "blueprint" && (
              <div className="rounded-2xl border border-stone-200 bg-white p-5 text-xs">
                {blueprintPreview?.error || !blueprintPreview?.bp ? (
                  <p className="text-red-600">
                    蓝图 Schema 校验失败：{blueprintPreview?.error}
                  </p>
                ) : (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between border-b border-stone-100 pb-3">
                      <span className="font-mono text-stone-500">
                        将写入 blueprints/{blueprintPreview.bp.chapter_id}.yaml
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleAcceptBlueprint(selectedEntry.proposal!)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" />
                        采纳蓝图并归档
                      </button>
                    </div>
                    <div>
                      <span className="font-semibold text-stone-700">本章目标：</span>
                      <span className="text-stone-800">{blueprintPreview.bp.goal}</span>
                    </div>
                    <div className="flex gap-4 text-stone-600">
                      <span>POV: {blueprintPreview.bp.pov || "-"}</span>
                      <span>地点: {blueprintPreview.bp.location || "-"}</span>
                    </div>
                    <div>
                      <div className="mb-1 font-semibold text-stone-700">剧情节拍：</div>
                      <ol className="list-decimal space-y-1 pl-5 text-stone-700">
                        {blueprintPreview.bp.beats.map((b, i) => (
                          <li key={i}>{b.text}</li>
                        ))}
                      </ol>
                    </div>
                    <div>
                      <span className="font-semibold text-stone-700">章末钩子：</span>
                      <span className="text-stone-800">{blueprintPreview.bp.hook}</span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 5. STATE_PATCH 状态与伏笔补丁 */}
            {selectedEntry.proposal.meta.type === "state_patch" && (
              <div className="rounded-2xl border border-stone-200 bg-white p-5 text-xs">
                {statePatchPreview?.error || !statePatchPreview?.result ? (
                  <p className="text-red-600">
                    状态补丁 Zod 校验失败：{statePatchPreview?.error}
                  </p>
                ) : (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between border-b border-stone-100 pb-3">
                      <span className="font-mono text-stone-500">
                        Zod 校验通过 · 目标快照 {statePatchPreview.result.snapshotRelPath}
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleAcceptStatePatch(selectedEntry.proposal!)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" />
                        校验合并状态并归档
                      </button>
                    </div>

                    <div className="rounded-xl bg-stone-50 p-3 space-y-1.5">
                      <div>
                        <span className="font-semibold text-stone-700">故事时间：</span>
                        {statePatchPreview.result.payload.snapshot.in_story_time}
                      </div>
                      <div>
                        <span className="font-semibold text-stone-700">单章摘要：</span>
                        {statePatchPreview.result.payload.snapshot.summary}
                      </div>
                    </div>

                    {Object.keys(statePatchPreview.result.payload.snapshot.character_deltas)
                      .length > 0 && (
                      <div>
                        <div className="mb-1.5 font-semibold text-stone-700">人物状态增量</div>
                        <div className="space-y-2">
                          {Object.entries(
                            statePatchPreview.result.payload.snapshot.character_deltas
                          ).map(([charId, delta]) => (
                            <div
                              key={charId}
                              className="rounded-lg border border-stone-200 p-2.5"
                            >
                              <div className="font-mono font-semibold text-stone-900">
                                {charId}
                              </div>
                              <div className="mt-1 space-y-0.5 text-stone-600">
                                {delta.location && <div>位置：{delta.location}</div>}
                                {delta.status && <div>状态：{delta.status}</div>}
                                {delta.inventory_add.length > 0 && (
                                  <div className="text-emerald-700">
                                    + 获得物品：{delta.inventory_add.join("、")}
                                  </div>
                                )}
                                {delta.inventory_remove.length > 0 && (
                                  <div className="text-rose-700">
                                    - 失去物品：{delta.inventory_remove.join("、")}
                                  </div>
                                )}
                                {delta.goal_shift && <div>目标变化：{delta.goal_shift}</div>}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {statePatchPreview.result.foreshadowingChanged && (
                      <div>
                        <div className="mb-1.5 font-semibold text-stone-700">
                          伏笔变更（CST 无损合并至 state/foreshadowing.yaml）
                        </div>
                        <ul className="space-y-1.5">
                          {statePatchPreview.result.payload.foreshadowing.add.map((item) => (
                            <li
                              key={item.id}
                              className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-emerald-900"
                            >
                              + 新增伏笔 <code className="font-mono">{item.id}</code>：
                              {item.title}
                            </li>
                          ))}
                          {statePatchPreview.result.payload.foreshadowing.update.map((upd) => (
                            <li
                              key={upd.id}
                              className="rounded-lg border border-sky-200 bg-sky-50/60 px-3 py-2 text-sky-900"
                            >
                              ~ 更新伏笔 <code className="font-mono">{upd.id}</code>
                              {upd.status ? ` → 状态: ${upd.status}` : ""}
                              {upd.note ? `（${upd.note}）` : ""}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function formatUnknownError(err: unknown): string {
  if (typeof err === "object" && err !== null && "message" in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err);
}
