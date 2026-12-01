import { useMemo } from 'react';
import type { SidebarMode } from '../../lib/app-types.ts';
import type { Command } from '../../lib/command-registry.ts';
import type { StagedReviewController } from './useAppStagedReview.ts';

/**
 * Command bar entries for staged review. Kept out of `useAppCommands` so the
 * shared command hook stays unchanged; App appends these to its list.
 */
export function useStagedReviewCommands({
  changeSidebarMode,
  controller,
  sidebarMode,
}: {
  changeSidebarMode: (mode: SidebarMode) => void;
  controller: StagedReviewController;
  sidebarMode: SidebarMode;
}): ReadonlyArray<Command> {
  const { nextStage, plan, previousStage, regenerate } = controller;
  const inStagedReview = sidebarMode === 'staged-review' && plan != null;
  return useMemo(
    () => [
      {
        execute: () => changeSidebarMode('staged-review'),
        id: 'sidebar-staged-review',
        title: 'Show Staged Review',
      },
      {
        description: () => 'Ask the agent to split the change into stages again',
        execute: () => {
          changeSidebarMode('staged-review');
          regenerate();
        },
        id: 'regenerate-staged-review',
        title: 'Regenerate Staged Review',
      },
      ...(inStagedReview
        ? [
            { execute: nextStage, id: 'next-stage', title: 'Next Stage' },
            { execute: previousStage, id: 'previous-stage', title: 'Previous Stage' },
          ]
        : []),
    ],
    [changeSidebarMode, inStagedReview, nextStage, previousStage, regenerate],
  );
}
