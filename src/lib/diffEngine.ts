export type InlineDiffTokenType = "equal" | "delete" | "insert";

export interface InlineDiffToken {
  type: InlineDiffTokenType;
  text: string;
}

export type HunkKind = "unchanged" | "modified" | "added" | "removed";

export interface ParagraphHunk {
  id: string;
  kind: HunkKind;
  originalParagraphs: string[];
  proposedParagraphs: string[];
  /** Character-level inline diff tokens for modified blocks (one array per visual comparison row) */
  inlineRows: InlineDiffToken[][];
}

export type HunkDecision = "accept" | "keep";

export interface BannedPhraseSegment {
  text: string;
  bannedPhrase: string | null;
}

export function splitParagraphs(markdownBody: string): string[] {
  const normalized = markdownBody.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  return normalized
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}

/**
 * Character-level LCS diff (Unicode code-point safe) for Chinese & English prose paragraphs.
 */
export function computeInlineDiff(original: string, proposed: string): InlineDiffToken[] {
  if (original === proposed) {
    return original ? [{ type: "equal", text: original }] : [];
  }

  const a = Array.from(original);
  const b = Array.from(proposed);

  // Trim shared prefix and suffix for O(1) fast path on small edits inside long paragraphs
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  const tokens: InlineDiffToken[] = [];
  const push = (type: InlineDiffTokenType, text: string) => {
    if (!text) return;
    const last = tokens[tokens.length - 1];
    if (last && last.type === type) {
      last.text += text;
    } else {
      tokens.push({ type, text });
    }
  };

  if (prefix > 0) {
    push("equal", a.slice(0, prefix).join(""));
  }

  // Fallback for extraordinarily long totally-rewritten blocks (> 2000 * 2000 matrix)
  if (midA.length * midB.length > 2_000_000) {
    if (midA.length > 0) push("delete", midA.join(""));
    if (midB.length > 0) push("insert", midB.join(""));
  } else if (midA.length === 0) {
    push("insert", midB.join(""));
  } else if (midB.length === 0) {
    push("delete", midA.join(""));
  } else {
    const n = midA.length;
    const m = midB.length;
    const dp = new Uint32Array((n + 1) * (m + 1));
    const cols = m + 1;

    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i * cols + j] = dp[(i + 1) * cols + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * cols + j];
          const right = dp[i * cols + (j + 1)];
          dp[i * cols + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        push("equal", midA[i]);
        i++;
        j++;
      } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
        push("delete", midA[i]);
        i++;
      } else {
        push("insert", midB[j]);
        j++;
      }
    }
    while (i < n) {
      push("delete", midA[i++]);
    }
    while (j < m) {
      push("insert", midB[j++]);
    }
  }

  if (suffix > 0) {
    push("equal", a.slice(a.length - suffix).join(""));
  }

  return tokens;
}

/**
 * Two-layer diff:
 * 1) Outer layer groups changed paragraphs into independently selectable Hunks.
 * 2) Inner layer computes character-level inline diffs for every modified Hunk.
 */
export function computeParagraphHunks(
  originalMarkdown: string,
  proposedMarkdown: string
): ParagraphHunk[] {
  const orig = splitParagraphs(originalMarkdown);
  const prop = splitParagraphs(proposedMarkdown);

  const n = orig.length;
  const m = prop.length;
  const dp = new Uint32Array((n + 1) * (m + 1));
  const cols = m + 1;

  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (orig[i] === prop[j]) {
        dp[i * cols + j] = dp[(i + 1) * cols + (j + 1)] + 1;
      } else {
        const down = dp[(i + 1) * cols + j];
        const right = dp[i * cols + (j + 1)];
        dp[i * cols + j] = down >= right ? down : right;
      }
    }
  }

  type Op = { type: "equal" | "delete" | "insert"; text: string };
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (orig[i] === prop[j]) {
      ops.push({ type: "equal", text: orig[i] });
      i++;
      j++;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
      ops.push({ type: "delete", text: orig[i] });
      i++;
    } else {
      ops.push({ type: "insert", text: prop[j] });
      j++;
    }
  }
  while (i < n) ops.push({ type: "delete", text: orig[i++] });
  while (j < m) ops.push({ type: "insert", text: prop[j++] });

  const hunks: ParagraphHunk[] = [];
  let idx = 0;
  let hunkSeq = 0;

  while (idx < ops.length) {
    if (ops[idx].type === "equal") {
      const equalGroup: string[] = [];
      while (idx < ops.length && ops[idx].type === "equal") {
        equalGroup.push(ops[idx].text);
        idx++;
      }
      hunks.push({
        id: `hunk_${hunkSeq++}`,
        kind: "unchanged",
        originalParagraphs: equalGroup,
        proposedParagraphs: equalGroup,
        inlineRows: [],
      });
    } else {
      const delGroup: string[] = [];
      const insGroup: string[] = [];
      while (idx < ops.length && ops[idx].type !== "equal") {
        if (ops[idx].type === "delete") delGroup.push(ops[idx].text);
        else insGroup.push(ops[idx].text);
        idx++;
      }

      if (delGroup.length > 0 && insGroup.length > 0) {
        const inlineRows: InlineDiffToken[][] =
          delGroup.length === insGroup.length
            ? delGroup.map((o, k) => computeInlineDiff(o, insGroup[k]))
            : [computeInlineDiff(delGroup.join("\n\n"), insGroup.join("\n\n"))];

        hunks.push({
          id: `hunk_${hunkSeq++}`,
          kind: "modified",
          originalParagraphs: delGroup,
          proposedParagraphs: insGroup,
          inlineRows,
        });
      } else if (insGroup.length > 0) {
        hunks.push({
          id: `hunk_${hunkSeq++}`,
          kind: "added",
          originalParagraphs: [],
          proposedParagraphs: insGroup,
          inlineRows: insGroup.map((p) => [{ type: "insert", text: p }]),
        });
      } else {
        hunks.push({
          id: `hunk_${hunkSeq++}`,
          kind: "removed",
          originalParagraphs: delGroup,
          proposedParagraphs: [],
          inlineRows: delGroup.map((p) => [{ type: "delete", text: p }]),
        });
      }
    }
  }

  return hunks;
}

/**
 * Merge hunks into final Markdown body according to per-hunk accept/keep decisions.
 */
export function mergeSelectedHunks(
  hunks: ParagraphHunk[],
  decisions: Record<string, HunkDecision>
): string {
  const output: string[] = [];
  for (const hunk of hunks) {
    if (hunk.kind === "unchanged") {
      output.push(...hunk.originalParagraphs);
      continue;
    }
    const decision = decisions[hunk.id] ?? "accept";
    if (decision === "accept") {
      output.push(...hunk.proposedParagraphs);
    } else {
      output.push(...hunk.originalParagraphs);
    }
  }
  return output.join("\n\n");
}

/**
 * Split text into segments marking any matches against `bannedPhrases`.
 */
export function splitTextWithBannedHighlights(
  text: string,
  bannedPhrases: string[]
): BannedPhraseSegment[] {
  const phrases = bannedPhrases
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .sort((a, b) => b.length - a.length);

  if (!text || phrases.length === 0) {
    return text ? [{ text, bannedPhrase: null }] : [];
  }

  const segments: BannedPhraseSegment[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    let bestIdx = -1;
    let bestPhrase = "";

    for (const phrase of phrases) {
      const found = text.indexOf(phrase, cursor);
      if (found !== -1 && (bestIdx === -1 || found < bestIdx)) {
        bestIdx = found;
        bestPhrase = phrase;
      }
    }

    if (bestIdx === -1) {
      segments.push({ text: text.slice(cursor), bannedPhrase: null });
      break;
    }

    if (bestIdx > cursor) {
      segments.push({ text: text.slice(cursor, bestIdx), bannedPhrase: null });
    }
    segments.push({ text: bestPhrase, bannedPhrase: bestPhrase });
    cursor = bestIdx + bestPhrase.length;
  }

  return segments;
}

export function findBannedPhrasesInText(
  text: string,
  bannedPhrases: string[]
): string[] {
  const hits: string[] = [];
  for (const p of bannedPhrases) {
    const trimmed = p.trim();
    if (trimmed && text.includes(trimmed) && !hits.includes(trimmed)) {
      hits.push(trimmed);
    }
  }
  return hits;
}
