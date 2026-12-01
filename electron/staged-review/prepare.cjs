// @ts-check

const { buildBlockUnits, extractRawBlocks } = require('./blocks.cjs');
const { pairFiles } = require('./file-pairing.cjs');
const { buildUnifiedHunks } = require('./line-diff.cjs');
const { detectMoves } = require('./moves.cjs');

/**
 * @typedef {import('../../core/types.ts').ChangedFile} ChangedFile
 * @typedef {import('./blocks.cjs').StagedUnit} StagedUnit
 * @typedef {import('./file-pairing.cjs').FilePair} FilePair
 */

/**
 * Bump whenever pairing, block, or move rules change, so cached plans built
 * with the old rules (and therefore old unit ids) are not reused.
 */
const STAGED_REVIEW_ALGORITHM_VERSION = 2;

/** @param {string} line */
const normalizeWhitespace = (line) => line.trim().replace(/\s+/g, ' ');

/**
 * What changed between the two halves of a move. Whitespace is ignored, like
 * in move detection, so re-indenting moved code does not mark every line.
 *
 * @param {ReadonlyArray<string>} left
 * @param {ReadonlyArray<string>} right
 */
const buildInnerPatch = (left, right) =>
  buildUnifiedHunks(left, right, {
    context: 2,
    equals: (a, b) => normalizeWhitespace(a) === normalizeWhitespace(b),
  }).join('\n');

const KIND_ORDER = { block: 3, 'file-op': 1, generated: 2, move: 3, rename: 0, snapshot: 2 };

/** @param {StagedUnit} unit */
const unitPosition = (unit) => unit.newRange?.start ?? unit.oldRange?.start ?? 0;

/**
 * Everything Codiff works out before the agent runs: paired renames, change
 * blocks, detected moves, and one unit for each file-level operation.
 *
 * @param {ReadonlyArray<ChangedFile>} inputFiles
 * @returns {{files: Array<ChangedFile>; units: Array<StagedUnit>; pairs: Array<FilePair>; skipped: Array<string>}}
 */
const prepareStagedReview = (inputFiles) => {
  const { files, pairs, skipped } = pairFiles(inputFiles);
  const { blocks, fileUnits } = extractRawBlocks(files);
  const moves = detectMoves(blocks);
  const blockUnits = buildBlockUnits(blocks, moves, buildInnerPatch);
  const pathOrder = new Map(files.map((file, index) => [file.path, index]));
  const units = [...fileUnits, ...blockUnits].sort(
    (left, right) =>
      (pathOrder.get(left.path) ?? 0) - (pathOrder.get(right.path) ?? 0) ||
      KIND_ORDER[left.kind] - KIND_ORDER[right.kind] ||
      unitPosition(left) - unitPosition(right) ||
      left.id.localeCompare(right.id),
  );
  return { files, pairs, skipped, units };
};

module.exports = { STAGED_REVIEW_ALGORITHM_VERSION, prepareStagedReview };
