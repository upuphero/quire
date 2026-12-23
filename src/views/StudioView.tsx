import {
  AlertTriangle,
  BookMarked,
  CheckCircle2,
  FolderSync,
  Inbox,
  Loader2,
  PanelLeft,
  PanelRight,
  Plus,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NovelEditor } from "@/components/editor/NovelEditor";
import { cn } from "@/lib/cn";
import type { ChapterFrontmatter, ChapterStatus, NovelLanguage } from "@/lib/schemas";
import {
  atomicWriteText,
  isConflictError,
  listVaultFiles,
  listenVaultFsChanges,
  readTextWithHash,
} from "@/lib/tauriApi";
import {
  appendChapterToConfigYaml,
  mergeFrontmatterAndBody,
  parseChapterDocument,
  parseNovelConfig,
} from "@/lib/yamlMerge";
import { useUiStore, type ChapterMetaSummary } from "@/stores/uiStore";

const STATUS_LABELS: Record<ChapterStatus, { label: string; badge: string }> = {
  outline: { label: "大纲", badge: "bg-stone-100 text-stone-600" },
  draft: { label: "草稿", badge: "bg-amber-100/80 text-amber-800" },
  revising: { label: "精修", badge: "bg-sky-100 text-sky-800" },
  final: { label: "定稿", badge: "bg-emerald-100 text-emerald-800" },
};

function formatChapterOrder(index: number, lang: NovelLanguage): string {
  return lang === "en" ? `Ch.${index + 1}` : `第 ${index + 1} 章`;
}

type SaveState = "idle" | "dirty" | "saving" | "saved" | "conflict" | "error";

interface ActiveChapterDoc {
  id: string;
  relPath: string;
  rawFrontmatter: string | null;
  frontmatter: ChapterFrontmatter;
  body: string;
  baseSha256: string;
  reloadCounter: number;
}

export function StudioView() {
  const {
    activeVault,
    novelConfig,
    novelConfigRaw,
    novelConfigSha,
    chapterSummaries,
    selectedChapterId,
    leftSidebarOpen,
    rightSidebarOpen,
    languageOverride,
    pendingProposals,
    setNovelConfigState,
    setChapterSummaries,
    upsertChapterSummary,
    setSelectedChapterId,
    toggleLeftSidebar,
    toggleRightSidebar,
    setLanguageOverride,
    setPendingProposals,
    resetVaultState,
  } = useUiStore();

  const [chapterDoc, setChapterDoc] = useState<ActiveChapterDoc | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [externalConflictNotice, setExternalConflictNotice] = useState(false);

  const isDirtyRef = useRef(false);
  const isComposingRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const chapterDocRef = useRef<ActiveChapterDoc | null>(null);

  useEffect(() => {
    chapterDocRef.current = chapterDoc;
  }, [chapterDoc]);

  const refreshPendingProposals = useCallback(async () => {
    try {
      const files = await listVaultFiles("proposals");
      const active = files
        .filter((f) => !f.is_dir && (f.name.endsWith(".md") || f.name.endsWith(".yaml")))
        .map((f) => f.rel_path);
      setPendingProposals(active);
    } catch {
      setPendingProposals([]);
    }
  }, [setPendingProposals]);

  const loadVaultConfigAndTree = useCallback(async () => {
    const cfgFile = await readTextWithHash("novel.config.yaml");
    const parsed = parseNovelConfig(cfgFile.content);
    setNovelConfigState(parsed, cfgFile.content, cfgFile.sha256);

    const allChapterIds = parsed.volumes.flatMap((v) => v.chapters);
    const summaries: Record<string, ChapterMetaSummary> = {};

    await Promise.all(
      allChapterIds.map(async (id) => {
        try {
          const chFile = await readTextWithHash(`chapters/${id}.md`);
          const { frontmatter } = parseChapterDocument(chFile.content, id);
          summaries[id] = {
            id,
            title: frontmatter.title,
            status: frontmatter.status,
            language: frontmatter.language,
          };
        } catch {
          summaries[id] = {
            id,
            title: "未创建正文",
            status: "outline",
          };
        }
      })
    );

    setChapterSummaries(summaries);
    const currentSelected = useUiStore.getState().selectedChapterId;
    if (!currentSelected || !allChapterIds.includes(currentSelected)) {
      setSelectedChapterId(allChapterIds[0] ?? null);
    }
  }, [setNovelConfigState, setChapterSummaries, setSelectedChapterId]);

  const loadChapterById = useCallback(
    async (chapterId: string, bumpCounter = false) => {
      const relPath = `chapters/${chapterId}.md`;
      try {
        const file = await readTextWithHash(relPath);
        const parsed = parseChapterDocument(file.content, chapterId);
        isDirtyRef.current = false;
        setExternalConflictNotice(false);
        setSaveState("saved");
        setSaveError(null);
        setChapterDoc((prev) => ({
          id: chapterId,
          relPath,
          rawFrontmatter: parsed.rawFrontmatter,
          frontmatter: parsed.frontmatter,
          body: parsed.body,
          baseSha256: file.sha256,
          reloadCounter: bumpCounter ? (prev?.reloadCounter ?? 0) + 1 : 0,
        }));
        upsertChapterSummary({
          id: chapterId,
          title: parsed.frontmatter.title,
          status: parsed.frontmatter.status,
          language: parsed.frontmatter.language,
        });
      } catch {
        // Chapter exists in novel.config.yaml but disk file has not been initialized yet
        const nowIso = new Date().toISOString();
        const fallbackFm: ChapterFrontmatter = {
          id: chapterId,
          title: "未命名章节",
          status: "outline",
          language: novelConfig?.default_language ?? "zh",
          updated_at: nowIso,
        };
        isDirtyRef.current = false;
        setExternalConflictNotice(false);
        setSaveState("idle");
        setChapterDoc({
          id: chapterId,
          relPath,
          rawFrontmatter: null,
          frontmatter: fallbackFm,
          body: "",
          baseSha256: "",
          reloadCounter: 0,
        });
      }
    },
    [novelConfig?.default_language, upsertChapterSummary]
  );

  // Initial load on vault mount
  useEffect(() => {
    if (!activeVault) return;
    void loadVaultConfigAndTree();
    void refreshPendingProposals();
  }, [activeVault, loadVaultConfigAndTree, refreshPendingProposals]);

  // Load selected chapter
  useEffect(() => {
    if (!selectedChapterId) {
      setChapterDoc(null);
      return;
    }
    void loadChapterById(selectedChapterId, false);
  }, [selectedChapterId, loadChapterById]);

  // Subscribe to debounced + echo-suppressed Rust file watcher events
  useEffect(() => {
    let unlisten: (() => void) | undefined;

    listenVaultFsChanges(({ paths }) => {
      const lowerPaths = paths.map((p) => p.toLowerCase());

      if (lowerPaths.some((p) => p.startsWith("proposals/"))) {
        void refreshPendingProposals();
      }

      if (lowerPaths.includes("novel.config.yaml")) {
        void loadVaultConfigAndTree();
      }

      const active = chapterDocRef.current;
      if (active && lowerPaths.includes(active.relPath.toLowerCase())) {
        if (!isDirtyRef.current && !isComposingRef.current) {
          // Safe hot-reload when user has no unsaved edits and is not mid-IME composition
          void loadChapterById(active.id, true);
        } else {
          // Never overwrite user edits; show non-blocking conflict banner
          setExternalConflictNotice(true);
          setSaveState("conflict");
        }
      }
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      unlisten?.();
    };
  }, [loadChapterById, loadVaultConfigAndTree, refreshPendingProposals]);

  const flushSave = useCallback(
    async (docToSave: ActiveChapterDoc, forceOverwrite = false) => {
      if (isComposingRef.current && !forceOverwrite) return;

      setSaveState("saving");
      setSaveError(null);

      const updatedAt = new Date().toISOString();
      const nextFm: ChapterFrontmatter = {
        ...docToSave.frontmatter,
        updated_at: updatedAt,
      };
      const fullMarkdown = mergeFrontmatterAndBody(
        docToSave.rawFrontmatter,
        nextFm,
        docToSave.body
      );

      try {
        const res = await atomicWriteText(
          docToSave.relPath,
          fullMarkdown,
          forceOverwrite ? undefined : docToSave.baseSha256 || undefined
        );
        const reparsed = parseChapterDocument(fullMarkdown, docToSave.id);
        isDirtyRef.current = false;
        setExternalConflictNotice(false);
        setSaveState("saved");
        setChapterDoc((prev) =>
          prev && prev.id === docToSave.id
            ? {
                ...prev,
                rawFrontmatter: reparsed.rawFrontmatter,
                frontmatter: reparsed.frontmatter,
                baseSha256: res.sha256,
              }
            : prev
        );
        upsertChapterSummary({
          id: docToSave.id,
          title: nextFm.title,
          status: nextFm.status,
          language: nextFm.language,
        });
      } catch (err) {
        if (isConflictError(err)) {
          setExternalConflictNotice(true);
          setSaveState("conflict");
        } else {
          setSaveState("error");
          setSaveError(
            typeof err === "object" && err !== null && "message" in err
              ? String((err as { message: unknown }).message)
              : String(err)
          );
        }
      }
    },
    [upsertChapterSummary]
  );

  const scheduleAutoSave = useCallback(
    (nextDoc: ActiveChapterDoc) => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      isDirtyRef.current = true;
      setSaveState("dirty");
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        if (!isComposingRef.current) {
          void flushSave(nextDoc, false);
        }
      }, 800);
    },
    [flushSave]
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  const handleBodyChange = useCallback(
    (nextBody: string) => {
      setChapterDoc((prev) => {
        if (!prev) return prev;
        const nextDoc: ActiveChapterDoc = { ...prev, body: nextBody };
        scheduleAutoSave(nextDoc);
        return nextDoc;
      });
    },
    [scheduleAutoSave]
  );

  const handleMetaUpdate = useCallback(
    (patch: Partial<ChapterFrontmatter>) => {
      setChapterDoc((prev) => {
        if (!prev) return prev;
        const nextDoc: ActiveChapterDoc = {
          ...prev,
          frontmatter: { ...prev.frontmatter, ...patch },
        };
        scheduleAutoSave(nextDoc);
        return nextDoc;
      });
    },
    [scheduleAutoSave]
  );

  const handleCreateChapter = useCallback(
    async (volumeIndex: number) => {
      if (!novelConfig || !novelConfigRaw) return;
      try {
        const { updatedYaml, newChapterId } = appendChapterToConfigYaml(
          novelConfigRaw,
          volumeIndex
        );
        const nowIso = new Date().toISOString();
        const initialChapterContent = mergeFrontmatterAndBody(
          null,
          {
            id: newChapterId,
            title: "未命名章节",
            status: "outline",
            language: novelConfig.default_language,
            updated_at: nowIso,
          },
          ""
        );

        await atomicWriteText(`chapters/${newChapterId}.md`, initialChapterContent);
        await atomicWriteText(
          "novel.config.yaml",
          updatedYaml,
          novelConfigSha || undefined
        );

        await loadVaultConfigAndTree();
        setSelectedChapterId(newChapterId);
      } catch (err) {
        setSaveError(
          typeof err === "object" && err !== null && "message" in err
            ? String((err as { message: unknown }).message)
            : String(err)
        );
        setSaveState("error");
      }
    },
    [
      novelConfig,
      novelConfigRaw,
      novelConfigSha,
      loadVaultConfigAndTree,
      setSelectedChapterId,
    ]
  );

  const activeLanguage: NovelLanguage = useMemo(() => {
    if (languageOverride) return languageOverride;
    if (chapterDoc?.frontmatter.language) return chapterDoc.frontmatter.language;
    return novelConfig?.default_language ?? "zh";
  }, [languageOverride, chapterDoc?.frontmatter.language, novelConfig?.default_language]);

  // Compute global 0-based order across all volumes
  const chapterGlobalIndex = useMemo(() => {
    const map = new Map<string, number>();
    let cursor = 0;
    for (const vol of novelConfig?.volumes ?? []) {
      for (const chId of vol.chapters) {
        map.set(chId, cursor++);
      }
    }
    return map;
  }, [novelConfig]);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-stone-50 text-stone-900">
      {/* 左栏：动态卷章目录树 */}
      {leftSidebarOpen && (
        <aside className="flex w-64 shrink-0 flex-col border-r border-stone-200 bg-stone-100/70">
          <div className="flex items-center justify-between border-b border-stone-200 px-3.5 py-3">
            <button
              type="button"
              onClick={resetVaultState}
              title="切换小说目录"
              className="flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-left transition hover:bg-stone-200/70"
            >
              <BookMarked className="h-4 w-4 shrink-0 text-stone-700" />
              <span className="truncate text-sm font-semibold text-stone-900">
                {novelConfig?.title ?? activeVault?.name ?? "Quire"}
              </span>
            </button>
            <button
              type="button"
              onClick={toggleLeftSidebar}
              title="折叠目录栏"
              className="rounded-md p-1 text-stone-500 hover:bg-stone-200/70 hover:text-stone-900"
            >
              <PanelLeft className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-2.5 py-3">
            {(novelConfig?.volumes ?? []).map((vol, volIdx) => (
              <div key={vol.id} className="mb-4">
                <div className="mb-1.5 flex items-center justify-between px-2">
                  <span className="truncate text-xs font-semibold tracking-wide text-stone-500">
                    {vol.title}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCreateChapter(volIdx)}
                    title="在此卷末尾新建章节"
                    className="rounded p-0.5 text-stone-400 transition hover:bg-stone-200 hover:text-stone-900"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>

                <ul className="space-y-0.5">
                  {vol.chapters.map((chId) => {
                    const summary = chapterSummaries[chId];
                    const globalIdx = chapterGlobalIndex.get(chId) ?? 0;
                    const statusInfo =
                      STATUS_LABELS[summary?.status ?? "outline"] ??
                      STATUS_LABELS.draft;
                    const isSelected = selectedChapterId === chId;

                    return (
                      <li key={chId}>
                        <button
                          type="button"
                          onClick={() => setSelectedChapterId(chId)}
                          className={cn(
                            "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition",
                            isSelected
                              ? "bg-white font-medium text-stone-950 shadow-xs ring-1 ring-stone-200"
                              : "text-stone-700 hover:bg-stone-200/50"
                          )}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-[11px] text-stone-400">
                              {formatChapterOrder(
                                globalIdx,
                                novelConfig?.default_language ?? "zh"
                              )}
                              <span className="ml-1.5 font-mono text-[10px]">
                                {chId}
                              </span>
                            </div>
                            <div className="truncate text-xs font-medium">
                              {summary?.title || "未命名章节"}
                            </div>
                          </div>
                          <span
                            className={cn(
                              "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium",
                              statusInfo.badge
                            )}
                          >
                            {statusInfo.label}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </aside>
      )}

      {/* 中栏：沉浸式写作主区 */}
      <div className="flex min-w-0 flex-1 flex-col bg-white">
        {/* 顶部细状态栏 */}
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-stone-200/80 px-4">
          <div className="flex min-w-0 items-center gap-2">
            {!leftSidebarOpen && (
              <button
                type="button"
                onClick={toggleLeftSidebar}
                title="展开目录栏"
                className="rounded-md p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-900"
              >
                <PanelLeft className="h-4 w-4" />
              </button>
            )}
            {chapterDoc && (
              <>
                <span className="shrink-0 rounded bg-stone-100 px-1.5 py-0.5 font-mono text-xs text-stone-500">
                  {chapterDoc.id}
                </span>
                <input
                  type="text"
                  value={chapterDoc.frontmatter.title}
                  onChange={(e) => handleMetaUpdate({ title: e.target.value })}
                  aria-label="章节标题"
                  className="min-w-0 bg-transparent text-sm font-semibold text-stone-900 focus:outline-none"
                />
                <select
                  value={chapterDoc.frontmatter.status}
                  onChange={(e) =>
                    handleMetaUpdate({ status: e.target.value as ChapterStatus })
                  }
                  aria-label="章节状态"
                  className="rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-xs text-stone-700 focus:border-stone-400 focus:outline-none"
                >
                  <option value="outline">大纲</option>
                  <option value="draft">草稿</option>
                  <option value="revising">精修</option>
                  <option value="final">定稿</option>
                </select>
              </>
            )}
          </div>

          <div className="flex items-center gap-3 text-xs">
            {/* ZH/EN 排版切换 */}
            <button
              type="button"
              onClick={() =>
                setLanguageOverride(activeLanguage === "zh" ? "en" : "zh")
              }
              className="rounded-md border border-stone-200 px-2 py-1 font-mono text-[11px] text-stone-600 transition hover:bg-stone-100"
              title="切换中英文视图排版"
            >
              {activeLanguage.toUpperCase()}
            </button>

            {/* 保存状态指示 */}
            <SaveStatusBadge state={saveState} error={saveError} />

            {/* Proposals 实时红点提醒 */}
            <button
              type="button"
              onClick={toggleRightSidebar}
              className="relative inline-flex items-center gap-1.5 rounded-md border border-stone-200 px-2.5 py-1 text-stone-700 transition hover:bg-stone-100"
              title="待审 AI 提案与右侧辅助抽屉"
            >
              <Inbox className="h-3.5 w-3.5" />
              <span>提案</span>
              {pendingProposals.length > 0 && (
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-semibold text-white">
                  {pendingProposals.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={toggleRightSidebar}
              title="切换右侧辅助抽屉"
              className="rounded-md p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-900"
            >
              <PanelRight className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* 外部修改冲突非阻塞提示条 */}
        {externalConflictNotice && chapterDoc && (
          <div className="flex items-center justify-between border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              <span>
                磁盘文件 <code className="font-mono">{chapterDoc.relPath}</code>{" "}
                已被外部编辑器修改，当前未自动覆盖你的输入。
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void loadChapterById(chapterDoc.id, true)}
                className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 font-medium text-amber-900 hover:bg-amber-100"
              >
                <FolderSync className="h-3.5 w-3.5" />
                以磁盘为准重载
              </button>
              <button
                type="button"
                onClick={() => void flushSave(chapterDoc, true)}
                className="rounded-md bg-amber-700 px-2.5 py-1 font-medium text-white hover:bg-amber-800"
              >
                强制覆盖保存
              </button>
            </div>
          </div>
        )}

        {/* 编辑器画布 */}
        <div className="flex-1 overflow-y-auto px-6 py-10">
          {chapterDoc ? (
            <div className="mx-auto max-w-[44rem]">
              <NovelEditor
                documentKey={`${chapterDoc.id}:${chapterDoc.reloadCounter}`}
                markdownBody={chapterDoc.body}
                language={activeLanguage}
                onChange={handleBodyChange}
                onCompositionChange={(composing) => {
                  isComposingRef.current = composing;
                }}
              />
            </div>
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-stone-400">
              从左侧选择一个章节，或点击卷标题旁的 + 创建新章节。
            </div>
          )}
        </div>
      </div>

      {/* 右栏：待审提案实时监听预览（Phase 3 将在此扩展蓝图/伏笔/批注与双层 Diff） */}
      {rightSidebarOpen && (
        <aside className="flex w-72 shrink-0 flex-col border-l border-stone-200 bg-stone-50/80 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-xs font-semibold tracking-wide text-stone-600">
              待审清样（proposals/）
            </h2>
            <span className="rounded-full bg-stone-200 px-2 py-0.5 text-[11px] font-medium text-stone-700">
              {pendingProposals.length}
            </span>
          </div>
          {pendingProposals.length === 0 ? (
            <p className="text-xs leading-relaxed text-stone-400">
              当前暂无待审提案。当外部 AI 引擎向{" "}
              <code className="font-mono">proposals/</code>{" "}
              写入新文件时，这里会毫秒级实时刷新。
            </p>
          ) : (
            <ul className="space-y-1.5">
              {pendingProposals.map((rel) => (
                <li
                  key={rel}
                  className="rounded-lg border border-stone-200 bg-white px-2.5 py-2 font-mono text-[11px] text-stone-700"
                >
                  {rel.replace(/^proposals\//, "")}
                </li>
              ))}
            </ul>
          )}
        </aside>
      )}
    </div>
  );
}

function SaveStatusBadge({
  state,
  error,
}: {
  state: SaveState;
  error: string | null;
}) {
  if (state === "saving") {
    return (
      <span className="inline-flex items-center gap-1 text-stone-500">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        保存中
      </span>
    );
  }
  if (state === "dirty") {
    return <span className="text-amber-600">待保存…</span>;
  }
  if (state === "conflict") {
    return <span className="font-medium text-amber-700">外部变更冲突</span>;
  }
  if (state === "error") {
    return (
      <span className="font-medium text-red-600" title={error ?? "保存失败"}>
        保存失败
      </span>
    );
  }
  if (state === "saved") {
    return (
      <span className="inline-flex items-center gap-1 text-emerald-700">
        <CheckCircle2 className="h-3.5 w-3.5" />
        已原子保存
      </span>
    );
  }
  return null;
}
