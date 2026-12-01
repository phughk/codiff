/**
 * @vitest-environment jsdom
 */

import { expect, test } from 'vite-plus/test';
import {
  decorateRenderedDiff,
  foldRunKey,
} from '../app/components/staged-review/stage-decorations.ts';
import {
  buildLineMap,
  getLineOwner,
  getStagedReviewFiles,
  getStageState,
  getUnitAnchor,
} from '../lib/staged-review/line-map.ts';
import type { StagedReviewPlan, StagedReviewUnit } from '../staged-review-types.ts';
import type { ChangedFile } from '../types.ts';

const unit = (overrides: Partial<StagedReviewUnit> & { id: string }): StagedReviewUnit => ({
  added: 0,
  deleted: 0,
  kind: 'block',
  path: 'src/a.ts',
  sectionId: 'src/a.ts:commit',
  ...overrides,
});

const stage = (id: string, unitIds: Array<string>) => ({
  id,
  kind: 'core' as const,
  notes: [],
  sharedConcerns: [],
  summary: '',
  title: id,
  unitIds,
});

const plan: Pick<StagedReviewPlan, 'stages' | 'units'> = {
  stages: [stage('st1', ['b1', 'move']), stage('st2', ['b2', 'gen'])],
  units: [
    unit({
      added: 1,
      deleted: 1,
      id: 'b1',
      newRange: { end: 2, start: 2 },
      oldRange: { end: 2, start: 2 },
    }),
    unit({ added: 2, id: 'b2', newRange: { end: 11, start: 10 } }),
    unit({
      added: 3,
      deleted: 3,
      id: 'move',
      kind: 'move',
      moveFrom: { path: 'src/old.ts', range: { end: 7, start: 5 }, sectionId: 'old' },
      newRange: { end: 22, start: 20 },
      oldRange: { end: 7, start: 5 },
      path: 'src/a.ts',
    }),
    unit({ id: 'gen', kind: 'generated', path: 'pnpm-lock.yaml' }),
  ],
};

test('buildLineMap assigns each changed line to its unit and stage', () => {
  const map = buildLineMap(plan);
  expect(getLineOwner(map, 'src/a.ts', 'additions', 2)).toEqual({ stageIndex: 0, unitId: 'b1' });
  expect(getLineOwner(map, 'src/a.ts', 'deletions', 2)).toEqual({ stageIndex: 0, unitId: 'b1' });
  expect(getLineOwner(map, 'src/a.ts', 'additions', 11)).toEqual({ stageIndex: 1, unitId: 'b2' });
  // Both halves of a move belong to the move's stage.
  expect(getLineOwner(map, 'src/a.ts', 'additions', 21)).toEqual({ stageIndex: 0, unitId: 'move' });
  expect(getLineOwner(map, 'src/old.ts', 'deletions', 6)).toEqual({
    stageIndex: 0,
    unitId: 'move',
  });
  // Whole-file units own every line of their file.
  expect(getLineOwner(map, 'pnpm-lock.yaml', 'additions', 400)).toEqual({
    stageIndex: 1,
    unitId: 'gen',
  });
  // A changed row next to a block (the rendered diff can disagree at edges)
  // belongs to that block; rows further away belong to nothing.
  expect(getLineOwner(map, 'src/a.ts', 'additions', 3)).toEqual({ stageIndex: 0, unitId: 'b1' });
  expect(getLineOwner(map, 'src/a.ts', 'additions', 6)).toBeNull();
});

test('getStageState compares against the open stage', () => {
  expect(getStageState(0, 1)).toBe('earlier');
  expect(getStageState(1, 1)).toBe('current');
  expect(getStageState(2, 1)).toBe('later');
});

test('getUnitAnchor anchors to the last line on the side shown in that file', () => {
  const move = plan.units[2]!;
  expect(getUnitAnchor(move, 'src/a.ts')).toEqual({ lineNumber: 22, side: 'additions' });
  expect(getUnitAnchor(move, 'src/old.ts')).toEqual({ lineNumber: 7, side: 'deletions' });
});

const file = (path: string, status: ChangedFile['status']): ChangedFile => ({
  fingerprint: path,
  path,
  sections: [],
  status,
});

test('getStagedReviewFiles replaces a paired delete and add with the synthetic rename', () => {
  const paired = { ...file('new/x.ts', 'renamed'), oldPath: 'old/x.ts' };
  expect(
    getStagedReviewFiles(
      [file('old/x.ts', 'deleted'), file('new/x.ts', 'added'), file('y.ts', 'modified')],
      {
        pairedFiles: [paired],
        pairs: [{ oldPath: 'old/x.ts', path: 'new/x.ts', similarity: 0.9 }],
      },
    ),
  ).toEqual([paired, file('y.ts', 'modified')]);
});

const renderRows = () => {
  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <div data-gutter>
      <div data-column-number="2" data-line-type="change-deletion" data-line-index="0,0"></div>
      <div data-column-number="2" data-line-type="change-addition" data-line-index="1,1"></div>
      <div data-column-number="10" data-line-type="change-addition" data-line-index="2,2"></div>
      <div data-column-number="12" data-line-type="context" data-line-index="3,3"></div>
    </div>
    <div data-content>
      <div data-line="2" data-line-type="change-deletion" data-line-index="0,0"></div>
      <div data-line="2" data-line-type="change-addition" data-line-index="1,1"></div>
      <div data-line="10" data-line-type="change-addition" data-line-index="2,2"></div>
      <div data-line="12" data-line-type="context" data-line-index="3,3"></div>
    </div>`;
  return { host, root };
};

test('decorateRenderedDiff tags rows by stage and folds other stages', () => {
  const lineMap = buildLineMap(plan);
  const { host, root } = renderRows();
  const decorate = (expandedRuns: ReadonlySet<string>) =>
    decorateRenderedDiff({
      currentIndex: 1,
      expandedRuns,
      foldableUnitIds: new Set(['b1', 'b2', 'move']),
      lineMap,
      node: host,
      path: 'src/a.ts',
    });
  decorate(new Set());
  const rows = [...root.querySelectorAll<HTMLElement>('[data-line]')];
  expect(rows.map((row) => row.dataset.stageState ?? null)).toEqual([
    'earlier',
    'earlier',
    'current',
    null,
  ]);
  expect(rows.map((row) => 'stageFolded' in row.dataset)).toEqual([true, true, false, false]);
  const gutters = [...root.querySelectorAll<HTMLElement>('[data-column-number]')];
  expect(gutters.map((cell) => 'stageFolded' in cell.dataset)).toEqual([true, true, false, false]);

  // Expanding the run shows its rows; running again on the same node is safe.
  decorate(new Set([foldRunKey('src/a.ts', 'b1')]));
  expect(rows.map((row) => 'stageFolded' in row.dataset)).toEqual([false, false, false, false]);
  expect(rows[0]!.dataset.stageState).toBe('earlier');
});
