/**
 * @vitest-environment jsdom
 */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import { StagedReviewSidebar } from '../app/components/staged-review/StagedReviewSidebar.tsx';
import type { StagedReviewController } from '../app/hooks/useAppStagedReview.ts';
import type { StagedReviewPlan } from '../staged-review-types.ts';

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

const plan: StagedReviewPlan = {
  agent: 'claude',
  diagnostics: {
    digestChars: 10,
    duplicateIds: 0,
    durationMs: 1,
    pairingSkippedFiles: 0,
    unassignedIds: 1,
    unitCount: 3,
    unknownIds: 0,
  },
  focus: 'Adds per-collection tools.',
  generatedAt: '2026-12-01T00:00:00.000Z',
  kind: 'staged-review',
  pairedFiles: [],
  pairs: [],
  repo: { branch: 'main', root: '/repo' },
  source: { type: 'working-tree' },
  stages: [
    {
      id: 'st1',
      kind: 'refactor',
      notes: [],
      sharedConcerns: [],
      summary: '',
      title: 'Structured errors',
      unitIds: ['a'],
    },
    {
      id: 'st2',
      kind: 'core',
      notes: [],
      sharedConcerns: [],
      summary: '',
      title: 'Collection tools',
      unitIds: ['b'],
    },
    {
      id: 'st3',
      kind: 'unassigned',
      notes: [],
      sharedConcerns: [],
      summary: '',
      title: 'Unassigned',
      unitIds: ['c'],
    },
  ],
  title: 'Per-collection MCP tools',
  units: [
    { added: 2, deleted: 1, id: 'a', kind: 'block', path: 'a.rs', sectionId: 'a' },
    { added: 5, deleted: 0, id: 'b', kind: 'block', path: 'b.rs', sectionId: 'b' },
    { added: 1, deleted: 1, id: 'c', kind: 'block', path: 'c.rs', sectionId: 'c' },
  ],
  version: 1,
};

const controller = (overrides: Partial<StagedReviewController> = {}): StagedReviewController => ({
  currentStageIndex: 1,
  error: null,
  expandedRuns: new Set(),
  goToStage: vi.fn(),
  loading: false,
  nextStage: vi.fn(),
  plan,
  previousStage: vi.fn(),
  progress: { phase: null, revision: 0 },
  regenerate: vi.fn(),
  toggleRun: vi.fn(),
  ...overrides,
});

const render = (value: StagedReviewController) => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root?.render(<StagedReviewSidebar controller={value} />));
  return container;
};

test('lists stages in order with their state, counts, and the unassigned warning', () => {
  const value = controller();
  const element = render(value);
  const stages = [...element.querySelectorAll<HTMLButtonElement>('.staged-sidebar-stage')];
  expect(
    stages.map((stage) => stage.querySelector('.staged-sidebar-stage-title')?.textContent),
  ).toEqual(['Structured errors', 'Collection tools', 'Unassigned']);
  expect(
    stages.map((stage) => stage.className.match(/staged-sidebar-(earlier|current|later)/)?.[1]),
  ).toEqual(['earlier', 'current', 'later']);
  expect(stages[1]?.getAttribute('aria-current')).toBe('step');
  expect(stages[0]?.textContent).toContain('+2');
  expect(element.querySelector('.staged-sidebar-warning')?.textContent).toContain(
    '1 changes were left out',
  );

  act(() => stages[2]?.click());
  expect(value.goToStage).toHaveBeenCalledWith(2);
});

test('shows the error and a retry button when generation failed', () => {
  const value = controller({
    error: { reason: 'Claude Code timed out.', status: 'unavailable' },
    plan: null,
  });
  const element = render(value);
  expect(element.textContent).toContain('Claude Code timed out.');
  act(() => element.querySelector('button')?.click());
  expect(value.regenerate).toHaveBeenCalled();
});
