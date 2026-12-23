import { create } from "zustand";
import type { ChapterStatus, NovelConfig, NovelLanguage } from "@/lib/schemas";
import type { VaultInfo } from "@/lib/tauriApi";
import type { UpdateCheckResult } from "@/lib/updater";

export interface ChapterMetaSummary {
  id: string;
  title: string;
  status: ChapterStatus;
  language?: NovelLanguage;
}

export type ActiveWorkbenchView = "studio" | "inbox" | "bible";
export type RightDrawerTab = "blueprint" | "foreshadow" | "reviews" | "agent";

const AGENT_CMD_STORAGE_KEY = "quire.customAgentCmd";

function loadSavedAgentCmd(): string {
  try {
    return window.localStorage.getItem(AGENT_CMD_STORAGE_KEY) || "agy";
  } catch {
    return "agy";
  }
}

interface UiState {
  activeVault: VaultInfo | null;
  activeView: ActiveWorkbenchView;
  novelConfig: NovelConfig | null;
  novelConfigRaw: string;
  novelConfigSha: string;
  chapterSummaries: Record<string, ChapterMetaSummary>;
  selectedChapterId: string | null;
  leftSidebarOpen: boolean;
  rightSidebarOpen: boolean;
  rightTab: RightDrawerTab;
  languageOverride: NovelLanguage | null;
  pendingProposals: string[];
  customAgentCmd: string;
  appVersion: string;
  updateInfo: UpdateCheckResult | null;

  setVault: (vault: VaultInfo | null) => void;
  setActiveView: (view: ActiveWorkbenchView) => void;
  setNovelConfigState: (config: NovelConfig, raw: string, sha: string) => void;
  setChapterSummaries: (map: Record<string, ChapterMetaSummary>) => void;
  upsertChapterSummary: (summary: ChapterMetaSummary) => void;
  setSelectedChapterId: (id: string | null) => void;
  toggleLeftSidebar: () => void;
  toggleRightSidebar: () => void;
  setRightSidebarOpen: (open: boolean) => void;
  setRightTab: (tab: RightDrawerTab) => void;
  setLanguageOverride: (lang: NovelLanguage | null) => void;
  setPendingProposals: (paths: string[]) => void;
  setCustomAgentCmd: (cmd: string) => void;
  setAppVersion: (version: string) => void;
  setUpdateInfo: (info: UpdateCheckResult | null) => void;
  resetVaultState: () => void;
}

export const useUiStore = create<UiState>((set) => ({
  activeVault: null,
  activeView: "studio",
  novelConfig: null,
  novelConfigRaw: "",
  novelConfigSha: "",
  chapterSummaries: {},
  selectedChapterId: null,
  leftSidebarOpen: true,
  rightSidebarOpen: true,
  rightTab: "blueprint",
  languageOverride: null,
  pendingProposals: [],
  customAgentCmd: typeof window !== "undefined" ? loadSavedAgentCmd() : "agy",
  appVersion: "0.1.0",
  updateInfo: null,

  setVault: (vault) => set({ activeVault: vault }),
  setActiveView: (activeView) => set({ activeView }),
  setNovelConfigState: (novelConfig, novelConfigRaw, novelConfigSha) =>
    set({ novelConfig, novelConfigRaw, novelConfigSha }),
  setChapterSummaries: (chapterSummaries) => set({ chapterSummaries }),
  upsertChapterSummary: (summary) =>
    set((s) => ({
      chapterSummaries: { ...s.chapterSummaries, [summary.id]: summary },
    })),
  setSelectedChapterId: (selectedChapterId) =>
    set({ selectedChapterId, languageOverride: null }),
  toggleLeftSidebar: () =>
    set((s) => ({ leftSidebarOpen: !s.leftSidebarOpen })),
  toggleRightSidebar: () =>
    set((s) => ({ rightSidebarOpen: !s.rightSidebarOpen })),
  setRightSidebarOpen: (rightSidebarOpen) => set({ rightSidebarOpen }),
  setRightTab: (rightTab) => set({ rightTab, rightSidebarOpen: true }),
  setLanguageOverride: (languageOverride) => set({ languageOverride }),
  setPendingProposals: (pendingProposals) => set({ pendingProposals }),
  setCustomAgentCmd: (customAgentCmd) => {
    try {
      window.localStorage.setItem(AGENT_CMD_STORAGE_KEY, customAgentCmd);
    } catch {
      // Ignore storage failures in restricted environments
    }
    set({ customAgentCmd });
  },
  setAppVersion: (appVersion) => set({ appVersion }),
  setUpdateInfo: (updateInfo) => set({ updateInfo }),
  resetVaultState: () =>
    set({
      activeVault: null,
      activeView: "studio",
      novelConfig: null,
      novelConfigRaw: "",
      novelConfigSha: "",
      chapterSummaries: {},
      selectedChapterId: null,
      pendingProposals: [],
    }),
}));
