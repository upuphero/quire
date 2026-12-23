import { create } from "zustand";
import type { ChapterStatus, NovelConfig, NovelLanguage } from "@/lib/schemas";
import type { VaultInfo } from "@/lib/tauriApi";

export interface ChapterMetaSummary {
  id: string;
  title: string;
  status: ChapterStatus;
  language?: NovelLanguage;
}

interface UiState {
  activeVault: VaultInfo | null;
  novelConfig: NovelConfig | null;
  novelConfigRaw: string;
  novelConfigSha: string;
  chapterSummaries: Record<string, ChapterMetaSummary>;
  selectedChapterId: string | null;
  leftSidebarOpen: boolean;
  rightSidebarOpen: boolean;
  languageOverride: NovelLanguage | null;
  pendingProposals: string[];

  setVault: (vault: VaultInfo | null) => void;
  setNovelConfigState: (config: NovelConfig, raw: string, sha: string) => void;
  setChapterSummaries: (map: Record<string, ChapterMetaSummary>) => void;
  upsertChapterSummary: (summary: ChapterMetaSummary) => void;
  setSelectedChapterId: (id: string | null) => void;
  toggleLeftSidebar: () => void;
  toggleRightSidebar: () => void;
  setLanguageOverride: (lang: NovelLanguage | null) => void;
  setPendingProposals: (paths: string[]) => void;
  resetVaultState: () => void;
}

export const useUiStore = create<UiState>((set) => ({
  activeVault: null,
  novelConfig: null,
  novelConfigRaw: "",
  novelConfigSha: "",
  chapterSummaries: {},
  selectedChapterId: null,
  leftSidebarOpen: true,
  rightSidebarOpen: false,
  languageOverride: null,
  pendingProposals: [],

  setVault: (vault) => set({ activeVault: vault }),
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
  setLanguageOverride: (languageOverride) => set({ languageOverride }),
  setPendingProposals: (pendingProposals) => set({ pendingProposals }),
  resetVaultState: () =>
    set({
      activeVault: null,
      novelConfig: null,
      novelConfigRaw: "",
      novelConfigSha: "",
      chapterSummaries: {},
      selectedChapterId: null,
      pendingProposals: [],
    }),
}));
