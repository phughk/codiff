import { useMemo } from 'react';
import type { StagedReviewController } from '../../hooks/useAppStagedReview.ts';
import { Button } from '../Button.tsx';
import { stageKindLabels } from './StagedReviewView.tsx';

/** The ordered stage list that replaces the file tree in staged review. */
export function StagedReviewSidebar({ controller }: { controller: StagedReviewController }) {
  const { currentStageIndex, error, goToStage, loading, plan, regenerate } = controller;
  const counts = useMemo(() => {
    if (!plan) {
      return [];
    }
    const unitById = new Map(plan.units.map((unit) => [unit.id, unit]));
    return plan.stages.map((stage) =>
      stage.unitIds.reduce(
        (total, unitId) => {
          const unit = unitById.get(unitId);
          return unit
            ? { added: total.added + unit.added, deleted: total.deleted + unit.deleted }
            : total;
        },
        { added: 0, deleted: 0 },
      ),
    );
  }, [plan]);

  if (!plan) {
    return (
      <div className="sidebar-walkthrough-status">
        {loading ? (
          <strong>Preparing staged review…</strong>
        ) : error ? (
          <>
            <strong>Staged review unavailable</strong>
            <span>{error.reason}</span>
            <Button onClick={regenerate} size="sm" type="button">
              Try again
            </Button>
          </>
        ) : null}
      </div>
    );
  }

  const unassigned = plan.stages.find((stage) => stage.kind === 'unassigned');

  return (
    <div className="staged-sidebar">
      <div className="staged-sidebar-head">
        <strong className="staged-sidebar-title">{plan.title}</strong>
        {plan.focus ? <p className="staged-sidebar-focus">{plan.focus}</p> : null}
        <div className="staged-sidebar-meta">
          <span>
            {plan.diagnostics.unitCount} changes · {plan.stages.length} stages
            {plan.pairs.length > 0 ? ` · ${plan.pairs.length} paired renames` : ''}
          </span>
          <Button disabled={loading} onClick={regenerate} size="sm" type="button">
            {loading ? 'Regenerating…' : 'Regenerate'}
          </Button>
        </div>
        {unassigned ? (
          <p className="staged-sidebar-warning">
            {unassigned.unitIds.length} changes were left out by the agent and are listed in the
            Unassigned stage.
          </p>
        ) : null}
      </div>
      <ol className="staged-sidebar-stages">
        {plan.stages.map((stage, index) => {
          const count = counts[index];
          const state =
            index < currentStageIndex ? 'earlier' : index > currentStageIndex ? 'later' : 'current';
          return (
            <li key={stage.id}>
              <button
                aria-current={state === 'current' ? 'step' : undefined}
                className={`staged-sidebar-stage staged-sidebar-${state} staged-kind-${stage.kind}`}
                onClick={() => goToStage(index)}
                type="button"
              >
                <span className="staged-sidebar-number">{index + 1}</span>
                <span className="staged-sidebar-text">
                  <span className="staged-sidebar-stage-title">{stage.title}</span>
                  <span className="staged-sidebar-stage-meta">
                    {stageKindLabels[stage.kind]} · {stage.unitIds.length}{' '}
                    {stage.unitIds.length === 1 ? 'change' : 'changes'}
                    {count ? (
                      <>
                        {' '}
                        · <span className="staged-count-add">+{count.added}</span>{' '}
                        <span className="staged-count-del">−{count.deleted}</span>
                      </>
                    ) : null}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
