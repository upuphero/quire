export type AgentTaskAction =
  | "plan-blueprint"
  | "draft-chapter"
  | "review-critique"
  | "review-polish"
  | "sync-state";

export interface AgentPromptContext {
  chapterId: string;
  chapterTitle: string;
  chapterOrderLabel: string;
  baseSha256?: string;
}

export function buildAgentPrompt(
  action: AgentTaskAction,
  ctx: AgentPromptContext
): string {
  const header = `目标章节：${ctx.chapterOrderLabel}（ID: ${ctx.chapterId}，标题：《${ctx.chapterTitle}》）`;

  switch (action) {
    case "plan-blueprint":
      return [
        `请使用 \`plan-blueprint\` 技能为本章共创/完善章节蓝图。`,
        header,
        `请先阅读 novel.config.yaml、state/arc_summaries.md、近 3 章 state/snapshots/*.yaml 与活跃伏笔，然后输出 blueprint 提案至 proposals/ 并运行 validate-proposal.mjs 自检。`,
      ].join("\n");

    case "draft-chapter":
      return [
        `请使用 \`draft-chapter\` 技能按黄金上下文漏斗起草本章初稿。`,
        header,
        `请严格遵循 style/guide.md 文风与 style/banned-phrases.yaml 禁用词表，结合 blueprints/${ctx.chapterId}.yaml 与上一章结尾起草正文，输出 draft 提案至 proposals/ 并完成自检。`,
      ].join("\n");

    case "review-critique":
      return [
        `请使用 \`review-chapter\` 技能的「模式 A（审稿挑刺报告）」检查 chapters/${ctx.chapterId}.md。`,
        header,
        `重点核查：时间线/物品连续性（防吃书）、人物 OOC、蓝图钩子兑现与 AI 腔套话。每条批注请务必用 \`> 原文精确摘录\` 引用原句以便定位，输出 review 提案至 proposals/ 并完成自检。`,
      ].join("\n");

    case "review-polish":
      return [
        `请使用 \`review-chapter\` 技能的「模式 B（文笔润色改稿）」精修 chapters/${ctx.chapterId}.md。`,
        header,
        ctx.baseSha256
          ? `当前正文 base_sha256：\`${ctx.baseSha256}\`（请写入 revision 提案 Frontmatter）`
          : `请先计算 chapters/${ctx.chapterId}.md 当前 SHA-256 并写入 revision 提案的 base_sha256。`,
        `请严格保留未涉及改动的正常段落，零命中 style/banned-phrases.yaml，输出 revision 提案至 proposals/ 并完成自检。`,
      ].join("\n");

    case "sync-state":
      return [
        `请使用 \`sync-state\` 技能为已定稿的 chapters/${ctx.chapterId}.md 提取状态快照与伏笔变更。`,
        header,
        `请提取故事时间、约 200 字客观剧情摘要、人物状态与物品增量（character_deltas）及伏笔增改（新增 ID 采用 fs_${ctx.chapterId}_01 格式），输出 state_patch 提案至 proposals/ 并完成自检。`,
      ].join("\n");
  }
}
