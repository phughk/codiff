// @ts-check

/**
 * A small line diff used by staged review to build rename patches for paired
 * files and inner diffs for moved blocks. The packaged app does not ship the
 * `diff` package to the main process, so this stays dependency-free.
 */

/**
 * @typedef {{type: 'equal' | 'delete' | 'insert'; oldIndex: number; newIndex: number}} DiffOp
 */

/**
 * Split text into lines without the trailing newline producing an empty line.
 *
 * @param {string} text
 */
const splitLines = (text) => {
  if (text === '') {
    return [];
  }
  const lines = text.split('\n');
  if (lines.at(-1) === '') {
    lines.pop();
  }
  return lines;
};

/**
 * Myers' O(ND) diff over two line arrays, compared with `equals`.
 *
 * @param {ReadonlyArray<string>} oldLines
 * @param {ReadonlyArray<string>} newLines
 * @param {(left: string, right: string) => boolean} [equals]
 * @returns {Array<DiffOp>}
 */
const diffLines = (oldLines, newLines, equals = (left, right) => left === right) => {
  // Trim the common prefix and suffix first; most pairs differ in a few places.
  let start = 0;
  while (
    start < oldLines.length &&
    start < newLines.length &&
    equals(oldLines[start] ?? '', newLines[start] ?? '')
  ) {
    start += 1;
  }
  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (
    oldEnd > start &&
    newEnd > start &&
    equals(oldLines[oldEnd - 1] ?? '', newLines[newEnd - 1] ?? '')
  ) {
    oldEnd -= 1;
    newEnd -= 1;
  }

  /** @type {Array<DiffOp>} */
  const ops = [];
  for (let index = 0; index < start; index += 1) {
    ops.push({ newIndex: index, oldIndex: index, type: 'equal' });
  }

  const n = oldEnd - start;
  const m = newEnd - start;
  const max = n + m;
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  /** @type {Array<Int32Array>} */
  const trace = [];

  let found = n === 0 && m === 0;
  for (let d = 0; d <= max && !found; d += 1) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && (v[offset + k - 1] ?? 0) < (v[offset + k + 1] ?? 0))
          ? (v[offset + k + 1] ?? 0)
          : (v[offset + k - 1] ?? 0) + 1;
      let y = x - k;
      while (x < n && y < m && equals(oldLines[start + x] ?? '', newLines[start + y] ?? '')) {
        x += 1;
        y += 1;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
  }

  /** @type {Array<DiffOp>} */
  const middle = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0 && (x > 0 || y > 0); d -= 1) {
    const previous = trace[d];
    if (!previous) {
      break;
    }
    const k = x - y;
    const previousK =
      k === -d || (k !== d && (previous[offset + k - 1] ?? 0) < (previous[offset + k + 1] ?? 0))
        ? k + 1
        : k - 1;
    const previousX = previous[offset + previousK] ?? 0;
    const previousY = previousX - previousK;
    while (x > previousX && y > previousY) {
      x -= 1;
      y -= 1;
      middle.push({ newIndex: start + y, oldIndex: start + x, type: 'equal' });
    }
    if (d > 0) {
      if (x === previousX) {
        y -= 1;
        middle.push({ newIndex: start + y, oldIndex: start + x, type: 'insert' });
      } else {
        x -= 1;
        middle.push({ newIndex: start + y, oldIndex: start + x, type: 'delete' });
      }
    }
  }
  while (x > 0 && y > 0) {
    x -= 1;
    y -= 1;
    middle.push({ newIndex: start + y, oldIndex: start + x, type: 'equal' });
  }
  ops.push(...groupChanges(middle.reverse()));

  for (let index = 0; index < oldLines.length - oldEnd; index += 1) {
    ops.push({ newIndex: newEnd + index, oldIndex: oldEnd + index, type: 'equal' });
  }
  return ops;
};

/**
 * Within each run of changes, list deletions before insertions, like git.
 *
 * @param {ReadonlyArray<DiffOp>} ops
 * @returns {Array<DiffOp>}
 */
const groupChanges = (ops) => {
  /** @type {Array<DiffOp>} */
  const result = [];
  /** @type {Array<DiffOp>} */
  let deletes = [];
  /** @type {Array<DiffOp>} */
  let inserts = [];
  const flush = () => {
    result.push(...deletes, ...inserts);
    deletes = [];
    inserts = [];
  };
  for (const op of ops) {
    if (op.type === 'equal') {
      flush();
      result.push(op);
    } else if (op.type === 'delete') {
      deletes.push(op);
    } else {
      inserts.push(op);
    }
  }
  flush();
  return result;
};

/**
 * Build unified-diff hunks (`@@ ... @@` plus lines) from two line arrays.
 *
 * @param {ReadonlyArray<string>} oldLines
 * @param {ReadonlyArray<string>} newLines
 * @param {{context?: number; equals?: (left: string, right: string) => boolean}} [options]
 */
const buildUnifiedHunks = (oldLines, newLines, { context = 3, equals } = {}) => {
  const ops = diffLines(oldLines, newLines, equals);
  /** @type {Array<string>} */
  const output = [];
  let index = 0;
  while (index < ops.length) {
    // Find the next change.
    while (index < ops.length && ops[index]?.type === 'equal') {
      index += 1;
    }
    if (index >= ops.length) {
      break;
    }
    const hunkStart = Math.max(0, index - context);
    let hunkEnd = index;
    // Extend while changes are within 2 * context of each other.
    let lastChange = index;
    while (hunkEnd < ops.length) {
      if (ops[hunkEnd]?.type !== 'equal') {
        lastChange = hunkEnd;
      } else if (hunkEnd - lastChange > context * 2) {
        break;
      }
      hunkEnd += 1;
    }
    hunkEnd = Math.min(ops.length, lastChange + context + 1);
    const slice = ops.slice(hunkStart, hunkEnd);
    const first = slice[0];
    if (!first) {
      break;
    }
    const oldCount = slice.filter((op) => op.type !== 'insert').length;
    const newCount = slice.filter((op) => op.type !== 'delete').length;
    const oldStart = oldCount === 0 ? first.oldIndex : first.oldIndex + 1;
    const newStart = newCount === 0 ? first.newIndex : first.newIndex + 1;
    output.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const op of slice) {
      if (op.type === 'equal') {
        output.push(` ${newLines[op.newIndex] ?? ''}`);
      } else if (op.type === 'delete') {
        output.push(`-${oldLines[op.oldIndex] ?? ''}`);
      } else {
        output.push(`+${newLines[op.newIndex] ?? ''}`);
      }
    }
    index = hunkEnd;
  }
  return output;
};

/**
 * A git-style rename patch between two file contents.
 *
 * @param {string} oldPath
 * @param {string} newPath
 * @param {string} oldContents
 * @param {string} newContents
 * @param {number} similarity 0..1
 */
const createRenamePatch = (oldPath, newPath, oldContents, newContents, similarity) => {
  const hunks = buildUnifiedHunks(splitLines(oldContents), splitLines(newContents));
  const header = [
    `diff --git a/${oldPath} b/${newPath}`,
    `similarity index ${Math.round(similarity * 100)}%`,
    `rename from ${oldPath}`,
    `rename to ${newPath}`,
  ];
  if (hunks.length === 0) {
    return `${header.join('\n')}\n`;
  }
  return `${[...header, `--- a/${oldPath}`, `+++ b/${newPath}`, ...hunks].join('\n')}\n`;
};

module.exports = { buildUnifiedHunks, createRenamePatch, diffLines, splitLines };
