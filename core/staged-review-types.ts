import type { ChangedFile, ReviewSource } from './types.ts';

/**
 * Staged review: a pull request split into ordered review stages. Every
 * changed block, detected move, and file operation belongs to exactly one
 * stage. Kept apart from `types.ts` so the walkthrough's types stay untouched.
 */

export type StagedReviewUnitKind =
  | 'block'
  | 'move'
  | 'rename'
  | 'file-op'
  | 'generated'
  | 'snapshot';

export type StagedLineRange = { end: number; start: number };

export type StagedReviewUnit = {
  added: number;
  deleted: number;
  id: string;
  /** Diff between the removed and added halves of a move. */
  innerPatch?: string;
  kind: StagedReviewUnitKind;
  /** For a move: where the removed half lives. `oldRange` refers to this path. */
  moveFrom?: { path: string; range: StagedLineRange; sectionId: string };
  /** Line range on the additions side of `path`. */
  newRange?: StagedLineRange;
  oldPath?: string;
  /** Line range on the deletions side (of `moveFrom.path` for a move). */
  oldRange?: StagedLineRange;
  path: string;
  sectionId: string;
  similarity?: number;
  summary?: string;
};

export type StagedReviewStageKind =
  | 'refactor'
  | 'core'
  | 'wiring'
  | 'tests'
  | 'other'
  | 'unassigned';

export type StagedReviewStage = {
  id: string;
  kind: StagedReviewStageKind;
  notes: ReadonlyArray<{ body: string; unitId: string }>;
  /** Units in this stage that also carry part of an earlier stage's concern. */
  sharedConcerns: ReadonlyArray<{ alsoStageId: string; body: string; unitId: string }>;
  summary: string;
  title: string;
  unitIds: ReadonlyArray<string>;
};

export type StagedReviewDiagnostics = {
  digestChars: number;
  duplicateIds: number;
  durationMs: number;
  pairingSkippedFiles: number;
  unassignedIds: number;
  unitCount: number;
  unknownIds: number;
};

export type StagedReviewPlan = {
  agent: 'codex' | 'claude' | 'opencode' | 'pi';
  diagnostics: StagedReviewDiagnostics;
  /** 1–2 sentence summary of the change. */
  focus: string;
  generatedAt: string;
  kind: 'staged-review';
  /** Synthetic renames Codiff paired from a delete plus an add; replace those files when rendering. */
  pairedFiles: ReadonlyArray<ChangedFile>;
  pairs: ReadonlyArray<{ oldPath: string; path: string; similarity: number }>;
  repo: { branch: string | null; root: string };
  source: ReviewSource;
  stages: ReadonlyArray<StagedReviewStage>;
  title: string;
  units: ReadonlyArray<StagedReviewUnit>;
  version: 1;
};

export type StagedReviewProgressPhase = 'preparing' | 'agent-generation' | 'response-received';

export type StagedReviewResult =
  | { plan: StagedReviewPlan; status: 'ready' }
  | {
      code?: 'CODEX_NOT_FOUND' | 'CLAUDE_NOT_FOUND' | 'OPENCODE_NOT_FOUND' | 'PI_NOT_FOUND';
      reason: string;
      status: 'unavailable';
    };

export type StagedReviewRequestOptions = {
  /** Ignore a cached plan and generate a new one. */
  force?: boolean;
};

/** Line annotation metadata for staged review rows rendered inside the diff. */
export type StagedReviewAnnotationMetadata = {
  /** Stable key for the annotation, e.g. `fold:<unitId>` or `move:<unitId>`. */
  key: string;
  type: 'staged-review';
};

/**
 * Hooks the staged review view hands to `ReviewCodeView`. The diff view stays
 * unaware of stages; it only merges these annotations, calls `decorate` after
 * each render, and appends `unsafeCSS`.
 */
export type StagedReviewDiffHooks = {
  decorate: (node: HTMLElement, file: ChangedFile) => void;
  getLineAnnotations: (file: ChangedFile) => ReadonlyArray<{
    lineNumber: number;
    metadata: StagedReviewAnnotationMetadata;
    side: 'additions' | 'deletions';
  }>;
  renderAnnotation: (metadata: StagedReviewAnnotationMetadata) => import('react').ReactNode;
  unsafeCSS: string;
  /** Changes whenever annotations or decorations change, so items re-render. */
  versionKey: string;
};
