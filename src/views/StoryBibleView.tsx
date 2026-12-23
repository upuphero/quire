import {
  AlertTriangle,
  Ban,
  Bookmark,
  BookOpenText,
  Clock,
  Feather,
  Globe,
  MapPin,
  Package,
  Plus,
  Save,
  UserCircle2,
  Users,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import type {
  ChapterSnapshot,
  CharacterRole,
  ForeshadowItem,
  ForeshadowStatus,
  NovelConfig,
} from "@/lib/schemas";
import { reduceCharacterTimeline } from "@/lib/stateReducer";
import {
  atomicWriteText,
  listVaultFiles,
  readTextWithHash,
} from "@/lib/tauriApi";
import {
  appendBannedPhraseYaml,
  mergeCharacterCard,
  parseBannedPhrasesYaml,
  parseCharacterCard,
  parseForeshadowingYaml,
  parseSnapshotYaml,
  removeBannedPhraseYaml,
  upsertForeshadowItemYaml,
  type ParsedCharacterCard,
} from "@/lib/yamlMerge";

type BibleTab =
  | "timeline"
  | "foreshadow"
  | "characters"
  | "worldbuilding"
  | "arc_summaries"
  | "style";

interface StoryBibleViewProps {
  novelConfig: NovelConfig | null;
  chapterTitles: Record<string, string>;
  fsRefreshTick: number;
  onVaultMutated: () => void;
}

interface LoadedCharacterFile {
  relPath: string;
  sha256: string;
  parsed: ParsedCharacterCard;
}

const ROLE_LABELS: Record<CharacterRole, { label: string; style: string }> = {
  protagonist: { label: "主角", style: "bg-amber-100 text-amber-800" },
  deuteragonist: { label: "核心配角", style: "bg-sky-100 text-sky-800" },
  antagonist: { label: "反派", style: "bg-rose-100 text-rose-800" },
  supporting: { label: "配角", style: "bg-stone-100 text-stone-600" },
};

const FS_STATUS_LABELS: Record<ForeshadowStatus, { label: string; style: string }> = {
  open: { label: "未回收", style: "bg-amber-100 text-amber-800" },
  hinted: { label: "已推进", style: "bg-sky-100 text-sky-800" },
  resolved: { label: "已回收", style: "bg-emerald-100 text-emerald-800" },
  abandoned: { label: "已废弃", style: "bg-stone-200 text-stone-600" },
};

export function StoryBibleView({
  novelConfig,
  chapterTitles,
  fsRefreshTick,
  onVaultMutated,
}: StoryBibleViewProps) {
  const [tab, setTab] = useState<BibleTab>("timeline");
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Characters & Snapshots (shared by timeline & characters tabs)
  const [characters, setCharacters] = useState<LoadedCharacterFile[]>([]);
  const [snapshots, setSnapshots] = useState<Record<string, ChapterSnapshot>>({});
  const [selectedCharId, setSelectedCharId] = useState<string | null>(null);

  // Foreshadowing board
  const [foreshadowRaw, setForeshadowRaw] = useState<string | null>(null);
  const [foreshadowSha, setForeshadowSha] = useState<string>("");
  const [foreshadowItems, setForeshadowItems] = useState<ForeshadowItem[]>([]);
  const [fsStatusFilter, setFsStatusFilter] = useState<ForeshadowStatus | "all">("all");
  const [fsImportanceFilter, setFsImportanceFilter] = useState<"all" | "high" | "medium" | "low">("all");
  const [editingFs, setEditingFs] = useState<ForeshadowItem | null>(null);

  // Character editor draft state
  const [charDraft, setCharDraft] = useState<{
    relPath: string;
    sha256: string;
    rawFrontmatter: string | null;
    id: string;
    name: string;
    aliasesText: string;
    role: CharacterRole;
    initLocation: string;
    initStatus: string;
    initInventoryText: string;
    body: string;
  } | null>(null);
  const [newCharName, setNewCharName] = useState("");
  const [newCharId, setNewCharId] = useState("");

  // Worldbuilding docs
  const [worldFiles, setWorldFiles] = useState<string[]>([]);
  const [selectedWorldRel, setSelectedWorldRel] = useState<string | null>(null);
  const [worldContent, setWorldContent] = useState("");
  const [worldSha, setWorldSha] = useState("");
  const [newWorldFileName, setNewWorldFileName] = useState("");

  // Arc summaries
  const [arcContent, setArcContent] = useState("");
  const [arcSha, setArcSha] = useState("");

  // Style guide & banned phrases
  const [styleGuideContent, setStyleGuideContent] = useState("");
  const [styleGuideSha, setStyleGuideSha] = useState("");
  const [bannedRaw, setBannedRaw] = useState<string | null>(null);
  const [bannedSha, setBannedSha] = useState("");
  const [bannedPhrases, setBannedPhrases] = useState<string[]>([]);
  const [newBannedPhrase, setNewBannedPhrase] = useState("");

  function showToast(msg: string) {
    setToast(msg);
    setErrorMsg(null);
    window.setTimeout(() => setToast(null), 2600);
  }

  const loadCharactersAndSnapshots = useCallback(async () => {
    try {
      const charEntries = await listVaultFiles("characters");
      const loadedChars: LoadedCharacterFile[] = [];
      for (const entry of charEntries) {
        if (entry.is_dir || !entry.name.endsWith(".md")) continue;
        try {
          const file = await readTextWithHash(entry.rel_path);
          const fallbackId = entry.name.replace(/\.md$/i, "");
          loadedChars.push({
            relPath: entry.rel_path,
            sha256: file.sha256,
            parsed: parseCharacterCard(file.content, fallbackId),
          });
        } catch {
          // Skip unreadable character files
        }
      }
      setCharacters(loadedChars);
      setSelectedCharId((prev) => {
        if (prev && loadedChars.some((c) => c.parsed.frontmatter.id === prev)) return prev;
        return loadedChars[0]?.parsed.frontmatter.id ?? null;
      });
    } catch {
      setCharacters([]);
    }

    try {
      const snapEntries = await listVaultFiles("state/snapshots");
      const snapMap: Record<string, ChapterSnapshot> = {};
      for (const entry of snapEntries) {
        if (entry.is_dir || !entry.name.endsWith(".yaml")) continue;
        try {
          const file = await readTextWithHash(entry.rel_path);
          const parsed = parseSnapshotYaml(file.content);
          snapMap[parsed.chapter_id] = parsed;
        } catch {
          // Skip malformed snapshots
        }
      }
      setSnapshots(snapMap);
    } catch {
      setSnapshots({});
    }
  }, []);

  const loadForeshadowing = useCallback(async () => {
    try {
      const file = await readTextWithHash("state/foreshadowing.yaml");
      setForeshadowRaw(file.content);
      setForeshadowSha(file.sha256);
      setForeshadowItems(parseForeshadowingYaml(file.content));
    } catch {
      setForeshadowRaw(null);
      setForeshadowSha("");
      setForeshadowItems([]);
    }
  }, []);

  const loadWorldbuildingList = useCallback(async () => {
    try {
      const entries = await listVaultFiles("worldbuilding");
      const mdFiles = entries
        .filter((e) => !e.is_dir && e.name.endsWith(".md"))
        .map((e) => e.rel_path);
      setWorldFiles(mdFiles);
      setSelectedWorldRel((prev) => {
        if (prev && mdFiles.includes(prev)) return prev;
        return mdFiles[0] ?? null;
      });
    } catch {
      setWorldFiles([]);
    }
  }, []);

  const loadArcAndStyle = useCallback(async () => {
    try {
      const arc = await readTextWithHash("state/arc_summaries.md");
      setArcContent(arc.content);
      setArcSha(arc.sha256);
    } catch {
      setArcContent("# 分卷滚动摘要\n\n");
      setArcSha("");
    }

    try {
      const guide = await readTextWithHash("style/guide.md");
      setStyleGuideContent(guide.content);
      setStyleGuideSha(guide.sha256);
    } catch {
      setStyleGuideContent("# 文风与叙事规范\n\n");
      setStyleGuideSha("");
    }

    try {
      const bp = await readTextWithHash("style/banned-phrases.yaml");
      setBannedRaw(bp.content);
      setBannedSha(bp.sha256);
      setBannedPhrases(parseBannedPhrasesYaml(bp.content));
    } catch {
      setBannedRaw(null);
      setBannedSha("");
      setBannedPhrases([]);
    }
  }, []);

  useEffect(() => {
    void loadCharactersAndSnapshots();
    void loadForeshadowing();
    void loadWorldbuildingList();
    void loadArcAndStyle();
  }, [
    loadCharactersAndSnapshots,
    loadForeshadowing,
    loadWorldbuildingList,
    loadArcAndStyle,
    fsRefreshTick,
  ]);

  // Sync character editor form when selected character changes
  useEffect(() => {
    const found = characters.find((c) => c.parsed.frontmatter.id === selectedCharId);
    if (!found) {
      setCharDraft(null);
      return;
    }
    const fm = found.parsed.frontmatter;
    setCharDraft({
      relPath: found.relPath,
      sha256: found.sha256,
      rawFrontmatter: found.parsed.rawFrontmatter,
      id: fm.id,
      name: fm.name,
      aliasesText: fm.aliases.join("、"),
      role: fm.role,
      initLocation: fm.initial_state.location,
      initStatus: fm.initial_state.status,
      initInventoryText: fm.initial_state.inventory.join("、"),
      body: found.parsed.body,
    });
  }, [characters, selectedCharId]);

  // Load selected worldbuilding file
  useEffect(() => {
    if (!selectedWorldRel) {
      setWorldContent("");
      setWorldSha("");
      return;
    }
    readTextWithHash(selectedWorldRel)
      .then((file) => {
        setWorldContent(file.content);
        setWorldSha(file.sha256);
      })
      .catch(() => {
        setWorldContent("");
        setWorldSha("");
      });
  }, [selectedWorldRel, fsRefreshTick]);

  // Compute timelines for all characters so sidebar badges can highlight conflicts
  const timelinesByCharId = useMemo(() => {
    const map: Record<string, ReturnType<typeof reduceCharacterTimeline>> = {};
    for (const c of characters) {
      map[c.parsed.frontmatter.id] = reduceCharacterTimeline(
        c.parsed.frontmatter,
        novelConfig,
        snapshots,
        chapterTitles
      );
    }
    return map;
  }, [characters, novelConfig, snapshots, chapterTitles]);

  const activeTimeline = selectedCharId ? timelinesByCharId[selectedCharId] ?? null : null;

  const filteredForeshadows = useMemo(
    () =>
      foreshadowItems.filter((item) => {
        if (fsStatusFilter !== "all" && item.status !== fsStatusFilter) return false;
        if (fsImportanceFilter !== "all" && item.importance !== fsImportanceFilter)
          return false;
        return true;
      }),
    [foreshadowItems, fsStatusFilter, fsImportanceFilter]
  );

  // Save handlers
  async function handleSaveForeshadowItem(item: ForeshadowItem) {
    try {
      const updatedYaml = upsertForeshadowItemYaml(foreshadowRaw, item);
      const res = await atomicWriteText(
        "state/foreshadowing.yaml",
        updatedYaml,
        foreshadowSha || undefined
      );
      setForeshadowRaw(updatedYaml);
      setForeshadowSha(res.sha256);
      setForeshadowItems(parseForeshadowingYaml(updatedYaml));
      setEditingFs(null);
      onVaultMutated();
      showToast(`已保存伏笔 ${item.id}`);
    } catch (err) {
      setErrorMsg(formatErr(err));
    }
  }

  function handleStartNewForeshadow() {
    const firstChapter = novelConfig?.volumes[0]?.chapters[0] ?? "c001";
    const existingSeqs = foreshadowItems
      .filter((i) => i.id.startsWith(`fs_${firstChapter}_`))
      .map((i) => Number(i.id.split("_").pop() ?? 0))
      .filter((n) => !Number.isNaN(n));
    const nextSeq = (existingSeqs.length > 0 ? Math.max(...existingSeqs) : 0) + 1;
    setEditingFs({
      id: `fs_${firstChapter}_${String(nextSeq).padStart(2, "0")}`,
      title: "",
      planted_chapter: firstChapter,
      target_window: "",
      target_chapter: "",
      status: "open",
      importance: "medium",
      description: "",
      history: [],
    });
  }

  async function handleSaveCharacterCard() {
    if (!charDraft) return;
    try {
      const aliases = charDraft.aliasesText
        .split(/[,，、]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const inventory = charDraft.initInventoryText
        .split(/[,，、]/)
        .map((s) => s.trim())
        .filter(Boolean);

      const content = mergeCharacterCard(
        charDraft.rawFrontmatter,
        {
          id: charDraft.id,
          name: charDraft.name.trim() || charDraft.id,
          aliases,
          role: charDraft.role,
          initial_state: {
            location: charDraft.initLocation.trim(),
            status: charDraft.initStatus.trim(),
            inventory,
          },
        },
        charDraft.body
      );

      const res = await atomicWriteText(
        charDraft.relPath,
        content,
        charDraft.sha256 || undefined
      );
      setCharDraft((prev) => (prev ? { ...prev, sha256: res.sha256 } : prev));
      await loadCharactersAndSnapshots();
      onVaultMutated();
      showToast(`已保存人物卡 ${charDraft.relPath}`);
    } catch (err) {
      setErrorMsg(formatErr(err));
    }
  }

  async function handleCreateCharacter() {
    const slug = newCharId
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, "");
    const id = slug.startsWith("char_") ? slug : `char_${slug || Date.now()}`;
    const name = newCharName.trim() || id;
    const relPath = `characters/${id}.md`;
    const content = mergeCharacterCard(
      null,
      {
        id,
        name,
        aliases: [],
        role: "supporting",
        initial_state: { location: "", status: "", inventory: [] },
      },
      "## 核心性格与说话方式\n\n## 背景与秘密\n"
    );
    try {
      await atomicWriteText(relPath, content);
      setNewCharId("");
      setNewCharName("");
      await loadCharactersAndSnapshots();
      setSelectedCharId(id);
      onVaultMutated();
      showToast(`已创建人物卡 ${relPath}`);
    } catch (err) {
      setErrorMsg(formatErr(err));
    }
  }

  async function handleSaveWorldDoc() {
    if (!selectedWorldRel) return;
    try {
      const res = await atomicWriteText(
        selectedWorldRel,
        worldContent,
        worldSha || undefined
      );
      setWorldSha(res.sha256);
      onVaultMutated();
      showToast(`已保存 ${selectedWorldRel}`);
    } catch (err) {
      setErrorMsg(formatErr(err));
    }
  }

  async function handleCreateWorldDoc() {
    const clean = newWorldFileName
      .trim()
      .replace(/\.md$/i, "")
      .replace(/[\\/:*?"<>|]/g, "_");
    if (!clean) return;
    const rel = `worldbuilding/${clean}.md`;
    try {
      await atomicWriteText(rel, `# ${clean}\n\n`);
      setNewWorldFileName("");
      await loadWorldbuildingList();
      setSelectedWorldRel(rel);
      onVaultMutated();
      showToast(`已创建设定文档 ${rel}`);
    } catch (err) {
      setErrorMsg(formatErr(err));
    }
  }

  async function handleSaveArcSummaries() {
    try {
      const res = await atomicWriteText(
        "state/arc_summaries.md",
        arcContent,
        arcSha || undefined
      );
      setArcSha(res.sha256);
      onVaultMutated();
      showToast("已保存分卷滚动摘要 state/arc_summaries.md");
    } catch (err) {
      setErrorMsg(formatErr(err));
    }
  }

  async function handleSaveStyleGuide() {
    try {
      const res = await atomicWriteText(
        "style/guide.md",
        styleGuideContent,
        styleGuideSha || undefined
      );
      setStyleGuideSha(res.sha256);
      onVaultMutated();
      showToast("已保存文风规范 style/guide.md");
    } catch (err) {
      setErrorMsg(formatErr(err));
    }
  }

  async function handleAddBannedPhrase() {
    if (!newBannedPhrase.trim()) return;
    try {
      const { updatedYaml, added, phrases } = appendBannedPhraseYaml(
        bannedRaw,
        newBannedPhrase
      );
      if (!added) {
        setNewBannedPhrase("");
        return;
      }
      const res = await atomicWriteText(
        "style/banned-phrases.yaml",
        updatedYaml,
        bannedSha || undefined
      );
      setBannedRaw(updatedYaml);
      setBannedSha(res.sha256);
      setBannedPhrases(phrases);
      setNewBannedPhrase("");
      onVaultMutated();
      showToast("已添加至禁用词表");
    } catch (err) {
      setErrorMsg(formatErr(err));
    }
  }

  async function handleRemoveBannedPhrase(phrase: string) {
    try {
      const { updatedYaml, phrases } = removeBannedPhraseYaml(bannedRaw, phrase);
      const res = await atomicWriteText(
        "style/banned-phrases.yaml",
        updatedYaml,
        bannedSha || undefined
      );
      setBannedRaw(updatedYaml);
      setBannedSha(res.sha256);
      setBannedPhrases(phrases);
      onVaultMutated();
    } catch (err) {
      setErrorMsg(formatErr(err));
    }
  }

  const tabs: { id: BibleTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: "timeline", label: "人物时间轴", icon: Clock },
    { id: "foreshadow", label: "伏笔看板", icon: Bookmark },
    { id: "characters", label: "人物卡", icon: Users },
    { id: "worldbuilding", label: "世界观", icon: Globe },
    { id: "arc_summaries", label: "分卷摘要", icon: BookOpenText },
    { id: "style", label: "文风与禁用词", icon: Feather },
  ];

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-stone-50">
      {/* 故事圣经子导航栏 */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-stone-200 bg-white px-4">
        <nav className="flex items-center gap-1">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition",
                tab === id
                  ? "bg-stone-900 text-white"
                  : "text-stone-600 hover:bg-stone-100 hover:text-stone-900"
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        <div className="text-xs">
          {toast && <span className="font-medium text-emerald-700">{toast}</span>}
          {errorMsg && <span className="font-medium text-red-600">{errorMsg}</span>}
        </div>
      </header>

      {/* 1. 单人物纵向演变时间轴 */}
      {tab === "timeline" && (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <aside className="w-60 shrink-0 overflow-y-auto border-r border-stone-200 bg-white p-3">
            <div className="mb-2 px-1 text-[11px] font-semibold text-stone-500">
              选择角色查看演变
            </div>
            <ul className="space-y-1">
              {characters.map((c) => {
                const fm = c.parsed.frontmatter;
                const tl = timelinesByCharId[fm.id];
                const active = selectedCharId === fm.id;
                const roleInfo = ROLE_LABELS[fm.role];
                return (
                  <li key={fm.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedCharId(fm.id)}
                      className={cn(
                        "flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs transition",
                        active
                          ? "bg-stone-900 text-white"
                          : "text-stone-700 hover:bg-stone-100"
                      )}
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold">{fm.name}</div>
                        <div
                          className={cn(
                            "font-mono text-[10px]",
                            active ? "text-stone-300" : "text-stone-400"
                          )}
                        >
                          {fm.id} · {tl?.steps.length ?? 0} 章出场
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {tl && tl.totalConflicts > 0 && (
                          <span
                            title={`检测到 ${tl.totalConflicts} 处物品时间线冲突`}
                            className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-rose-600 text-[10px] font-bold text-white"
                          >
                            !
                          </span>
                        )}
                        <span
                          className={cn(
                            "rounded px-1.5 py-0.5 text-[10px]",
                            active ? "bg-stone-700 text-stone-100" : roleInfo.style
                          )}
                        >
                          {roleInfo.label}
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>

          <section className="flex-1 overflow-y-auto p-6">
            {!activeTimeline ? (
              <p className="text-sm text-stone-400">暂无人物卡数据。</p>
            ) : (
              <div className="mx-auto max-w-3xl space-y-5">
                {/* 初始状态基准卡 */}
                <div className="rounded-2xl border border-stone-200 bg-white p-5">
                  <div className="mb-2 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <UserCircle2 className="h-5 w-5 text-stone-700" />
                      <h2 className="text-base font-semibold text-stone-900">
                        {activeTimeline.character.name} · 初始设定基准
                      </h2>
                    </div>
                    <span className="font-mono text-xs text-stone-400">
                      {activeTimeline.character.id}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 text-xs text-stone-600 sm:grid-cols-2">
                    <div className="flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 text-stone-400" />
                      <span>初始位置：{activeTimeline.character.initial_state.location || "未设定"}</span>
                    </div>
                    <div>初始状态：{activeTimeline.character.initial_state.status || "未设定"}</div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
                    <Package className="h-3.5 w-3.5 text-stone-400" />
                    <span className="text-stone-500">初始物品：</span>
                    {activeTimeline.character.initial_state.inventory.length === 0 ? (
                      <span className="text-stone-400">无</span>
                    ) : (
                      activeTimeline.character.initial_state.inventory.map((it) => (
                        <span
                          key={it}
                          className="rounded-md bg-stone-100 px-2 py-0.5 text-stone-700"
                        >
                          {it}
                        </span>
                      ))
                    )}
                  </div>
                </div>

                {activeTimeline.steps.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-6 text-center text-xs text-stone-400">
                    尚未在 <code className="font-mono">state/snapshots/*.yaml</code>{" "}
                    中记录该角色的出场增量。章节定稿后通过 <code className="font-mono">sync-state</code>{" "}
                    并采纳状态补丁，时间轴将自动纵向展开。
                  </div>
                ) : (
                  <div className="relative space-y-4 border-l-2 border-stone-200 pl-6">
                    {activeTimeline.steps.map((step) => (
                      <div
                        key={step.chapterId}
                        className={cn(
                          "relative rounded-2xl border bg-white p-4 shadow-2xs",
                          step.inventoryConflicts.length > 0
                            ? "border-rose-300 ring-1 ring-rose-200"
                            : "border-stone-200"
                        )}
                      >
                        <span
                          className={cn(
                            "absolute -left-[31px] top-5 h-3 w-3 rounded-full border-2 border-white",
                            step.inventoryConflicts.length > 0
                              ? "bg-rose-600"
                              : "bg-stone-900"
                          )}
                        />

                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="rounded bg-stone-900 px-2 py-0.5 text-[11px] font-medium text-white">
                              第 {step.chapterIndex + 1} 章
                            </span>
                            <span className="font-semibold text-stone-900">
                              {step.chapterTitle}
                            </span>
                            <span className="font-mono text-[11px] text-stone-400">
                              {step.chapterId}
                            </span>
                          </div>
                          {step.inStoryTime && (
                            <span className="text-xs text-stone-500">
                              {step.inStoryTime}
                            </span>
                          )}
                        </div>

                        {step.inventoryConflicts.length > 0 && (
                          <div className="mb-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                            <div>
                              <strong>时间线物品冲突：</strong>本章试图移除尚未持有的物品「
                              {step.inventoryConflicts.join("、")}
                              」（可能是章节调序或前序快照遗漏所致）。
                            </div>
                          </div>
                        )}

                        <div className="mb-2 grid grid-cols-1 gap-1.5 text-xs text-stone-600 sm:grid-cols-2">
                          <div>位置：{step.location || "-"}</div>
                          <div>状态：{step.status || "-"}</div>
                        </div>

                        {step.goalShift && (
                          <div className="mb-2 rounded-lg bg-amber-50/70 px-2.5 py-1.5 text-xs text-amber-950">
                            <strong>目标转变：</strong>
                            {step.goalShift}
                          </div>
                        )}

                        {step.summary && (
                          <p className="mb-3 text-xs leading-relaxed text-stone-600">
                            {step.summary}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-1.5 border-t border-stone-100 pt-2.5 text-xs">
                          <span className="text-stone-400">本章末持有：</span>
                          {step.inventory.length === 0 && step.inventoryRemoved.length === 0 ? (
                            <span className="text-stone-400">无</span>
                          ) : (
                            <>
                              {step.inventory.map((it) => {
                                const isNew = step.inventoryAdded.includes(it);
                                return (
                                  <span
                                    key={it}
                                    className={cn(
                                      "rounded-md px-2 py-0.5",
                                      isNew
                                        ? "bg-emerald-100 font-medium text-emerald-900"
                                        : "bg-stone-100 text-stone-700"
                                    )}
                                  >
                                    {isNew ? `+ ${it}` : it}
                                  </span>
                                );
                              })}
                              {step.inventoryRemoved.map((rem) => (
                                <span
                                  key={`rem-${rem}`}
                                  className="rounded-md bg-rose-100 px-2 py-0.5 text-rose-800 line-through"
                                >
                                  - {rem}
                                </span>
                              ))}
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* 2. 伏笔看板 */}
      {tab === "foreshadow" && (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-5xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  value={fsStatusFilter}
                  onChange={(e) =>
                    setFsStatusFilter(e.target.value as ForeshadowStatus | "all")
                  }
                  className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5"
                >
                  <option value="all">全部状态 ({foreshadowItems.length})</option>
                  <option value="open">未回收 (open)</option>
                  <option value="hinted">已推进 (hinted)</option>
                  <option value="resolved">已回收 (resolved)</option>
                  <option value="abandoned">已废弃 (abandoned)</option>
                </select>
                <select
                  value={fsImportanceFilter}
                  onChange={(e) =>
                    setFsImportanceFilter(
                      e.target.value as "all" | "high" | "medium" | "low"
                    )
                  }
                  className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5"
                >
                  <option value="all">全部重要度</option>
                  <option value="high">高重要度</option>
                  <option value="medium">中重要度</option>
                  <option value="low">低重要度</option>
                </select>
              </div>
              <button
                type="button"
                onClick={handleStartNewForeshadow}
                className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800"
              >
                <Plus className="h-3.5 w-3.5" />
                新增伏笔
              </button>
            </div>

            {editingFs && (
              <div className="rounded-2xl border border-stone-300 bg-white p-4 text-xs shadow-sm">
                <div className="mb-3 flex items-center justify-between">
                  <span className="font-semibold text-stone-900">
                    编辑伏笔（ID: <code className="font-mono">{editingFs.id}</code>）
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditingFs(null)}
                    className="text-stone-400 hover:text-stone-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-stone-500">伏笔标题</label>
                    <input
                      type="text"
                      value={editingFs.title}
                      onChange={(e) =>
                        setEditingFs({ ...editingFs, title: e.target.value })
                      }
                      className="w-full rounded-lg border border-stone-200 px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-stone-500">埋设章 ID</label>
                    <input
                      type="text"
                      value={editingFs.planted_chapter}
                      onChange={(e) =>
                        setEditingFs({ ...editingFs, planted_chapter: e.target.value })
                      }
                      className="w-full rounded-lg border border-stone-200 px-2.5 py-1.5 font-mono"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-stone-500">目标回收章 ID</label>
                    <input
                      type="text"
                      value={editingFs.target_chapter ?? ""}
                      onChange={(e) =>
                        setEditingFs({ ...editingFs, target_chapter: e.target.value })
                      }
                      placeholder="例如 c012"
                      className="w-full rounded-lg border border-stone-200 px-2.5 py-1.5 font-mono"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-stone-500">状态</label>
                    <select
                      value={editingFs.status}
                      onChange={(e) =>
                        setEditingFs({
                          ...editingFs,
                          status: e.target.value as ForeshadowStatus,
                        })
                      }
                      className="w-full rounded-lg border border-stone-200 px-2.5 py-1.5"
                    >
                      <option value="open">未回收 (open)</option>
                      <option value="hinted">已推进 (hinted)</option>
                      <option value="resolved">已回收 (resolved)</option>
                      <option value="abandoned">已废弃 (abandoned)</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-stone-500">重要度</label>
                    <select
                      value={editingFs.importance}
                      onChange={(e) =>
                        setEditingFs({
                          ...editingFs,
                          importance: e.target.value as "low" | "medium" | "high",
                        })
                      }
                      className="w-full rounded-lg border border-stone-200 px-2.5 py-1.5"
                    >
                      <option value="high">高</option>
                      <option value="medium">中</option>
                      <option value="low">低</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-stone-500">目标窗口说明</label>
                    <input
                      type="text"
                      value={editingFs.target_window ?? ""}
                      onChange={(e) =>
                        setEditingFs({ ...editingFs, target_window: e.target.value })
                      }
                      className="w-full rounded-lg border border-stone-200 px-2.5 py-1.5"
                    />
                  </div>
                </div>
                <div className="mt-3">
                  <label className="mb-1 block text-stone-500">伏笔描述</label>
                  <textarea
                    rows={2}
                    value={editingFs.description}
                    onChange={(e) =>
                      setEditingFs({ ...editingFs, description: e.target.value })
                    }
                    className="w-full rounded-lg border border-stone-200 p-2"
                  />
                </div>
                <div className="mt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingFs(null)}
                    className="rounded-lg border border-stone-200 px-3 py-1.5 text-stone-600"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={!editingFs.title.trim()}
                    onClick={() => void handleSaveForeshadowItem(editingFs)}
                    className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-3.5 py-1.5 font-medium text-white hover:bg-stone-800 disabled:opacity-40"
                  >
                    <Save className="h-3.5 w-3.5" />
                    保存伏笔
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {filteredForeshadows.map((item) => {
                const st = FS_STATUS_LABELS[item.status];
                return (
                  <div
                    key={item.id}
                    className="flex flex-col justify-between rounded-2xl border border-stone-200 bg-white p-4 text-xs"
                  >
                    <div>
                      <div className="mb-1.5 flex items-start justify-between gap-2">
                        <h3 className="text-sm font-semibold text-stone-900">
                          {item.title}
                        </h3>
                        <span className={cn("rounded px-2 py-0.5 text-[10px] font-semibold", st.style)}>
                          {st.label}
                        </span>
                      </div>
                      <div className="mb-2 flex flex-wrap gap-2 font-mono text-[10px] text-stone-400">
                        <span>{item.id}</span>
                        <span>埋设: {item.planted_chapter}</span>
                        {item.target_chapter && <span>目标: {item.target_chapter}</span>}
                        <span>重要度: {item.importance}</span>
                      </div>
                      <p className="leading-relaxed text-stone-600">{item.description}</p>
                    </div>
                    <div className="mt-3 flex items-center justify-between border-t border-stone-100 pt-2.5">
                      <span className="text-[11px] text-stone-400">
                        {item.target_window || "未指定软窗口"}
                      </span>
                      <button
                        type="button"
                        onClick={() => setEditingFs(item)}
                        className="rounded-md border border-stone-200 px-2.5 py-1 text-[11px] text-stone-700 hover:bg-stone-100"
                      >
                        编辑
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 3. 人物卡内置编辑 */}
      {tab === "characters" && (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <aside className="flex w-64 shrink-0 flex-col border-r border-stone-200 bg-white p-3">
            <div className="mb-2 text-[11px] font-semibold text-stone-500">
              人物卡列表（characters/）
            </div>
            <ul className="flex-1 space-y-1 overflow-y-auto">
              {characters.map((c) => {
                const fm = c.parsed.frontmatter;
                const active = selectedCharId === fm.id;
                return (
                  <li key={fm.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedCharId(fm.id)}
                      className={cn(
                        "flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs",
                        active
                          ? "bg-stone-900 text-white"
                          : "text-stone-700 hover:bg-stone-100"
                      )}
                    >
                      <span className="truncate font-medium">{fm.name}</span>
                      <span className="font-mono text-[10px] opacity-70">{fm.id}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="mt-3 space-y-1.5 border-t border-stone-200 pt-3 text-xs">
              <input
                type="text"
                value={newCharId}
                onChange={(e) => setNewCharId(e.target.value)}
                placeholder="英文 ID（如 char_suqing）"
                className="w-full rounded-lg border border-stone-200 px-2 py-1.5 font-mono text-[11px]"
              />
              <input
                type="text"
                value={newCharName}
                onChange={(e) => setNewCharName(e.target.value)}
                placeholder="角色姓名"
                className="w-full rounded-lg border border-stone-200 px-2 py-1.5 text-xs"
              />
              <button
                type="button"
                disabled={!newCharId.trim() && !newCharName.trim()}
                onClick={() => void handleCreateCharacter()}
                className="flex w-full items-center justify-center gap-1 rounded-lg bg-stone-900 py-1.5 font-medium text-white hover:bg-stone-800 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                新建人物卡
              </button>
            </div>
          </aside>

          <section className="flex-1 overflow-y-auto p-6">
            {!charDraft ? (
              <p className="text-sm text-stone-400">选择或新建一张人物卡。</p>
            ) : (
              <div className="mx-auto max-w-3xl space-y-4 rounded-2xl border border-stone-200 bg-white p-5 text-xs">
                <div className="flex items-center justify-between border-b border-stone-100 pb-3">
                  <span className="font-mono text-stone-500">{charDraft.relPath}</span>
                  <button
                    type="button"
                    onClick={() => void handleSaveCharacterCard()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3.5 py-1.5 font-medium text-white hover:bg-stone-800"
                  >
                    <Save className="h-3.5 w-3.5" />
                    保存人物卡
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-stone-500">姓名</label>
                    <input
                      type="text"
                      value={charDraft.name}
                      onChange={(e) =>
                        setCharDraft({ ...charDraft, name: e.target.value })
                      }
                      className="w-full rounded-lg border border-stone-200 px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-stone-500">别名（顿号/逗号分隔）</label>
                    <input
                      type="text"
                      value={charDraft.aliasesText}
                      onChange={(e) =>
                        setCharDraft({ ...charDraft, aliasesText: e.target.value })
                      }
                      className="w-full rounded-lg border border-stone-200 px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-stone-500">定位</label>
                    <select
                      value={charDraft.role}
                      onChange={(e) =>
                        setCharDraft({
                          ...charDraft,
                          role: e.target.value as CharacterRole,
                        })
                      }
                      className="w-full rounded-lg border border-stone-200 px-2.5 py-1.5"
                    >
                      <option value="protagonist">主角 (protagonist)</option>
                      <option value="deuteragonist">核心配角 (deuteragonist)</option>
                      <option value="antagonist">反派 (antagonist)</option>
                      <option value="supporting">配角 (supporting)</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-stone-500">初始位置</label>
                    <input
                      type="text"
                      value={charDraft.initLocation}
                      onChange={(e) =>
                        setCharDraft({ ...charDraft, initLocation: e.target.value })
                      }
                      className="w-full rounded-lg border border-stone-200 px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-stone-500">初始状态</label>
                    <input
                      type="text"
                      value={charDraft.initStatus}
                      onChange={(e) =>
                        setCharDraft({ ...charDraft, initStatus: e.target.value })
                      }
                      className="w-full rounded-lg border border-stone-200 px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-stone-500">初始物品（顿号分隔）</label>
                    <input
                      type="text"
                      value={charDraft.initInventoryText}
                      onChange={(e) =>
                        setCharDraft({
                          ...charDraft,
                          initInventoryText: e.target.value,
                        })
                      }
                      className="w-full rounded-lg border border-stone-200 px-2.5 py-1.5"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-stone-500">
                    性格、说话方式与背景秘密（Markdown）
                  </label>
                  <textarea
                    rows={14}
                    value={charDraft.body}
                    onChange={(e) =>
                      setCharDraft({ ...charDraft, body: e.target.value })
                    }
                    className="w-full rounded-xl border border-stone-200 p-3 font-mono text-xs leading-relaxed text-stone-800 focus:border-stone-400 focus:outline-none"
                  />
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* 4. 世界观设定文档树 */}
      {tab === "worldbuilding" && (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <aside className="flex w-64 shrink-0 flex-col border-r border-stone-200 bg-white p-3">
            <div className="mb-2 text-[11px] font-semibold text-stone-500">
              世界观文档（worldbuilding/）
            </div>
            <ul className="flex-1 space-y-1 overflow-y-auto">
              {worldFiles.map((rel) => (
                <li key={rel}>
                  <button
                    type="button"
                    onClick={() => setSelectedWorldRel(rel)}
                    className={cn(
                      "w-full truncate rounded-lg px-2.5 py-2 text-left font-mono text-xs",
                      selectedWorldRel === rel
                        ? "bg-stone-900 text-white"
                        : "text-stone-700 hover:bg-stone-100"
                    )}
                  >
                    {rel.replace(/^worldbuilding\//, "")}
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex gap-1.5 border-t border-stone-200 pt-3 text-xs">
              <input
                type="text"
                value={newWorldFileName}
                onChange={(e) => setNewWorldFileName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleCreateWorldDoc();
                }}
                placeholder="新设定文件名…"
                className="flex-1 rounded-lg border border-stone-200 px-2 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={() => void handleCreateWorldDoc()}
                className="rounded-lg bg-stone-900 px-2.5 text-white hover:bg-stone-800"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </aside>

          <section className="flex-1 overflow-y-auto p-6">
            {!selectedWorldRel ? (
              <p className="text-sm text-stone-400">选择或新建一份世界观设定文档。</p>
            ) : (
              <div className="mx-auto max-w-3xl space-y-3 rounded-2xl border border-stone-200 bg-white p-5">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs text-stone-500">
                    {selectedWorldRel}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleSaveWorldDoc()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-stone-800"
                  >
                    <Save className="h-3.5 w-3.5" />
                    保存设定
                  </button>
                </div>
                <textarea
                  rows={22}
                  value={worldContent}
                  onChange={(e) => setWorldContent(e.target.value)}
                  className="w-full rounded-xl border border-stone-200 p-3.5 font-mono text-xs leading-relaxed text-stone-800 focus:border-stone-400 focus:outline-none"
                />
              </div>
            )}
          </section>
        </div>
      )}

      {/* 5. 分卷滚动摘要 */}
      {tab === "arc_summaries" && (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-3xl space-y-3 rounded-2xl border border-stone-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-stone-900">
                  分卷/阶段剧情滚动摘要
                </h2>
                <p className="font-mono text-[11px] text-stone-400">
                  state/arc_summaries.md · 长篇防失忆核心上下文
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleSaveArcSummaries()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-stone-800"
              >
                <Save className="h-3.5 w-3.5" />
                保存摘要
              </button>
            </div>
            <textarea
              rows={22}
              value={arcContent}
              onChange={(e) => setArcContent(e.target.value)}
              className="w-full rounded-xl border border-stone-200 p-3.5 font-mono text-xs leading-relaxed text-stone-800 focus:border-stone-400 focus:outline-none"
            />
          </div>
        </div>
      )}

      {/* 6. 文风规范与禁用词管理 */}
      {tab === "style" && (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto grid max-w-5xl grid-cols-1 gap-5 lg:grid-cols-3">
            <div className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5 lg:col-span-2">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-stone-900">
                    文风规范与作者样章
                  </h2>
                  <p className="font-mono text-[11px] text-stone-400">style/guide.md</p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveStyleGuide()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-stone-800"
                >
                  <Save className="h-3.5 w-3.5" />
                  保存文风规范
                </button>
              </div>
              <textarea
                rows={22}
                value={styleGuideContent}
                onChange={(e) => setStyleGuideContent(e.target.value)}
                className="w-full rounded-xl border border-stone-200 p-3.5 font-mono text-xs leading-relaxed text-stone-800 focus:border-stone-400 focus:outline-none"
              />
            </div>

            <div className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5 text-xs">
              <div>
                <h2 className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
                  <Ban className="h-4 w-4 text-amber-600" />
                  AI 腔禁用词表（{bannedPhrases.length}）
                </h2>
                <p className="mt-0.5 font-mono text-[11px] text-stone-400">
                  style/banned-phrases.yaml
                </p>
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newBannedPhrase}
                  onChange={(e) => setNewBannedPhrase(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleAddBannedPhrase();
                  }}
                  placeholder="输入讨厌的套话后回车…"
                  className="flex-1 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs focus:border-stone-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleAddBannedPhrase()}
                  className="rounded-lg bg-stone-900 px-3 font-medium text-white hover:bg-stone-800"
                >
                  添加
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5 pt-1">
                {bannedPhrases.map((phrase) => (
                  <span
                    key={phrase}
                    className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-amber-950"
                  >
                    <span>{phrase}</span>
                    <button
                      type="button"
                      onClick={() => void handleRemoveBannedPhrase(phrase)}
                      title="移除此禁用词"
                      className="text-amber-600 hover:text-rose-600"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function formatErr(err: unknown): string {
  if (typeof err === "object" && err !== null && "message" in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err);
}
