// @ts-check

const {
  getSectionWalkthroughHunks,
  isGeneratedWalkthroughFile,
} = require('../../core/lib/narrative-walkthrough-diff.cjs');

/**
 * @typedef {import('../../core/types.ts').ChangedFile} ChangedFile
 * @typedef {import('../../core/types.ts').DiffSection} DiffSection
 * @typedef {{sign: '-' | '+'; text: string; line: number}} BlockLine
 * @typedef {{
 *   key: string;
 *   file: ChangedFile;
 *   section: DiffSection;
 *   hunkIndex: number;
 *   blockIndex: number;
 *   lines: Array<BlockLine>;
 * }} RawBlock
 * @typedef {'block' | 'move' | 'rename' | 'file-op' | 'generated' | 'snapshot'} StagedUnitKind
 * @typedef {{start: number; end: number}} LineRange
 * @typedef {{
 *   id: string;
 *   kind: StagedUnitKind;
 *   path: string;
 *   oldPath?: string;
 *   sectionId: string;
 *   oldRange?: LineRange;
 *   newRange?: LineRange;
 *   added: number;
 *   deleted: number;
 *   patch?: string;
 *   summary?: string;
 *   moveFrom?: {path: string; sectionId: string; range: LineRange};
 *   innerPatch?: string;
 *   similarity?: number;
 * }} StagedUnit
 * @typedef {{
 *   removed: {blockKey: string; indexes: Array<number>};
 *   added: {blockKey: string; indexes: Array<number>};
 *   score: number;
 * }} DetectedMove
 */

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const MODE_LINE = /^(?:old mode|new mode) /m;

/** @param {string} path */
const isSnapshotPath = (path) => {
  const parts = path.toLowerCase().split('/');
  const name = parts.at(-1) ?? '';
  return (
    parts.includes('__snapshots__') ||
    parts.slice(0, -1).includes('snapshots') ||
    name.endsWith('.snap') ||
    name.endsWith('.snapshot')
  );
};

/** @param {DiffSection} section */
const isPatchSection = (section) =>
  !section.binary &&
  (section.loadState == null || section.loadState === 'ready') &&
  typeof section.patch === 'string' &&
  HUNK_HEADER.test(section.patch.split('\n').find((line) => line.startsWith('@@')) ?? '');

/**
 * Split every hunk of a section into change blocks: runs of `-`/`+` lines
 * with no unchanged line between them.
 *
 * @param {ChangedFile} file
 * @param {DiffSection} section
 * @returns {Array<RawBlock>}
 */
const extractSectionBlocks = (file, section) => {
  /** @type {Array<RawBlock>} */
  const blocks = [];
  let hunkIndex = 0;
  let oldLine = 0;
  let newLine = 0;
  /** @type {RawBlock | null} */
  let current = null;
  let blockIndex = 0;

  const closeBlock = () => {
    if (current && current.lines.length > 0) {
      blocks.push(current);
    }
    current = null;
  };

  for (const line of (section.patch || '').split('\n')) {
    const header = HUNK_HEADER.exec(line);
    if (header) {
      closeBlock();
      hunkIndex += 1;
      blockIndex = 0;
      oldLine = Number(header[1]);
      newLine = Number(header[3]);
      continue;
    }
    if (hunkIndex === 0) {
      continue;
    }
    if (line.startsWith('-') || line.startsWith('+')) {
      if (!current) {
        blockIndex += 1;
        current = {
          blockIndex,
          file,
          hunkIndex,
          key: `${section.id}:h${hunkIndex}.b${blockIndex}`,
          lines: [],
          section,
        };
      }
      if (line.startsWith('-')) {
        current.lines.push({ line: oldLine, sign: '-', text: line.slice(1) });
        oldLine += 1;
      } else {
        current.lines.push({ line: newLine, sign: '+', text: line.slice(1) });
        newLine += 1;
      }
    } else if (line.startsWith('\\')) {
      // "\ No newline at end of file" belongs to the previous line.
    } else {
      closeBlock();
      oldLine += 1;
      newLine += 1;
    }
  }
  closeBlock();
  return blocks;
};

/**
 * Collect the raw change blocks Codiff can split into units, plus whole-file
 * units for sections that have no line-level patch.
 *
 * @param {ReadonlyArray<ChangedFile>} files
 * @returns {{blocks: Array<RawBlock>; fileUnits: Array<StagedUnit>}}
 */
const extractRawBlocks = (files) => {
  /** @type {Array<RawBlock>} */
  const blocks = [];
  /** @type {Array<StagedUnit>} */
  const fileUnits = [];

  for (const file of files) {
    for (const section of file.sections) {
      const base = {
        path: file.path,
        sectionId: section.id,
        ...(file.oldPath && file.oldPath !== file.path ? { oldPath: file.oldPath } : {}),
      };
      const generated = isGeneratedWalkthroughFile(file);
      if (generated || isSnapshotPath(file.path)) {
        const counts = { added: 0, deleted: 0 };
        for (const hunk of getSectionWalkthroughHunks(file, section)) {
          counts.added += hunk.added;
          counts.deleted += hunk.deleted;
        }
        const snapshot = isSnapshotPath(file.path);
        fileUnits.push({
          ...base,
          ...counts,
          id: `${section.id}:${snapshot ? 'snapshot' : 'generated'}`,
          kind: snapshot ? 'snapshot' : 'generated',
          summary: snapshot ? 'Snapshot file' : 'Generated file',
        });
        continue;
      }

      const renamed = file.status === 'renamed' && Boolean(base.oldPath);
      if (renamed) {
        fileUnits.push({
          ...base,
          added: 0,
          deleted: 0,
          id: `${section.id}:rename`,
          kind: 'rename',
          summary: `Renamed from ${base.oldPath}`,
        });
      }
      if (MODE_LINE.test(section.patch || '')) {
        fileUnits.push({
          ...base,
          added: 0,
          deleted: 0,
          id: `${section.id}:mode`,
          kind: 'file-op',
          summary: 'File mode changed',
        });
      }
      if (!isPatchSection(section)) {
        if (!renamed) {
          fileUnits.push({
            ...base,
            added: 0,
            deleted: 0,
            id: `${section.id}:file`,
            kind: 'file-op',
            summary: section.binary
              ? `Binary file ${file.status}`
              : (section.summary?.reason ?? `File ${file.status}`),
          });
        }
        continue;
      }
      blocks.push(...extractSectionBlocks(file, section));
    }
  }

  return { blocks, fileUnits };
};

/** @param {ReadonlyArray<BlockLine>} lines @param {'-' | '+'} sign */
const getRange = (lines, sign) => {
  const numbers = lines.filter((line) => line.sign === sign).map((line) => line.line);
  if (numbers.length === 0) {
    return undefined;
  }
  return { end: Math.max(...numbers), start: Math.min(...numbers) };
};

/** @param {ReadonlyArray<BlockLine>} lines */
const formatBlockPatch = (lines) => lines.map((line) => `${line.sign}${line.text}`).join('\n');

/**
 * Split a block's line indexes into consecutive runs, removing taken indexes.
 *
 * @param {number} length
 * @param {ReadonlyArray<{indexes: ReadonlySet<number>; tag: number}>} taken
 * @returns {Array<{indexes: Array<number>; tag: number | null}>}
 */
const splitIntoPieces = (length, taken) => {
  /** @type {Array<{indexes: Array<number>; tag: number | null}>} */
  const pieces = [];
  for (let index = 0; index < length; index += 1) {
    const tag = taken.find((entry) => entry.indexes.has(index))?.tag ?? null;
    const previous = pieces.at(-1);
    const previousIndex = previous?.indexes.at(-1);
    if (previous && previous.tag === tag && previousIndex === index - 1) {
      previous.indexes.push(index);
    } else {
      pieces.push({ indexes: [index], tag });
    }
  }
  return pieces;
};

/**
 * Turn raw blocks plus detected moves into stable units. Blocks are cut at
 * move edges, then numbered in line order, so ids depend only on the diff.
 *
 * @param {ReadonlyArray<RawBlock>} blocks
 * @param {ReadonlyArray<DetectedMove>} moves
 * @param {(left: ReadonlyArray<string>, right: ReadonlyArray<string>) => string} buildInnerPatch
 * @returns {Array<StagedUnit>}
 */
const buildBlockUnits = (blocks, moves, buildInnerPatch) => {
  /** @type {Map<string, Array<{indexes: ReadonlySet<number>; tag: number}>>} */
  const takenByBlock = new Map();
  for (const [moveIndex, move] of moves.entries()) {
    for (const part of [move.removed, move.added]) {
      const list = takenByBlock.get(part.blockKey) ?? [];
      list.push({ indexes: new Set(part.indexes), tag: moveIndex });
      takenByBlock.set(part.blockKey, list);
    }
  }

  /** @type {Array<StagedUnit>} */
  const units = [];
  /** @type {Map<number, {removed?: {id: string; block: RawBlock; lines: Array<BlockLine>}; added?: {id: string; block: RawBlock; lines: Array<BlockLine>}}>} */
  const movePieces = new Map();
  /** @type {Map<string, number>} */
  const pieceCounterByHunk = new Map();

  for (const block of blocks) {
    const hunkKey = `${block.section.id}:h${block.hunkIndex}`;
    const pieces = splitIntoPieces(block.lines.length, takenByBlock.get(block.key) ?? []);
    for (const piece of pieces) {
      const pieceNumber = (pieceCounterByHunk.get(hunkKey) ?? 0) + 1;
      pieceCounterByHunk.set(hunkKey, pieceNumber);
      const id = `${hunkKey}.b${pieceNumber}`;
      const lines = piece.indexes.map((index) => block.lines[index]).filter((line) => line != null);
      if (piece.tag == null) {
        units.push({
          added: lines.filter((line) => line.sign === '+').length,
          deleted: lines.filter((line) => line.sign === '-').length,
          id,
          kind: 'block',
          ...(getRange(lines, '+') ? { newRange: getRange(lines, '+') } : {}),
          ...(getRange(lines, '-') ? { oldRange: getRange(lines, '-') } : {}),
          ...(block.file.oldPath && block.file.oldPath !== block.file.path
            ? { oldPath: block.file.oldPath }
            : {}),
          patch: formatBlockPatch(lines),
          path: block.file.path,
          sectionId: block.section.id,
        });
        continue;
      }
      const entry = movePieces.get(piece.tag) ?? {};
      const side = lines.every((line) => line.sign === '-') ? 'removed' : 'added';
      const existing = entry[side];
      // A moved run split by interleaved lines stays one half under its first id.
      entry[side] = existing
        ? { ...existing, lines: [...existing.lines, ...lines] }
        : { block, id, lines };
      movePieces.set(piece.tag, entry);
    }
  }

  for (const [moveIndex, entry] of [...movePieces.entries()].sort(([a], [b]) => a - b)) {
    const { added, removed } = entry;
    if (!added || !removed) {
      continue;
    }
    const oldRange = getRange(removed.lines, '-');
    const newRange = getRange(added.lines, '+');
    if (!oldRange || !newRange) {
      continue;
    }
    units.push({
      added: added.lines.length,
      deleted: removed.lines.length,
      id: `move:${removed.id}>${added.id}`,
      innerPatch: buildInnerPatch(
        removed.lines.map((line) => line.text),
        added.lines.map((line) => line.text),
      ),
      kind: 'move',
      moveFrom: {
        path: removed.block.file.path,
        range: oldRange,
        sectionId: removed.block.section.id,
      },
      newRange,
      oldRange,
      patch: `${formatBlockPatch(removed.lines)}\n${formatBlockPatch(added.lines)}`,
      path: added.block.file.path,
      sectionId: added.block.section.id,
      similarity: moves[moveIndex]?.score,
    });
  }

  return units;
};

module.exports = {
  buildBlockUnits,
  extractRawBlocks,
  extractSectionBlocks,
  isSnapshotPath,
};
