import { useMemo, type ComponentProps } from 'react';
import { getStagePaths, getStagedReviewFiles } from '../../../lib/staged-review/line-map.ts';
import type { ChangedFile } from '../../../types.ts';
import type { StagedReviewController } from '../../hooks/useAppStagedReview.ts';
import { Button } from '../Button.tsx';
import { ReviewCodeView } from '../ReviewCodeView.tsx';
import { useStagedDiffHooks } from './useStagedDiffHooks.tsx';

type ReviewCodeViewProps = ComponentProps<typeof ReviewCodeView>;

export type StagedReviewDiffProps = Omit<
  ReviewCodeViewProps,
  | 'diffStyle'
  | 'files'
  | 'forceExpandedPaths'
  | 'scrollTarget'
  | 'selectedPath'
  | 'stagedReview'
  | 'walkthroughNotes'
> & { diffStyle?: ReviewCodeViewProps['diffStyle'] };

const emptyPaths = new Set<string>();
const emptyNotes = new Map();
const ignorePathScroll = () => {};

export const stageKindLabels = {
  core: 'Core change',
  other: 'Other',
  refactor: 'Refactor',
  tests: 'Tests',
  unassigned: 'Unassigned',
  wiring: 'Wiring',
} as const;

function StageLegend() {
  return (
    <div aria-label="Stage colors" className="staged-review-legend">
      <span className="staged-legend-item staged-legend-earlier">Earlier stage</span>
      <span className="staged-legend-item staged-legend-current">This stage</span>
      <span className="staged-legend-item staged-legend-later">Later stage</span>
    </div>
  );
}

function StagedReviewDiff({
  controller,
  files,
  reviewProps,
}: {
  controller: StagedReviewController & { plan: NonNullable<StagedReviewController['plan']> };
  files: ReadonlyArray<ChangedFile>;
  reviewProps: StagedReviewDiffProps;
}) {
  const { currentStageIndex, expandedRuns, goToStage, plan, toggleRun } = controller;
  const stage = plan.stages[currentStageIndex];
  const hooks = useStagedDiffHooks({
    currentIndex: currentStageIndex,
    expandedRuns,
    onToggleRun: toggleRun,
    plan,
  });
  const stageFiles = useMemo(() => {
    if (!stage) {
      return [];
    }
    const unitById = new Map(plan.units.map((unit) => [unit.id, unit]));
    const paths = getStagePaths(stage, unitById);
    return getStagedReviewFiles(files, plan).filter((file) => paths.has(file.path));
  }, [files, plan, stage]);

  if (!stage) {
    return null;
  }

  const isFirst = currentStageIndex === 0;
  const isLast = currentStageIndex === plan.stages.length - 1;

  return (
    <div className="staged-review">
      <header className={`staged-review-header staged-kind-${stage.kind}`}>
        <div className="staged-review-header-top">
          <span className="staged-review-position">
            Stage {currentStageIndex + 1} of {plan.stages.length}
          </span>
          <span className="staged-review-kind">{stageKindLabels[stage.kind]}</span>
          <div className="staged-review-nav">
            <Button
              disabled={isFirst}
              onClick={() => goToStage(currentStageIndex - 1)}
              size="sm"
              type="button"
            >
              Previous
            </Button>
            <Button
              disabled={isLast}
              onClick={() => goToStage(currentStageIndex + 1)}
              size="sm"
              type="button"
            >
              Next stage
            </Button>
          </div>
        </div>
        <h2 className="staged-review-title">{stage.title}</h2>
        {stage.summary ? <p className="staged-review-summary">{stage.summary}</p> : null}
        <StageLegend />
      </header>
      <div className="staged-review-diff">
        <ReviewCodeView
          {...reviewProps}
          diffStyle="unified"
          files={stageFiles}
          forceExpandedPaths={emptyPaths}
          onSelectPathFromScroll={ignorePathScroll}
          scrollTarget={null}
          selectedPath={null}
          showScrollProgress
          stagedReview={hooks}
          walkthroughNotes={emptyNotes}
        />
      </div>
    </div>
  );
}

/**
 * The main area in staged review: generation progress, an error with retry,
 * or the current stage's diff.
 */
export function StagedReviewView({
  controller,
  files,
  reviewProps,
}: {
  controller: StagedReviewController;
  files: ReadonlyArray<ChangedFile>;
  reviewProps: StagedReviewDiffProps;
}) {
  const { error, loading, plan, regenerate } = controller;
  if (plan) {
    return (
      <StagedReviewDiff
        controller={{ ...controller, plan }}
        files={files}
        reviewProps={reviewProps}
      />
    );
  }
  return (
    <div className="empty-state">
      <div className="empty-panel squircle">
        {loading ? (
          <>
            <strong>Preparing staged review…</strong>
            <span>
              {controller.progress.phase === 'agent-generation'
                ? 'The agent is reading the diff and ordering the stages.'
                : controller.progress.phase === 'response-received'
                  ? 'Checking that every change is assigned…'
                  : 'Pairing renames, splitting change blocks, and finding moved code…'}
            </span>
          </>
        ) : error ? (
          <>
            <strong>Staged review unavailable</strong>
            <span>{error.reason}</span>
            <Button onClick={regenerate} size="sm" type="button">
              Try again
            </Button>
          </>
        ) : (
          <strong>No changes to stage</strong>
        )}
      </div>
    </div>
  );
}
