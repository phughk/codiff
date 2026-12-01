// @ts-check

const { createRenamePatch, splitLines } = require('./line-diff.cjs');

/**
 * @typedef {import('../../core/types.ts').ChangedFile} ChangedFile
 * @typedef {import('../../core/types.ts').DiffSection} DiffSection
 * @typedef {{oldPath: string; path: string; similarity: number}} FilePair
 */

const DEFAULT_PAIRING_THRESHOLD = 0.5;
const DEFAULT_PAIRING_MAX_BYTES = 1_000_000;

/** @param {DiffSection | undefined} section */
const isUsableSection = (section) =>
  section != null &&
  !section.binary &&
  (section.loadState == null || section.loadState === 'ready');

/**
 * Read one side of a whole-file add or delete. Prefers loaded contents and
 * falls back to the patch, which holds every line of an added or deleted file.
 *
 * @param {ChangedFile} file
 * @param {'old' | 'new'} side
 * @returns {string | null}
 */
const readWholeFileSide = (file, side) => {
  if (file.sections.length !== 1) {
    return null;
  }
  const section = file.sections[0];
  if (!section || !isUsableSection(section)) {
    return null;
  }
  const loaded = side === 'old' ? section.oldFile?.contents : section.newFile?.contents;
  if (typeof loaded === 'string' && loaded.length > 0) {
    return loaded;
  }
  const marker = side === 'old' ? '-' : '+';
  const lines = [];
  let inHunk = false;
  for (const line of (section.patch || '').split('\n')) {
    if (line.startsWith('@@')) {
      inHunk = true;
      continue;
    }
    if (!inHunk) {
      continue;
    }
    if (line.startsWith(marker)) {
      lines.push(line.slice(1));
    } else if (line.startsWith(' ')) {
      // A whole-file add/delete has no context; context means a partial patch.
      return null;
    }
  }
  return lines.length > 0 ? `${lines.join('\n')}\n` : null;
};

/** @param {string} line */
const normalizeLine = (line) => line.trim();

/**
 * Share of non-blank lines the two files have in common, counted as a
 * multiset, over the larger file's non-blank line count.
 *
 * @param {ReadonlyArray<string>} oldLines
 * @param {ReadonlyArray<string>} newLines
 */
const getLineSimilarity = (oldLines, newLines) => {
  /** @type {Map<string, number>} */
  const counts = new Map();
  let oldCount = 0;
  for (const line of oldLines) {
    const key = normalizeLine(line);
    if (!key) {
      continue;
    }
    oldCount += 1;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let newCount = 0;
  let shared = 0;
  for (const line of newLines) {
    const key = normalizeLine(line);
    if (!key) {
      continue;
    }
    newCount += 1;
    const remaining = counts.get(key) ?? 0;
    if (remaining > 0) {
      shared += 1;
      counts.set(key, remaining - 1);
    }
  }
  const larger = Math.max(oldCount, newCount);
  return larger === 0 ? 0 : shared / larger;
};

/** @param {string} path */
const basename = (path) => path.split('/').at(-1) ?? path;

/**
 * Pair deleted files with added files whose contents are similar enough, and
 * replace each pair with one synthetic rename. Renames the host already
 * reported are kept as they are.
 *
 * @param {ReadonlyArray<ChangedFile>} files
 * @param {{threshold?: number; maxBytes?: number}} [options]
 * @returns {{files: Array<ChangedFile>; pairs: Array<FilePair>; skipped: Array<string>}}
 */
const pairFiles = (
  files,
  { maxBytes = DEFAULT_PAIRING_MAX_BYTES, threshold = DEFAULT_PAIRING_THRESHOLD } = {},
) => {
  /** @type {Array<string>} */
  const skipped = [];
  /** @type {Array<{file: ChangedFile; lines: Array<string>}>} */
  const deleted = [];
  /** @type {Array<{file: ChangedFile; lines: Array<string>}>} */
  const added = [];

  for (const file of files) {
    const isDeleted = file.status === 'deleted';
    const isAdded = file.status === 'added' || file.status === 'untracked';
    if (!isDeleted && !isAdded) {
      continue;
    }
    const contents = readWholeFileSide(file, isDeleted ? 'old' : 'new');
    if (contents == null || contents.length > maxBytes) {
      skipped.push(file.path);
      continue;
    }
    (isDeleted ? deleted : added).push({ file, lines: splitLines(contents) });
  }

  /** @type {Array<{added: number; deleted: number; nameMatch: boolean; score: number}>} */
  const candidates = [];
  for (const [deletedIndex, left] of deleted.entries()) {
    for (const [addedIndex, right] of added.entries()) {
      const score = getLineSimilarity(left.lines, right.lines);
      if (score >= threshold) {
        candidates.push({
          added: addedIndex,
          deleted: deletedIndex,
          nameMatch: basename(left.file.path) === basename(right.file.path),
          score,
        });
      }
    }
  }
  candidates.sort(
    (left, right) =>
      right.score - left.score ||
      Number(right.nameMatch) - Number(left.nameMatch) ||
      left.deleted - right.deleted ||
      left.added - right.added,
  );

  /** @type {Set<number>} */
  const usedDeleted = new Set();
  /** @type {Set<number>} */
  const usedAdded = new Set();
  /** @type {Map<string, {deleted: ChangedFile; added: ChangedFile; score: number}>} */
  const pairByAddedPath = new Map();
  /** @type {Set<string>} */
  const pairedDeletedPaths = new Set();
  for (const candidate of candidates) {
    if (usedDeleted.has(candidate.deleted) || usedAdded.has(candidate.added)) {
      continue;
    }
    usedDeleted.add(candidate.deleted);
    usedAdded.add(candidate.added);
    const left = deleted[candidate.deleted];
    const right = added[candidate.added];
    if (!left || !right) {
      continue;
    }
    pairByAddedPath.set(right.file.path, {
      added: right.file,
      deleted: left.file,
      score: candidate.score,
    });
    pairedDeletedPaths.add(left.file.path);
  }

  /** @type {Array<FilePair>} */
  const pairs = [];
  /** @type {Array<ChangedFile>} */
  const result = [];
  for (const file of files) {
    if (pairedDeletedPaths.has(file.path) && file.status === 'deleted') {
      continue;
    }
    const pair = pairByAddedPath.get(file.path);
    if (!pair) {
      result.push(file);
      continue;
    }
    const oldContents = readWholeFileSide(pair.deleted, 'old') ?? '';
    const newContents = readWholeFileSide(pair.added, 'new') ?? '';
    const addedSection = pair.added.sections[0];
    pairs.push({ oldPath: pair.deleted.path, path: pair.added.path, similarity: pair.score });
    result.push({
      fingerprint: `${pair.deleted.fingerprint}>${pair.added.fingerprint}:paired`,
      oldPath: pair.deleted.path,
      path: pair.added.path,
      sections: [
        {
          binary: false,
          id: `${addedSection?.id ?? pair.added.path}:paired`,
          kind: addedSection?.kind ?? 'commit',
          loadState: 'ready',
          patch: createRenamePatch(
            pair.deleted.path,
            pair.added.path,
            oldContents,
            newContents,
            pair.score,
          ),
        },
      ],
      status: 'renamed',
    });
  }

  return { files: result, pairs, skipped };
};

module.exports = {
  DEFAULT_PAIRING_THRESHOLD,
  getLineSimilarity,
  pairFiles,
  readWholeFileSide,
};
