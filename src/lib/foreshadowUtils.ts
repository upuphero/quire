import type { ForeshadowItem, NovelConfig } from "./schemas";

export interface ForeshadowAlertEntry {
  item: ForeshadowItem;
  /** Signed array-index distance: targetIndex - currentIndex (null if target_chapter not in active volumes) */
  distance: number | null;
  urgency: "due" | "upcoming" | "overdue" | "open";
}

/**
 * Compute active foreshadowing reminders relative to `currentChapterId`
 * strictly using `novel.config.yaml` chapter array index differences (NEVER parsing chapter ID numbers).
 */
export function computeForeshadowAlerts(
  items: ForeshadowItem[],
  config: NovelConfig | null,
  currentChapterId: string | null,
  upcomingWindow = 2
): ForeshadowAlertEntry[] {
  const activeItems = items.filter(
    (item) => item.status === "open" || item.status === "hinted"
  );

  const orderedIds = (config?.volumes ?? []).flatMap((v) => v.chapters);
  const indexMap = new Map<string, number>();
  orderedIds.forEach((id, idx) => indexMap.set(id, idx));

  const currentIdx = currentChapterId ? (indexMap.get(currentChapterId) ?? null) : null;

  const entries: ForeshadowAlertEntry[] = activeItems.map((item) => {
    const targetIdx = item.target_chapter
      ? (indexMap.get(item.target_chapter) ?? null)
      : null;

    if (currentIdx === null || targetIdx === null) {
      return { item, distance: null, urgency: "open" };
    }

    const distance = targetIdx - currentIdx;
    let urgency: ForeshadowAlertEntry["urgency"] = "open";
    if (distance === 0) {
      urgency = "due";
    } else if (distance < 0) {
      urgency = "overdue";
    } else if (distance <= upcomingWindow) {
      urgency = "upcoming";
    }

    return { item, distance, urgency };
  });

  const rank: Record<ForeshadowAlertEntry["urgency"], number> = {
    due: 0,
    overdue: 1,
    upcoming: 2,
    open: 3,
  };

  return entries.sort((a, b) => {
    if (rank[a.urgency] !== rank[b.urgency]) {
      return rank[a.urgency] - rank[b.urgency];
    }
    if (a.distance !== null && b.distance !== null) {
      return Math.abs(a.distance) - Math.abs(b.distance);
    }
    return a.item.id.localeCompare(b.item.id);
  });
}
