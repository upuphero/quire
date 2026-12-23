import {
  Archive,
  Bookmark,
  Bot,
  Check,
  CheckSquare,
  ClipboardCopy,
  Compass,
  FolderOpen,
  LocateFixed,
  MessageSquareText,
  Plus,
  Save,
  Sparkles,
  Square,
  Terminal,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { buildAgentPrompt, type AgentTaskAction } from "@/lib/agentPrompts";
import { cn } from "@/lib/cn";
import { computeForeshadowAlerts } from "@/lib/foreshadowUtils";
import type { ChapterBlueprint, ForeshadowItem, NovelConfig } from "@/lib/schemas";
import {
  archiveProposal,
  atomicWriteText,
  openInExternal,
  readTextWithHash,
} from "@/lib/tauriApi";
import {
  markProposalStatus,
  parseBlueprintYaml,
  parseForeshadowingYaml,
  parseProposalContent,
  serializeBlueprintYaml,
  type ParsedProposal,
} from "@/lib/yamlMerge";
import { useUiStore, type RightDrawerTab } from "@/stores/uiStore";

interface RightStudioDrawerProps {
  chapterId: string | null;
  chapterTitle: string;
  chapterOrderLabel: string;
  chapterBaseSha256: string;
  novelConfig: NovelConfig | null;
  pendingProposalPaths: string[];
  fsRefreshTick: number;
  onEnsureChapterSaved: () => Promise<string>;
  onJumpToQuote: (quote: string) => void;
  onProposalsChanged: () => void;
}

const TABS: { id: RightDrawerTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "blueprint", label: "蓝图", icon: Compass },
  { id: "foreshadow", label: "伏笔", icon: Bookmark },
  { id: "reviews", label: "批注", icon: MessageSquareText },
  { id: "agent", label: "AI 桥接", icon: Bot },
];

export function RightStudioDrawer({
  chapterId,
  chapterTitle,
  chapterOrderLabel,
  chapterBaseSha256,
  novelConfig,
  pendingProposalPaths,
  fsRefreshTick,
  onEnsureChapterSaved,
  onJumpToQuote,
  onProposalsChanged,
}: RightStudioDrawerProps) {
  const rightTab = useUiStore((s) => s.rightTab);
  const setRightTab = useUiStore((s) => s.setRightTab);
  const customAgentCmd = useUiStore((s) => s.customAgentCmd);
  const setCustomAgentCmd = useUiStore((s) => s.setCustomAgentCmd);

  // Blueprint state
  const [blueprint, setBlueprint] = useState<ChapterBlueprint | null>(null);
  const [blueprintSha, setBlueprintSha] = useState<string>("");
  const [blueprintDirty, setBlueprintDirty] = useState(false);
  const [blueprintSaving, setBlueprintSaving] = useState(false);
  const [newBeatText, setNewBeatText] = useState("");

  // Foreshadowing state
  const [foreshadowItems, setForeshadowItems] = useState<ForeshadowItem[]>([]);

  // Chapter-scoped review proposals
  const [chapterReviews, setChapterReviews] = useState<ParsedProposal[]>([]);

  // Agent bridge UI feedback
  const [copiedAction, setCopiedAction] = useState<AgentTaskAction | null>(null);
  const [bridgeFeedback, setBridgeFeedback] = useState<string | null>(null);

  const loadBlueprint = useCallback(async () => {
    if (!chapterId) {
      setBlueprint(null);
      setBlueprintSha("");
      setBlueprintDirty(false);
      return;
    }
    try {
      const file = await readTextWithHash(`blueprints/${chapterId}.yaml`);
      setBlueprint(parseBlueprintYaml(file.content, chapterId));
      setBlueprintSha(file.sha256);
      setBlueprintDirty(false);
    } catch {
      setBlueprint(null);
      setBlueprintSha("");
      setBlueprintDirty(false);
    }
  }, [chapterId]);

  const loadForeshadowing = useCallback(async () => {
    try {
      const file = await readTextWithHash("state/foreshadowing.yaml");
      setForeshadowItems(parseForeshadowingYaml(file.content));
    } catch {
      setForeshadowItems([]);
    }
  }, []);

  const loadChapterReviews = useCallback(async () => {
    if (!chapterId) {
      setChapterReviews([]);
      return;
    }
    const candidates = pendingProposalPaths.filter((p) => {
      const name = p.split("/").pop()?.toLowerCase() ?? "";
      return name.startsWith(`${chapterId.toLowerCase()}_review_`) && name.endsWith(".md");
    });

    const loaded: ParsedProposal[] = [];
    for (const rel of candidates) {
      try {
        const file = await readTextWithHash(rel);
        const parsed = parseProposalContent(rel, file.content);
        if (parsed.meta.type === "review" && parsed.meta.target_chapter === chapterId) {
          loaded.push(parsed);
        }
      } catch {
        // Ignore malformed proposal files here; InboxView surfaces parse errors
      }
    }
    loaded.sort((a, b) => b.fileName.localeCompare(a.fileName));
    setChapterReviews(loaded);
  }, [chapterId, pendingProposalPaths]);

  useEffect(() => {
    void loadBlueprint();
  }, [loadBlueprint, fsRefreshTick]);

  useEffect(() => {
    void loadForeshadowing();
  }, [loadForeshadowing, fsRefreshTick]);

  useEffect(() => {
    void loadChapterReviews();
  }, [loadChapterReviews]);

  const foreshadowAlerts = useMemo(
    () => computeForeshadowAlerts(foreshadowItems, novelConfig, chapterId),
    [foreshadowItems, novelConfig, chapterId]
  );

  const urgentForeshadowCount = useMemo(
    () =>
      foreshadowAlerts.filter(
        (a) => a.urgency === "due" || a.urgency === "overdue" || a.urgency === "upcoming"
      ).length,
    [foreshadowAlerts]
  );

  async function handleSaveBlueprint(nextBp?: ChapterBlueprint) {
    const target = nextBp ?? blueprint;
    if (!chapterId || !target) return;
    setBlueprintSaving(true);
    try {
      const yaml = serializeBlueprintYaml(target);
      const res = await atomicWriteText(
        `blueprints/${chapterId}.yaml`,
        yaml,
        blueprintSha || undefined
      );
      setBlueprintSha(res.sha256);
      setBlueprintDirty(false);
    } finally {
      setBlueprintSaving(false);
    }
  }

  function handleInitEmptyBlueprint() {
    if (!chapterId) return;
    const fresh: ChapterBlueprint = {
      chapter_id: chapterId,
      goal: "",
      pov: "",
      location: "",
      characters: [],
      beats: [],
      hook: "",
      notes: "",
    };
    setBlueprint(fresh);
    setBlueprintDirty(true);
  }

  function updateBlueprintField<K extends keyof ChapterBlueprint>(
    key: K,
    value: ChapterBlueprint[K]
  ) {
    setBlueprint((prev) => {
      if (!prev) return prev;
      return { ...prev, [key]: value };
    });
    setBlueprintDirty(true);
  }

  function toggleBeat(index: number) {
    if (!blueprint) return;
    const nextBeats = blueprint.beats.map((b, i) =>
      i === index ? { ...b, done: !b.done } : b
    );
    const updated = { ...blueprint, beats: nextBeats };
    setBlueprint(updated);
    void handleSaveBlueprint(updated);
  }

  function addBeat() {
    if (!blueprint || !newBeatText.trim()) return;
    const updated = {
      ...blueprint,
      beats: [...blueprint.beats, { text: newBeatText.trim(), done: false }],
    };
    setBlueprint(updated);
    setNewBeatText("");
    setBlueprintDirty(true);
  }

  function removeBeat(index: number) {
    if (!blueprint) return;
    const updated = {
      ...blueprint,
      beats: blueprint.beats.filter((_, i) => i !== index),
    };
    setBlueprint(updated);
    setBlueprintDirty(true);
  }

  async function handleArchiveReview(review: ParsedProposal) {
    const updated = markProposalStatus(review, "accepted");
    await archiveProposal(review.relPath, updated);
    onProposalsChanged();
  }

  async function handleCopyAgentPrompt(action: AgentTaskAction) {
    if (!chapterId) return;
    setBridgeFeedback(null);
    const latestSha = (await onEnsureChapterSaved()) || chapterBaseSha256;
    const prompt = buildAgentPrompt(action, {
      chapterId,
      chapterTitle,
      chapterOrderLabel,
      baseSha256: latestSha,
    });
    try {
      await navigator.clipboard.writeText(prompt);
      setCopiedAction(action);
      setBridgeFeedback("已确保正文落盘并将指令复制到剪贴板，请切至外部 Agent 粘贴执行。");
      window.setTimeout(() => setCopiedAction(null), 2200);
    } catch {
      setBridgeFeedback("复制失败：请检查系统剪贴板权限。");
    }
  }

  async function handleLaunchExternal(target: "terminal" | "folder" | "agent") {
    setBridgeFeedback(null);
    try {
      await openInExternal(target, target === "agent" ? customAgentCmd : undefined);
    } catch (err) {
      const msg =
        typeof err === "object" && err !== null && "message" in err
          ? String((err as { message: unknown }).message)
          : String(err);
      setBridgeFeedback(msg);
    }
  }

  return (
    <aside className="flex w-80 shrink-0 flex-col border-l border-stone-200 bg-stone-50/90">
      {/* 顶部 4 标签导航 */}
      <div className="grid grid-cols-4 border-b border-stone-200 bg-white">
        {TABS.map(({ id, label, icon: Icon }) => {
          const active = rightTab === id;
          const badge =
            id === "reviews"
              ? chapterReviews.length
              : id === "foreshadow"
                ? urgentForeshadowCount
                : 0;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setRightTab(id)}
              className={cn(
                "relative flex flex-col items-center justify-center gap-0.5 py-2.5 text-[11px] font-medium transition",
                active
                  ? "border-b-2 border-stone-900 text-stone-950"
                  : "text-stone-500 hover:bg-stone-50 hover:text-stone-800"
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
              {badge > 0 && (
                <span
                  className={cn(
                    "absolute right-2 top-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold text-white",
                    id === "reviews" ? "bg-rose-600" : "bg-amber-600"
                  )}
                >
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* 抽屉内容区 */}
      <div className="flex-1 overflow-y-auto p-4 text-xs">
        {rightTab === "blueprint" && (
          <div className="space-y-4">
            {!chapterId ? (
              <p className="text-stone-400">请先选择一个章节。</p>
            ) : !blueprint ? (
              <div className="rounded-xl border border-dashed border-stone-300 bg-white p-4 text-center">
                <p className="mb-3 text-stone-500">
                  本章暂无 <code className="font-mono">blueprints/{chapterId}.yaml</code>
                </p>
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={handleInitEmptyBlueprint}
                    className="rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800"
                  >
                    新建空白蓝图
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightTab("agent")}
                    className="rounded-lg border border-stone-200 px-3 py-1.5 text-xs text-stone-700 hover:bg-stone-100"
                  >
                    前往 AI 桥接共创蓝图
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] text-stone-400">
                    blueprints/{chapterId}.yaml
                  </span>
                  <button
                    type="button"
                    disabled={!blueprintDirty || blueprintSaving}
                    onClick={() => void handleSaveBlueprint()}
                    className="inline-flex items-center gap-1 rounded-md bg-stone-900 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-stone-800 disabled:opacity-40"
                  >
                    <Save className="h-3 w-3" />
                    {blueprintSaving ? "保存中…" : blueprintDirty ? "保存蓝图" : "已保存"}
                  </button>
                </div>

                <div>
                  <label className="mb-1 block font-medium text-stone-600">本章目标 (Goal)</label>
                  <textarea
                    rows={2}
                    value={blueprint.goal}
                    onChange={(e) => updateBlueprintField("goal", e.target.value)}
                    placeholder="确立冲突、推进哪条核心线索…"
                    className="w-full rounded-lg border border-stone-200 bg-white p-2 text-xs text-stone-800 focus:border-stone-400 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block font-medium text-stone-600">POV</label>
                    <input
                      type="text"
                      value={blueprint.pov}
                      onChange={(e) => updateBlueprintField("pov", e.target.value)}
                      className="w-full rounded-lg border border-stone-200 bg-white px-2 py-1.5 font-mono text-[11px] text-stone-800 focus:border-stone-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-stone-600">场景地点</label>
                    <input
                      type="text"
                      value={blueprint.location}
                      onChange={(e) => updateBlueprintField("location", e.target.value)}
                      className="w-full rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-xs text-stone-800 focus:border-stone-400 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block font-medium text-stone-600">
                    剧情节拍 (Beats · {blueprint.beats.filter((b) => b.done).length}/
                    {blueprint.beats.length})
                  </label>
                  <ul className="space-y-1.5">
                    {blueprint.beats.map((beat, idx) => (
                      <li
                        key={idx}
                        className="group flex items-start gap-2 rounded-lg border border-stone-200 bg-white p-2"
                      >
                        <button
                          type="button"
                          onClick={() => toggleBeat(idx)}
                          className="mt-0.5 shrink-0 text-stone-500 hover:text-stone-900"
                        >
                          {beat.done ? (
                            <CheckSquare className="h-3.5 w-3.5 text-emerald-600" />
                          ) : (
                            <Square className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <span
                          className={cn(
                            "flex-1 leading-relaxed",
                            beat.done ? "text-stone-400 line-through" : "text-stone-800"
                          )}
                        >
                          {beat.text}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeBeat(idx)}
                          title="删除节拍"
                          className="opacity-0 transition group-hover:opacity-100 text-stone-400 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-2 flex gap-1.5">
                    <input
                      type="text"
                      value={newBeatText}
                      onChange={(e) => setNewBeatText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") addBeat();
                      }}
                      placeholder="新增节拍后回车…"
                      className="flex-1 rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-xs focus:border-stone-400 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={addBeat}
                      className="rounded-lg border border-stone-200 bg-white px-2 text-stone-600 hover:bg-stone-100"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block font-medium text-stone-600">章末钩子 (Hook)</label>
                  <textarea
                    rows={2}
                    value={blueprint.hook}
                    onChange={(e) => updateBlueprintField("hook", e.target.value)}
                    className="w-full rounded-lg border border-stone-200 bg-white p-2 text-xs text-stone-800 focus:border-stone-400 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-medium text-stone-600">备注 (Notes)</label>
                  <textarea
                    rows={2}
                    value={blueprint.notes}
                    onChange={(e) => updateBlueprintField("notes", e.target.value)}
                    className="w-full rounded-lg border border-stone-200 bg-white p-2 text-xs text-stone-800 focus:border-stone-400 focus:outline-none"
                  />
                </div>
              </>
            )}
          </div>
        )}

        {rightTab === "foreshadow" && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-stone-500">
              <span>活跃伏笔（按当前卷章索引差排序）</span>
              <span className="font-mono">{foreshadowAlerts.length}</span>
            </div>
            {foreshadowAlerts.length === 0 ? (
              <p className="rounded-xl border border-dashed border-stone-200 bg-white p-4 text-center text-stone-400">
                当前暂无未回收的活跃伏笔。
              </p>
            ) : (
              foreshadowAlerts.map(({ item, distance, urgency }) => (
                <div
                  key={item.id}
                  className={cn(
                    "rounded-xl border bg-white p-3",
                    urgency === "due" || urgency === "overdue"
                      ? "border-rose-300 bg-rose-50/40"
                      : urgency === "upcoming"
                        ? "border-amber-300 bg-amber-50/40"
                        : "border-stone-200"
                  )}
                >
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="font-semibold text-stone-900">{item.title}</span>
                    <ForeshadowUrgencyBadge urgency={urgency} distance={distance} />
                  </div>
                  <div className="mb-1.5 flex items-center gap-2 font-mono text-[10px] text-stone-400">
                    <span>{item.id}</span>
                    <span>埋设: {item.planted_chapter}</span>
                    {item.target_chapter && <span>目标: {item.target_chapter}</span>}
                  </div>
                  {item.description && (
                    <p className="leading-relaxed text-stone-600">{item.description}</p>
                  )}
                  {item.target_window && (
                    <p className="mt-1 text-[11px] text-stone-400">
                      回收窗口：{item.target_window}
                    </p>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {rightTab === "reviews" && (
          <div className="space-y-3">
            {chapterReviews.length === 0 ? (
              <div className="rounded-xl border border-dashed border-stone-200 bg-white p-4 text-center text-stone-400">
                本章暂无待审批注报告。可在「AI 桥接」点击【逻辑挑刺】生成审稿意见。
              </div>
            ) : (
              chapterReviews.map((rev) => (
                <div
                  key={rev.relPath}
                  className="rounded-xl border border-stone-200 bg-white p-3"
                >
                  <div className="mb-2 flex items-start justify-between gap-2 border-b border-stone-100 pb-2">
                    <div>
                      <div className="font-semibold text-stone-900">
                        {rev.meta.summary || "审稿挑刺报告"}
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] text-stone-400">
                        {rev.fileName}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleArchiveReview(rev)}
                      title="标记已阅并归档"
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-stone-200 px-2 py-1 text-[11px] text-stone-600 hover:bg-stone-100"
                    >
                      <Archive className="h-3 w-3" />
                      已阅归档
                    </button>
                  </div>
                  <ReviewMarkdownView body={rev.body} onJumpToQuote={onJumpToQuote} />
                </div>
              ))
            )}
          </div>
        )}

        {rightTab === "agent" && (
          <div className="space-y-4">
            <div className="rounded-xl border border-stone-200 bg-white p-3">
              <div className="mb-2 flex items-center gap-1.5 font-semibold text-stone-800">
                <Sparkles className="h-3.5 w-3.5 text-amber-600" />
                <span>一键复制协作指令</span>
              </div>
              <p className="mb-3 leading-relaxed text-stone-500">
                点击任意动作前会自动落盘当前正文，并将含章节路径与最新哈希的指令写入剪贴板。
              </p>

              <div className="space-y-2">
                {(
                  [
                    { action: "plan-blueprint", label: "规划蓝图", desc: "共创或扩写本章 Beats 与 Hook" },
                    { action: "draft-chapter", label: "起草本章", desc: "按黄金上下文漏斗生成初稿" },
                    { action: "review-critique", label: "逻辑挑刺", desc: "防吃书 / OOC 检查并输出批注" },
                    { action: "review-polish", label: "文笔润色", desc: "携带 base_sha256 生成逐段改稿" },
                    { action: "sync-state", label: "定稿同步", desc: "提取快照摘要与伏笔状态补丁" },
                  ] as const
                ).map((item) => {
                  const isCopied = copiedAction === item.action;
                  return (
                    <button
                      key={item.action}
                      type="button"
                      disabled={!chapterId}
                      onClick={() => void handleCopyAgentPrompt(item.action)}
                      className="flex w-full items-center justify-between rounded-lg border border-stone-200 bg-stone-50/70 px-3 py-2 text-left transition hover:border-stone-400 hover:bg-white disabled:opacity-40"
                    >
                      <div>
                        <div className="font-medium text-stone-900">{item.label}</div>
                        <div className="text-[11px] text-stone-500">{item.desc}</div>
                      </div>
                      {isCopied ? (
                        <Check className="h-4 w-4 shrink-0 text-emerald-600" />
                      ) : (
                        <ClipboardCopy className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                      )}
                    </button>
                  );
                })}
              </div>

              {bridgeFeedback && (
                <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-2 text-[11px] text-emerald-800">
                  {bridgeFeedback}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-stone-200 bg-white p-3">
              <div className="mb-2 font-semibold text-stone-800">快速唤起外部环境</div>
              <div className="mb-2.5 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handleLaunchExternal("terminal")}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-stone-200 px-2.5 py-2 font-medium text-stone-700 hover:bg-stone-100"
                >
                  <Terminal className="h-3.5 w-3.5" />
                  打开终端
                </button>
                <button
                  type="button"
                  onClick={() => void handleLaunchExternal("folder")}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-stone-200 px-2.5 py-2 font-medium text-stone-700 hover:bg-stone-100"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  打开目录
                </button>
              </div>
              <div className="space-y-1.5">
                <label className="block text-[11px] text-stone-500">
                  外部 Agent 命令（兼容 agy / dsh / cursor 等）
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={customAgentCmd}
                    onChange={(e) => setCustomAgentCmd(e.target.value)}
                    placeholder="agy"
                    className="flex-1 rounded-lg border border-stone-200 px-2 py-1.5 font-mono text-[11px] focus:border-stone-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleLaunchExternal("agent")}
                    className="rounded-lg bg-stone-900 px-3 py-1.5 font-medium text-white hover:bg-stone-800"
                  >
                    唤起
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}

function ForeshadowUrgencyBadge({
  urgency,
  distance,
}: {
  urgency: "due" | "upcoming" | "overdue" | "open";
  distance: number | null;
}) {
  if (urgency === "due") {
    return (
      <span className="shrink-0 rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
        本章到期
      </span>
    );
  }
  if (urgency === "overdue") {
    return (
      <span className="shrink-0 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800">
        逾期 {Math.abs(distance ?? 0)} 章
      </span>
    );
  }
  if (urgency === "upcoming") {
    return (
      <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
        {distance} 章后
      </span>
    );
  }
  return (
    <span className="shrink-0 rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-600">
      进行中
    </span>
  );
}

/**
 * Lightweight review markdown renderer that turns `> 原文摘录` blockquotes
 * into one-click jump-to-editor buttons.
 */
function ReviewMarkdownView({
  body,
  onJumpToQuote,
}: {
  body: string;
  onJumpToQuote: (quote: string) => void;
}) {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  return (
    <div className="space-y-1.5 leading-relaxed text-stone-700">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="h-1" />;
        if (trimmed.startsWith("## ") || trimmed.startsWith("### ")) {
          return (
            <h4 key={i} className="pt-1 font-semibold text-stone-900">
              {trimmed.replace(/^#{2,3}\s+/, "")}
            </h4>
          );
        }
        if (trimmed.startsWith("> ")) {
          const quoteText = trimmed.replace(/^>\s+/, "").trim();
          return (
            <button
              key={i}
              type="button"
              onClick={() => onJumpToQuote(quoteText)}
              title="点击定位到正文对应句"
              className="flex w-full items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-1.5 text-left text-amber-950 transition hover:border-amber-400 hover:bg-amber-100/70"
            >
              <LocateFixed className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
              <span className="flex-1 italic">{quoteText}</span>
            </button>
          );
        }
        if (trimmed.startsWith("- ")) {
          return (
            <p key={i} className="pl-2 text-stone-600">
              • {trimmed.slice(2)}
            </p>
          );
        }
        return <p key={i}>{trimmed}</p>;
      })}
    </div>
  );
}
