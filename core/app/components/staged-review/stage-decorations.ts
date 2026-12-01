import {
  getLineOwner,
  getStageState,
  type DiffSide,
  type StagedLineMap,
} from '../../../lib/staged-review/line-map.ts';

export const foldRunKey = (path: string, unitId: string) => `${path}|${unitId}`;

const clear = (element: HTMLElement) => {
  delete element.dataset.stageState;
  delete element.dataset.stageIndex;
  delete element.dataset.stageFolded;
};

/**
 * Tag every rendered changed row with its stage state (earlier / current /
 * later) and hide rows of folded runs. Gutter cells share the row's
 * `data-line-index`, so they get the same tags. Safe to run repeatedly on the
 * same node: every changed row is re-tagged or cleared on each call.
 */
export const decorateRenderedDiff = ({
  currentIndex,
  expandedRuns,
  foldableUnitIds,
  lineMap,
  node,
  path,
}: {
  currentIndex: number;
  expandedRuns: ReadonlySet<string>;
  /** Units whose rows may fold; whole-file units only tint. */
  foldableUnitIds: ReadonlySet<string>;
  lineMap: StagedLineMap;
  node: HTMLElement;
  path: string;
}) => {
  const root: ParentNode = node.shadowRoot ?? node;
  const tags = new Map<string, { folded: boolean; index: number; state: string }>();

  for (const row of root.querySelectorAll<HTMLElement>('[data-line][data-line-type]')) {
    const type = row.dataset.lineType;
    if (type !== 'change-addition' && type !== 'change-deletion') {
      clear(row);
      continue;
    }
    const side: DiffSide = type === 'change-addition' ? 'additions' : 'deletions';
    const line = Number(row.dataset.line);
    const owner = Number.isFinite(line) ? getLineOwner(lineMap, path, side, line) : null;
    if (!owner) {
      clear(row);
      continue;
    }
    const state = getStageState(owner.stageIndex, currentIndex);
    const folded =
      state !== 'current' &&
      foldableUnitIds.has(owner.unitId) &&
      !expandedRuns.has(foldRunKey(path, owner.unitId));
    row.dataset.stageState = state;
    row.dataset.stageIndex = String(owner.stageIndex + 1);
    if (folded) {
      row.dataset.stageFolded = '';
    } else {
      delete row.dataset.stageFolded;
    }
    if (row.dataset.lineIndex) {
      tags.set(`${type}|${row.dataset.lineIndex}`, { folded, index: owner.stageIndex, state });
    }
  }

  for (const cell of root.querySelectorAll<HTMLElement>('[data-column-number][data-line-type]')) {
    const tag = tags.get(`${cell.dataset.lineType}|${cell.dataset.lineIndex ?? ''}`);
    if (!tag) {
      clear(cell);
      continue;
    }
    cell.dataset.stageState = tag.state;
    cell.dataset.stageIndex = String(tag.index + 1);
    if (tag.folded) {
      cell.dataset.stageFolded = '';
    } else {
      delete cell.dataset.stageFolded;
    }
  }
};

/**
 * Styles injected into each diff's shadow root. Current-stage rows keep the
 * normal red/green; earlier rows are dark, desaturated magenta/cyan; later
 * rows bright, desaturated magenta/cyan. Folded rows collapse.
 */
export const stagedReviewDiffCSS = `
  :host {
    --codiff-stage-earlier-add: light-dark(#3d6b70, #2f5458);
    --codiff-stage-earlier-del: light-dark(#764a72, #5c3a59);
    --codiff-stage-later-add: light-dark(#93cfd4, #8fc3c8);
    --codiff-stage-later-del: light-dark(#d9a9d4, #c99bc4);
  }

  [data-stage-state="earlier"][data-line-type="change-addition"] {
    --diffs-addition-base: var(--codiff-stage-earlier-add) !important;
    --diffs-bg-addition-override: var(--codiff-stage-earlier-add) !important;
    --diffs-fg-number-addition-override: var(--codiff-stage-earlier-add) !important;
  }

  [data-stage-state="earlier"][data-line-type="change-deletion"] {
    --diffs-deletion-base: var(--codiff-stage-earlier-del) !important;
    --diffs-bg-deletion-override: var(--codiff-stage-earlier-del) !important;
    --diffs-fg-number-deletion-override: var(--codiff-stage-earlier-del) !important;
  }

  [data-stage-state="later"][data-line-type="change-addition"] {
    --diffs-addition-base: var(--codiff-stage-later-add) !important;
    --diffs-bg-addition-override: var(--codiff-stage-later-add) !important;
    --diffs-fg-number-addition-override: var(--codiff-stage-later-add) !important;
  }

  [data-stage-state="later"][data-line-type="change-deletion"] {
    --diffs-deletion-base: var(--codiff-stage-later-del) !important;
    --diffs-bg-deletion-override: var(--codiff-stage-later-del) !important;
    --diffs-fg-number-deletion-override: var(--codiff-stage-later-del) !important;
  }

  /* Pierre blends its line color into the background faintly; set the
     stage tint directly so earlier and later rows read as distinct. */
  [data-stage-state="earlier"][data-line-type="change-addition"]:is([data-line], [data-column-number]) {
    background-color: color-mix(in srgb, var(--codiff-stage-earlier-add) 34%, var(--diffs-bg)) !important;
  }

  [data-stage-state="earlier"][data-line-type="change-deletion"]:is([data-line], [data-column-number]) {
    background-color: color-mix(in srgb, var(--codiff-stage-earlier-del) 34%, var(--diffs-bg)) !important;
  }

  [data-stage-state="later"][data-line-type="change-addition"]:is([data-line], [data-column-number]) {
    background-color: color-mix(in srgb, var(--codiff-stage-later-add) 34%, var(--diffs-bg)) !important;
  }

  [data-stage-state="later"][data-line-type="change-deletion"]:is([data-line], [data-column-number]) {
    background-color: color-mix(in srgb, var(--codiff-stage-later-del) 34%, var(--diffs-bg)) !important;
  }

  [data-stage-folded] {
    display: none !important;
  }
`;
