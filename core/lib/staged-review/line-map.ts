import type {
  StagedReviewPlan,
  StagedReviewStage,
  StagedReviewUnit,
} from '../../staged-review-types.ts';
import type { ChangedFile } from '../../types.ts';

export type StageState = 'earlier' | 'current' | 'later';
export type DiffSide = 'additions' | 'deletions';

/** Where one changed line belongs: its unit and that unit's stage index. */
export type LineOwner = { stageIndex: number; unitId: string };

/**
 * For each file path, which unit (and stage) owns each changed line on each
 * side. Whole-file units (generated, snapshot, file-op) own every changed line
 * of their file that no block claims.
 */
export type StagedLineMap = {
  fileOwners: ReadonlyMap<string, LineOwner>;
  lines: ReadonlyMap<
    string,
    { additions: Map<number, LineOwner>; deletions: Map<number, LineOwner> }
  >;
};

const setRange = (
  target: Map<number, LineOwner>,
  range: { end: number; start: number } | undefined,
  owner: LineOwner,
) => {
  if (!range) {
    return;
  }
  for (let line = range.start; line <= range.end; line += 1) {
    target.set(line, owner);
  }
};

export const buildLineMap = (plan: Pick<StagedReviewPlan, 'stages' | 'units'>): StagedLineMap => {
  const unitById = new Map(plan.units.map((unit) => [unit.id, unit]));
  const lines = new Map<
    string,
    { additions: Map<number, LineOwner>; deletions: Map<number, LineOwner> }
  >();
  const fileOwners = new Map<string, LineOwner>();
  const forPath = (path: string) => {
    let entry = lines.get(path);
    if (!entry) {
      entry = { additions: new Map(), deletions: new Map() };
      lines.set(path, entry);
    }
    return entry;
  };

  for (const [stageIndex, stage] of plan.stages.entries()) {
    for (const unitId of stage.unitIds) {
      const unit = unitById.get(unitId);
      if (!unit) {
        continue;
      }
      const owner = { stageIndex, unitId };
      if (unit.kind === 'block') {
        setRange(forPath(unit.path).additions, unit.newRange, owner);
        setRange(forPath(unit.path).deletions, unit.oldRange, owner);
      } else if (unit.kind === 'move') {
        setRange(forPath(unit.path).additions, unit.newRange, owner);
        setRange(forPath(unit.moveFrom?.path ?? unit.path).deletions, unit.oldRange, owner);
      } else if (unit.kind === 'generated' || unit.kind === 'snapshot' || unit.kind === 'file-op') {
        fileOwners.set(unit.path, owner);
      }
    }
  }

  return { fileOwners, lines };
};

/**
 * How far to look for a neighbouring owned line. The rendered diff can be
 * computed from full file contents and disagree with the patch at block
 * edges (a closing bracket or a near-identical line), so a changed row next to
 * a block belongs to that block.
 */
const NEIGHBOUR_DISTANCE = 3;

export const getLineOwner = (
  map: StagedLineMap,
  path: string,
  side: DiffSide,
  line: number,
): LineOwner | null => {
  const lines = map.lines.get(path)?.[side];
  const exact = lines?.get(line);
  if (exact) {
    return exact;
  }
  const fileOwner = map.fileOwners.get(path);
  if (fileOwner) {
    return fileOwner;
  }
  if (lines) {
    for (let distance = 1; distance <= NEIGHBOUR_DISTANCE; distance += 1) {
      const owner = lines.get(line - distance) ?? lines.get(line + distance);
      if (owner) {
        return owner;
      }
    }
  }
  return null;
};

export const getStageState = (stageIndex: number, currentIndex: number): StageState =>
  stageIndex < currentIndex ? 'earlier' : stageIndex > currentIndex ? 'later' : 'current';

/** Every path a stage touches, including the source file of a move. */
export const getStagePaths = (
  stage: StagedReviewStage,
  unitById: ReadonlyMap<string, StagedReviewUnit>,
): Set<string> => {
  const paths = new Set<string>();
  for (const unitId of stage.unitIds) {
    const unit = unitById.get(unitId);
    if (!unit) {
      continue;
    }
    paths.add(unit.path);
    if (unit.moveFrom) {
      paths.add(unit.moveFrom.path);
    }
  }
  return paths;
};

/**
 * The files staged review renders: the loaded files, with each paired delete
 * plus add replaced by Codiff's synthetic rename.
 */
export const getStagedReviewFiles = (
  files: ReadonlyArray<ChangedFile>,
  plan: Pick<StagedReviewPlan, 'pairedFiles' | 'pairs'>,
): ReadonlyArray<ChangedFile> => {
  if (plan.pairs.length === 0) {
    return files;
  }
  const pairedByPath = new Map(plan.pairedFiles.map((file) => [file.path, file]));
  const removedOldPaths = new Set(plan.pairs.map((pair) => pair.oldPath));
  const result: Array<ChangedFile> = [];
  for (const file of files) {
    if (file.status === 'deleted' && removedOldPaths.has(file.path)) {
      continue;
    }
    result.push(pairedByPath.get(file.path) ?? file);
  }
  return result;
};

/** The line a unit's summary annotation anchors to: its last changed line. */
export const getUnitAnchor = (
  unit: StagedReviewUnit,
  path: string,
): { lineNumber: number; side: DiffSide } | null => {
  if (unit.kind === 'move' && unit.moveFrom?.path === path && unit.path !== path) {
    return unit.oldRange ? { lineNumber: unit.oldRange.end, side: 'deletions' } : null;
  }
  if (unit.newRange) {
    return { lineNumber: unit.newRange.end, side: 'additions' };
  }
  if (unit.oldRange) {
    return { lineNumber: unit.oldRange.end, side: 'deletions' };
  }
  return null;
};

/** Number of lines a unit has in `path`, for fold summaries. */
export const getUnitLineCountInPath = (unit: StagedReviewUnit, path: string) => {
  if (unit.kind === 'move' && unit.path !== (unit.moveFrom?.path ?? unit.path)) {
    return path === unit.path ? unit.added : unit.deleted;
  }
  return unit.added + unit.deleted;
};
