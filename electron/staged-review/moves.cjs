// @ts-check

const { diffLines } = require('./line-diff.cjs');

/**
 * @typedef {import('./blocks.cjs').RawBlock} RawBlock
 * @typedef {import('./blocks.cjs').DetectedMove} DetectedMove
 * @typedef {{blockKey: string; path: string; indexes: Array<number>; texts: Array<string>}} Run
 * @typedef {{
 *   removedRun: number;
 *   addedRun: number;
 *   removedSpan: [number, number];
 *   addedSpan: [number, number];
 *   matched: number;
 *   score: number;
 * }} Candidate
 */

const DEFAULT_MOVE_THRESHOLD = 0.6;
/** Matched meaningful lines a move needs (brackets and blank lines do not count). */
const DEFAULT_MOVE_MIN_LINES = 2;
/** Total lines a move needs on each side, so a two-line match cannot qualify alone. */
const MIN_MOVE_SPAN_LINES = 3;
/** Matched lines further apart than this start a new cluster. */
const MAX_CLUSTER_GAP = 3;

/** @param {string} text */
const normalize = (text) => text.trim().replace(/\s+/g, ' ');

/**
 * A line carries meaning when it is not blank and not only brackets or
 * punctuation, so `}` or `);` cannot make two runs look alike.
 *
 * @param {string} text
 */
const isMeaningful = (text) => {
  const value = normalize(text);
  return value.length > 0 && /[A-Za-z0-9_$@#"'`]/.test(value) && value !== 'end';
};

/**
 * @param {ReadonlyArray<RawBlock>} blocks
 * @param {'-' | '+'} sign
 * @returns {Array<Run>}
 */
const collectRuns = (blocks, sign) =>
  blocks
    .map((block) => {
      /** @type {Array<number>} */
      const indexes = [];
      for (const [index, line] of block.lines.entries()) {
        if (line.sign === sign) {
          indexes.push(index);
        }
      }
      return {
        blockKey: block.key,
        indexes,
        path: block.file.path,
        texts: indexes.map((index) => block.lines[index]?.text ?? ''),
      };
    })
    .filter((run) => run.indexes.length > 0);

/**
 * @param {ReadonlyArray<string>} texts
 * @param {number} start
 * @param {number} end inclusive
 */
const countMeaningful = (texts, start, end) => {
  let count = 0;
  for (let index = start; index <= end; index += 1) {
    if (isMeaningful(texts[index] ?? '')) {
      count += 1;
    }
  }
  return count;
};

/**
 * Align a removed run with an added run and return each dense cluster of
 * matched meaningful lines as a candidate move.
 *
 * @param {Run} removed
 * @param {Run} added
 * @param {number} removedRun
 * @param {number} addedRun
 * @param {{threshold: number; minLines: number}} options
 * @returns {Array<Candidate>}
 */
const findCandidates = (removed, added, removedRun, addedRun, { minLines, threshold }) => {
  const ops = diffLines(
    removed.texts,
    added.texts,
    (left, right) => normalize(left) === normalize(right),
  );
  /** @type {Array<[number, number]>} */
  const matches = [];
  for (const op of ops) {
    if (op.type === 'equal' && isMeaningful(removed.texts[op.oldIndex] ?? '')) {
      matches.push([op.oldIndex, op.newIndex]);
    }
  }
  /** @type {Array<Array<[number, number]>>} */
  const clusters = [];
  for (const match of matches) {
    const cluster = clusters.at(-1);
    const last = cluster?.at(-1);
    if (
      cluster &&
      last &&
      countMeaningful(removed.texts, last[0] + 1, match[0] - 1) <= MAX_CLUSTER_GAP &&
      countMeaningful(added.texts, last[1] + 1, match[1] - 1) <= MAX_CLUSTER_GAP
    ) {
      cluster.push(match);
    } else {
      clusters.push([match]);
    }
  }

  /** @type {Array<Candidate>} */
  const candidates = [];
  for (const cluster of clusters) {
    const first = cluster[0];
    const last = cluster.at(-1);
    if (!first || !last || cluster.length < minLines) {
      continue;
    }
    const removedMeaningful = countMeaningful(removed.texts, first[0], last[0]);
    const addedMeaningful = countMeaningful(added.texts, first[1], last[1]);
    const score = cluster.length / Math.max(removedMeaningful, addedMeaningful, 1);
    if (score >= threshold) {
      const [removedSpan, addedSpan] = extendSpans(
        removed.texts,
        added.texts,
        [first[0], last[0]],
        [first[1], last[1]],
      );
      if (
        removedSpan[1] - removedSpan[0] + 1 < MIN_MOVE_SPAN_LINES ||
        addedSpan[1] - addedSpan[0] + 1 < MIN_MOVE_SPAN_LINES
      ) {
        continue;
      }
      // Score the final spans, so lines pulled in by extension cannot turn a
      // couple of shared lines into a move.
      const finalScore = scoreSpans(removed.texts, added.texts, removedSpan, addedSpan);
      if (finalScore < threshold) {
        continue;
      }
      candidates.push({
        addedRun,
        addedSpan,
        matched: cluster.length,
        removedRun,
        removedSpan,
        score: finalScore,
      });
    }
  }
  return candidates;
};

/**
 * Share of meaningful lines that match between two spans, aligned in order
 * with whitespace ignored, over the larger span's meaningful line count.
 *
 * @param {ReadonlyArray<string>} removed
 * @param {ReadonlyArray<string>} added
 * @param {[number, number]} removedSpan
 * @param {[number, number]} addedSpan
 */
const scoreSpans = (removed, added, removedSpan, addedSpan) => {
  const left = removed.slice(removedSpan[0], removedSpan[1] + 1);
  const right = added.slice(addedSpan[0], addedSpan[1] + 1);
  let matched = 0;
  for (const op of diffLines(left, right, (a, b) => normalize(a) === normalize(b))) {
    if (op.type === 'equal' && isMeaningful(left[op.oldIndex] ?? '')) {
      matched += 1;
    }
  }
  const total = Math.max(
    left.filter((line) => isMeaningful(line)).length,
    right.filter((line) => isMeaningful(line)).length,
    1,
  );
  return matched / total;
};

/**
 * Whether the line pair at these positions belongs to the moved code: equal
 * after normalising whitespace, or both only punctuation (closing brackets).
 *
 * @param {ReadonlyArray<string>} removed
 * @param {ReadonlyArray<string>} added
 * @param {number} removedIndex
 * @param {number} addedIndex
 */
const linesAlign = (removed, added, removedIndex, addedIndex) => {
  const left = removed[removedIndex];
  const right = added[addedIndex];
  if (left == null || right == null) {
    return false;
  }
  return normalize(left) === normalize(right) || (!isMeaningful(left) && !isMeaningful(right));
};

/**
 * Grow a matched span outwards over lines that still line up on both sides,
 * including a short run of edited lines when an aligned line follows it, so a
 * moved function keeps its edited line and closing brackets.
 *
 * @param {ReadonlyArray<string>} removed
 * @param {ReadonlyArray<string>} added
 * @param {[number, number]} removedSpan
 * @param {[number, number]} addedSpan
 * @returns {[[number, number], [number, number]]}
 */
const extendSpans = (removed, added, removedSpan, addedSpan) => {
  let [removedStart, removedEnd] = removedSpan;
  let [addedStart, addedEnd] = addedSpan;

  const growForward = () => {
    for (let step = 1; step <= MAX_CLUSTER_GAP + 1; step += 1) {
      const removedIndex = removedEnd + step;
      const addedIndex = addedEnd + step;
      if (removedIndex >= removed.length || addedIndex >= added.length) {
        // Edited lines at the very end still belong to the move when both
        // sides end together.
        if (removedIndex === removed.length && addedIndex === added.length && step > 1) {
          removedEnd = removedIndex - 1;
          addedEnd = addedIndex - 1;
          return true;
        }
        return false;
      }
      if (linesAlign(removed, added, removedIndex, addedIndex)) {
        removedEnd = removedIndex;
        addedEnd = addedIndex;
        return true;
      }
    }
    return false;
  };
  const growBackward = () => {
    for (let step = 1; step <= MAX_CLUSTER_GAP + 1; step += 1) {
      const removedIndex = removedStart - step;
      const addedIndex = addedStart - step;
      if (removedIndex < 0 || addedIndex < 0) {
        if (removedIndex === -1 && addedIndex === -1 && step > 1) {
          removedStart = 0;
          addedStart = 0;
          return true;
        }
        return false;
      }
      if (linesAlign(removed, added, removedIndex, addedIndex)) {
        removedStart = removedIndex;
        addedStart = addedIndex;
        return true;
      }
    }
    return false;
  };

  while (growForward()) {
    // Keep extending while lines align.
  }
  while (growBackward()) {
    // Keep extending while lines align.
  }
  return [
    [removedStart, removedEnd],
    [addedStart, addedEnd],
  ];
};

/** @param {[number, number]} left @param {[number, number]} right */
const overlaps = (left, right) => left[0] <= right[1] && right[0] <= left[1];

/**
 * Detect code that moved between places (files or positions), allowing small
 * edits. A pairing is dropped when either side also matches another run, so
 * repeated boilerplate is never reported as a move.
 *
 * @param {ReadonlyArray<RawBlock>} blocks
 * @param {{threshold?: number; minLines?: number}} [options]
 * @returns {Array<DetectedMove>}
 */
const detectMoves = (
  blocks,
  { minLines = DEFAULT_MOVE_MIN_LINES, threshold = DEFAULT_MOVE_THRESHOLD } = {},
) => {
  const removedRuns = collectRuns(blocks, '-');
  const addedRuns = collectRuns(blocks, '+');

  // Index meaningful added lines so only runs sharing enough lines are aligned.
  /** @type {Map<string, Set<number>>} */
  const addedRunsByLine = new Map();
  for (const [runIndex, run] of addedRuns.entries()) {
    for (const text of run.texts) {
      if (!isMeaningful(text)) {
        continue;
      }
      const key = normalize(text);
      const set = addedRunsByLine.get(key) ?? new Set();
      set.add(runIndex);
      addedRunsByLine.set(key, set);
    }
  }

  /** @type {Array<Candidate>} */
  const candidates = [];
  for (const [removedIndex, removed] of removedRuns.entries()) {
    /** @type {Map<number, number>} */
    const shared = new Map();
    for (const text of removed.texts) {
      if (!isMeaningful(text)) {
        continue;
      }
      for (const addedIndex of addedRunsByLine.get(normalize(text)) ?? []) {
        shared.set(addedIndex, (shared.get(addedIndex) ?? 0) + 1);
      }
    }
    for (const [addedIndex, count] of shared) {
      const added = addedRuns[addedIndex];
      // The same block's - and + lines are an in-place edit, not a move.
      if (!added || count < minLines || added.blockKey === removed.blockKey) {
        continue;
      }
      candidates.push(
        ...findCandidates(removed, added, removedIndex, addedIndex, { minLines, threshold }),
      );
    }
  }

  // Ambiguity guard: a span that matches more than one counterpart is repeated
  // code, and any pairing of it would be a guess.
  const ambiguous = new Set();
  for (const [index, candidate] of candidates.entries()) {
    for (const [otherIndex, other] of candidates.entries()) {
      if (index === otherIndex) {
        continue;
      }
      const sameRemoved =
        candidate.removedRun === other.removedRun &&
        candidate.addedRun !== other.addedRun &&
        overlaps(candidate.removedSpan, other.removedSpan);
      const sameAdded =
        candidate.addedRun === other.addedRun &&
        candidate.removedRun !== other.removedRun &&
        overlaps(candidate.addedSpan, other.addedSpan);
      if (sameRemoved || sameAdded) {
        ambiguous.add(index);
        ambiguous.add(otherIndex);
      }
    }
  }

  const ordered = candidates
    .map((candidate, index) => ({ candidate, index }))
    .filter(({ index }) => !ambiguous.has(index))
    .sort(
      (left, right) =>
        right.candidate.score - left.candidate.score ||
        right.candidate.matched - left.candidate.matched ||
        left.candidate.removedRun - right.candidate.removedRun ||
        left.candidate.addedRun - right.candidate.addedRun,
    );

  /** @type {Map<number, Array<[number, number]>>} */
  const usedRemoved = new Map();
  /** @type {Map<number, Array<[number, number]>>} */
  const usedAdded = new Map();
  /** @type {Array<DetectedMove>} */
  const moves = [];
  for (const { candidate } of ordered) {
    const removedUsed = usedRemoved.get(candidate.removedRun) ?? [];
    const addedUsed = usedAdded.get(candidate.addedRun) ?? [];
    if (
      removedUsed.some((span) => overlaps(span, candidate.removedSpan)) ||
      addedUsed.some((span) => overlaps(span, candidate.addedSpan))
    ) {
      continue;
    }
    removedUsed.push(candidate.removedSpan);
    addedUsed.push(candidate.addedSpan);
    usedRemoved.set(candidate.removedRun, removedUsed);
    usedAdded.set(candidate.addedRun, addedUsed);
    const removed = removedRuns[candidate.removedRun];
    const added = addedRuns[candidate.addedRun];
    if (!removed || !added) {
      continue;
    }
    moves.push({
      added: {
        blockKey: added.blockKey,
        indexes: added.indexes.slice(candidate.addedSpan[0], candidate.addedSpan[1] + 1),
      },
      removed: {
        blockKey: removed.blockKey,
        indexes: removed.indexes.slice(candidate.removedSpan[0], candidate.removedSpan[1] + 1),
      },
      score: candidate.score,
    });
  }

  // Deterministic order: by removed position, then added position.
  return moves.sort(
    (left, right) =>
      left.removed.blockKey.localeCompare(right.removed.blockKey) ||
      (left.removed.indexes[0] ?? 0) - (right.removed.indexes[0] ?? 0) ||
      left.added.blockKey.localeCompare(right.added.blockKey),
  );
};

module.exports = {
  DEFAULT_MOVE_MIN_LINES,
  DEFAULT_MOVE_THRESHOLD,
  detectMoves,
  isMeaningful,
};
