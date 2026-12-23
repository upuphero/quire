import type {
  ChapterSnapshot,
  CharacterCardFrontmatter,
  NovelConfig,
} from "./schemas";

export interface TimelineStep {
  chapterId: string;
  chapterIndex: number;
  chapterTitle: string;
  inStoryTime: string;
  summary: string;
  location: string;
  status: string;
  goalShift?: string;
  inventory: string[];
  inventoryAdded: string[];
  inventoryRemoved: string[];
  /** Items removed in this chapter that the character did not possess yet (e.g. after reordering chapters) */
  inventoryConflicts: string[];
}

export interface CharacterTimelineResult {
  character: CharacterCardFrontmatter;
  steps: TimelineStep[];
  totalConflicts: number;
}

/**
 * Reduce a character's vertical evolution timeline strictly following the dynamic
 * chapter order in `novel.config.yaml`. Flags any `inventory_remove` that attempts
 * to remove an item not currently in the character's inventory (catches reorder contradictions).
 */
export function reduceCharacterTimeline(
  character: CharacterCardFrontmatter,
  config: NovelConfig | null,
  snapshotsByChapter: Record<string, ChapterSnapshot>,
  chapterTitles: Record<string, string>
): CharacterTimelineResult {
  const orderedIds = (config?.volumes ?? []).flatMap((v) => v.chapters);

  let currentLocation = character.initial_state.location;
  let currentStatus = character.initial_state.status;
  let currentInventory = [...character.initial_state.inventory];

  const steps: TimelineStep[] = [];
  let totalConflicts = 0;

  orderedIds.forEach((chapterId, chapterIndex) => {
    const snap = snapshotsByChapter[chapterId];
    if (!snap) return;

    const delta = snap.character_deltas[character.id];
    if (!delta) return;

    if (delta.location) currentLocation = delta.location;
    if (delta.status) currentStatus = delta.status;

    const inventoryAdded: string[] = [];
    for (const item of delta.inventory_add) {
      if (!currentInventory.includes(item)) {
        currentInventory.push(item);
      }
      inventoryAdded.push(item);
    }

    const inventoryRemoved: string[] = [];
    const inventoryConflicts: string[] = [];
    for (const item of delta.inventory_remove) {
      const idx = currentInventory.indexOf(item);
      if (idx === -1) {
        inventoryConflicts.push(item);
        totalConflicts++;
      } else {
        currentInventory.splice(idx, 1);
      }
      inventoryRemoved.push(item);
    }

    steps.push({
      chapterId,
      chapterIndex,
      chapterTitle: chapterTitles[chapterId] || chapterId,
      inStoryTime: snap.in_story_time,
      summary: snap.summary,
      location: currentLocation,
      status: currentStatus,
      goalShift: delta.goal_shift,
      inventory: [...currentInventory],
      inventoryAdded,
      inventoryRemoved,
      inventoryConflicts,
    });
  });

  return {
    character,
    steps,
    totalConflicts,
  };
}
