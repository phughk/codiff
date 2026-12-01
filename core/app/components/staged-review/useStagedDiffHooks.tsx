import { useMemo } from 'react';
import {
  buildLineMap,
  getStageState,
  getUnitAnchor,
  getUnitLineCountInPath,
} from '../../../lib/staged-review/line-map.ts';
import type {
  StagedReviewAnnotationMetadata,
  StagedReviewDiffHooks,
  StagedReviewPlan,
  StagedReviewUnit,
} from '../../../staged-review-types.ts';
import { decorateRenderedDiff, foldRunKey, stagedReviewDiffCSS } from './stage-decorations.ts';
import { StagedAnnotation, type StagedAnnotationDescriptor } from './StagedAnnotations.tsx';

type LineAnnotation = {
  lineNumber: number;
  metadata: StagedReviewAnnotationMetadata;
  side: 'additions' | 'deletions';
};

const FOLDABLE_KINDS = new Set<StagedReviewUnit['kind']>(['block', 'move']);

/**
 * Build the hooks `ReviewCodeView` needs to render one stage: fold summaries
 * and move notes as line annotations, row tagging after render, and styles.
 */
export function useStagedDiffHooks({
  currentIndex,
  expandedRuns,
  onToggleRun,
  plan,
}: {
  currentIndex: number;
  expandedRuns: ReadonlySet<string>;
  onToggleRun: (key: string) => void;
  plan: StagedReviewPlan;
}): StagedReviewDiffHooks {
  const lineMap = useMemo(() => buildLineMap(plan), [plan]);
  const { foldableUnitIds, stageIndexByUnitId, unitsByPath } = useMemo(() => {
    const stageIndex = new Map<string, number>();
    for (const [index, stage] of plan.stages.entries()) {
      for (const unitId of stage.unitIds) {
        stageIndex.set(unitId, index);
      }
    }
    const byPath = new Map<string, Array<StagedReviewUnit>>();
    const add = (path: string, unit: StagedReviewUnit) => {
      const list = byPath.get(path) ?? [];
      list.push(unit);
      byPath.set(path, list);
    };
    for (const unit of plan.units) {
      add(unit.path, unit);
      if (unit.moveFrom && unit.moveFrom.path !== unit.path) {
        add(unit.moveFrom.path, unit);
      }
    }
    return {
      foldableUnitIds: new Set(
        plan.units.filter((unit) => FOLDABLE_KINDS.has(unit.kind)).map((unit) => unit.id),
      ),
      stageIndexByUnitId: stageIndex,
      unitsByPath: byPath,
    };
  }, [plan]);

  const { annotationsByPath, descriptors } = useMemo(() => {
    const currentStage = plan.stages[currentIndex];
    const nextDescriptors = new Map<string, StagedAnnotationDescriptor>();
    const nextAnnotations = new Map<string, Array<LineAnnotation>>();
    const push = (
      path: string,
      annotation: LineAnnotation,
      descriptor: StagedAnnotationDescriptor,
    ) => {
      nextDescriptors.set(annotation.metadata.key, descriptor);
      const list = nextAnnotations.get(path) ?? [];
      list.push(annotation);
      nextAnnotations.set(path, list);
    };

    for (const [path, units] of unitsByPath) {
      for (const unit of units) {
        const stageIndex = stageIndexByUnitId.get(unit.id);
        const stage = stageIndex == null ? undefined : plan.stages[stageIndex];
        if (stageIndex == null || !stage) {
          continue;
        }
        const anchor = getUnitAnchor(unit, path);
        if (!anchor) {
          continue;
        }
        const state = getStageState(stageIndex, currentIndex);
        if (state !== 'current') {
          if (!FOLDABLE_KINDS.has(unit.kind)) {
            continue;
          }
          const runKey = foldRunKey(path, unit.id);
          const concerns = stage.sharedConcerns
            .filter(
              (concern) => concern.unitId === unit.id && concern.alsoStageId === currentStage?.id,
            )
            .map((concern) => concern.body);
          push(
            path,
            { ...anchor, metadata: { key: `fold:${runKey}`, type: 'staged-review' } },
            {
              concerns,
              expanded: expandedRuns.has(runKey),
              kind: 'fold',
              lineCount: getUnitLineCountInPath(unit, path),
              runKey,
              stage,
              stageIndex,
              state,
            },
          );
          continue;
        }
        if (unit.kind === 'move' && path === unit.path) {
          push(
            path,
            { ...anchor, metadata: { key: `move:${unit.id}`, type: 'staged-review' } },
            { kind: 'move', unit },
          );
        }
        for (const note of stage.notes.filter((entry) => entry.unitId === unit.id)) {
          push(
            path,
            { ...anchor, metadata: { key: `note:${unit.id}:${note.body}`, type: 'staged-review' } },
            { body: note.body, kind: 'note' },
          );
        }
      }
    }

    // Units from later stages that carry this stage's concern show it on
    // their fold row (see `concerns` above), so no separate note is added.

    return { annotationsByPath: nextAnnotations, descriptors: nextDescriptors };
  }, [currentIndex, expandedRuns, plan, stageIndexByUnitId, unitsByPath]);

  return useMemo(
    () => ({
      decorate: (node, file) =>
        decorateRenderedDiff({
          currentIndex,
          expandedRuns,
          foldableUnitIds,
          lineMap,
          node,
          path: file.path,
        }),
      getLineAnnotations: (file) => annotationsByPath.get(file.path) ?? [],
      renderAnnotation: (metadata) => {
        const descriptor = descriptors.get(metadata.key);
        return descriptor ? (
          <StagedAnnotation descriptor={descriptor} onToggleRun={onToggleRun} />
        ) : null;
      },
      unsafeCSS: stagedReviewDiffCSS,
      versionKey: `${plan.generatedAt}:${currentIndex}:${[...expandedRuns].sort().join(',')}`,
    }),
    [
      annotationsByPath,
      currentIndex,
      descriptors,
      expandedRuns,
      foldableUnitIds,
      lineMap,
      onToggleRun,
      plan.generatedAt,
    ],
  );
}
