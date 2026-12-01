import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { SidebarMode } from '../../lib/app-types.ts';
import { getSourceKey } from '../../lib/source.ts';
import type {
  StagedReviewPlan,
  StagedReviewProgressPhase,
  StagedReviewResult,
} from '../../staged-review-types.ts';
import type { RepositoryState } from '../../types.ts';

export type StagedReviewError = Extract<StagedReviewResult, { status: 'unavailable' }>;

/** Everything staged review knows about one review source. */
type Entry = {
  currentStageIndex: number;
  error: StagedReviewError | null;
  expandedRuns: ReadonlySet<string>;
  loading: boolean;
  plan: StagedReviewPlan | null;
  sourceKey: string;
};

const emptyRuns: ReadonlySet<string> = new Set();

const createEntry = (sourceKey: string): Entry => ({
  currentStageIndex: 0,
  error: null,
  expandedRuns: emptyRuns,
  loading: false,
  plan: null,
  sourceKey,
});

const stageStorageKey = (plan: StagedReviewPlan, sourceKey: string) =>
  `codiff.stagedReview.stage:${sourceKey}:${plan.generatedAt}`;

const readStoredStage = (key: string) => {
  try {
    const value = Number(window.localStorage.getItem(key));
    return Number.isInteger(value) && value >= 0 ? value : 0;
  } catch {
    return 0;
  }
};

const writeStoredStage = (key: string, index: number) => {
  try {
    window.localStorage.setItem(key, String(index));
  } catch {
    // Remembering the stage is a convenience only.
  }
};

const getStateSourceKey = (state: RepositoryState | null) =>
  state ? `${state.root}:${getSourceKey(state.source)}` : '';

/**
 * State for staged review: the generated plan, its loading and error state,
 * which stage is open, and which folded runs the reviewer expanded. State is
 * keyed by review source, so switching sources starts over without an effect.
 */
export function useAppStagedReview({
  sidebarMode,
  state,
  stateRef,
}: {
  sidebarMode: SidebarMode;
  state: RepositoryState | null;
  stateRef: RefObject<RepositoryState | null>;
}) {
  const sourceKey = getStateSourceKey(state);
  const [storedEntry, setEntry] = useState<Entry>(() => createEntry(sourceKey));
  const entry = storedEntry.sourceKey === sourceKey ? storedEntry : createEntry(sourceKey);
  const [progress, setProgress] = useState<{
    phase: StagedReviewProgressPhase | null;
    revision: number;
  }>({ phase: null, revision: 0 });
  const requestRef = useRef(0);

  useEffect(
    () =>
      window.codiff.onStagedReviewProgress?.(({ phase }) => {
        setProgress((current) =>
          current.phase === phase ? current : { phase, revision: current.revision + 1 },
        );
      }),
    [],
  );

  /** Update the entry for `key`, starting a fresh one if the source changed. */
  const updateEntry = useCallback((key: string, update: (current: Entry) => Entry) => {
    setEntry((current) => update(current.sourceKey === key ? current : createEntry(key)));
  }, []);

  const request = useCallback(
    (options?: { force?: boolean }) => {
      const currentState = stateRef.current;
      const getStagedReview = window.codiff.getStagedReview;
      if (!currentState || currentState.files.length === 0 || !getStagedReview) {
        return;
      }
      const key = getStateSourceKey(currentState);
      const requestId = requestRef.current + 1;
      requestRef.current = requestId;
      updateEntry(key, (current) => ({
        ...current,
        error: null,
        loading: true,
        plan: options?.force ? null : current.plan,
      }));
      setProgress((current) => ({ phase: null, revision: current.revision + 1 }));
      getStagedReview(currentState.source, options)
        .then((result) => {
          if (requestRef.current !== requestId) {
            return;
          }
          updateEntry(key, (current) =>
            result.status === 'ready'
              ? {
                  ...current,
                  currentStageIndex: Math.min(
                    readStoredStage(stageStorageKey(result.plan, key)),
                    Math.max(0, result.plan.stages.length - 1),
                  ),
                  error: null,
                  expandedRuns: emptyRuns,
                  loading: false,
                  plan: result.plan,
                }
              : { ...current, error: result, loading: false },
          );
        })
        .catch((error_: unknown) => {
          if (requestRef.current !== requestId) {
            return;
          }
          updateEntry(key, (current) => ({
            ...current,
            error: {
              reason: error_ instanceof Error ? error_.message : String(error_),
              status: 'unavailable',
            },
            loading: false,
          }));
        });
    },
    [stateRef, updateEntry],
  );

  // Opening staged review generates (or loads the cached) plan once per
  // source. The request starts after the render that opened the mode.
  const shouldRequest =
    sidebarMode === 'staged-review' &&
    state != null &&
    state.files.length > 0 &&
    !entry.plan &&
    !entry.loading &&
    !entry.error;
  useEffect(() => {
    if (!shouldRequest) {
      return;
    }
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) {
        request();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [request, shouldRequest, sourceKey]);

  const { plan } = entry;
  const goToStage = useCallback(
    (index: number) => {
      if (!plan) {
        return;
      }
      const next = Math.max(0, Math.min(plan.stages.length - 1, index));
      updateEntry(sourceKey, (current) => ({
        ...current,
        currentStageIndex: next,
        expandedRuns: emptyRuns,
      }));
      writeStoredStage(stageStorageKey(plan, sourceKey), next);
    },
    [plan, sourceKey, updateEntry],
  );

  const toggleRun = useCallback(
    (key: string) => {
      updateEntry(sourceKey, (current) => {
        const next = new Set(current.expandedRuns);
        if (next.has(key)) {
          next.delete(key);
        } else {
          next.add(key);
        }
        return { ...current, expandedRuns: next };
      });
    },
    [sourceKey, updateEntry],
  );

  const regenerate = useCallback(() => request({ force: true }), [request]);
  const { currentStageIndex, error, expandedRuns, loading } = entry;

  return useMemo(
    () => ({
      currentStageIndex,
      error,
      expandedRuns,
      goToStage,
      loading,
      nextStage: () => goToStage(currentStageIndex + 1),
      plan,
      previousStage: () => goToStage(currentStageIndex - 1),
      progress,
      regenerate,
      toggleRun,
    }),
    [
      currentStageIndex,
      error,
      expandedRuns,
      goToStage,
      loading,
      plan,
      progress,
      regenerate,
      toggleRun,
    ],
  );
}

export type StagedReviewController = ReturnType<typeof useAppStagedReview>;
