import { useState } from 'react';
import type { StagedReviewStage, StagedReviewUnit } from '../../../staged-review-types.ts';

export type StagedAnnotationDescriptor =
  | {
      concerns: ReadonlyArray<string>;
      expanded: boolean;
      kind: 'fold';
      lineCount: number;
      runKey: string;
      stage: StagedReviewStage;
      stageIndex: number;
      state: 'earlier' | 'later';
    }
  | { kind: 'move'; unit: StagedReviewUnit }
  | { body: string; kind: 'note' };

const formatRange = (range: { end: number; start: number }) =>
  range.start === range.end ? `${range.start}` : `${range.start}-${range.end}`;

const countInnerChanges = (patch: string | undefined) =>
  (patch ?? '')
    .split('\n')
    .filter((line) => (line.startsWith('+') || line.startsWith('-')) && !line.startsWith('@@'))
    .length;

function MoveAnnotation({ unit }: { unit: StagedReviewUnit }) {
  const [open, setOpen] = useState(false);
  const changed = countInnerChanges(unit.innerPatch);
  return (
    <div className="staged-annotation staged-annotation-move">
      <button
        className="staged-annotation-toggle"
        disabled={changed === 0}
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        Moved from {unit.moveFrom?.path}
        {unit.moveFrom ? `:${formatRange(unit.moveFrom.range)}` : ''} ·{' '}
        {changed === 0 ? 'unchanged' : `${changed} changed ${changed === 1 ? 'line' : 'lines'}`}
      </button>
      {open && unit.innerPatch ? (
        <pre className="staged-annotation-inner-diff">
          {unit.innerPatch.split('\n').map((line, index) => (
            <span
              className={
                line.startsWith('+')
                  ? 'staged-inner-add'
                  : line.startsWith('-')
                    ? 'staged-inner-del'
                    : line.startsWith('@@')
                      ? 'staged-inner-hunk'
                      : undefined
              }
              key={index}
            >
              {line}
              {'\n'}
            </span>
          ))}
        </pre>
      ) : null}
    </div>
  );
}

export function StagedAnnotation({
  descriptor,
  onToggleRun,
}: {
  descriptor: StagedAnnotationDescriptor;
  onToggleRun: (key: string) => void;
}) {
  if (descriptor.kind === 'move') {
    return <MoveAnnotation unit={descriptor.unit} />;
  }
  if (descriptor.kind === 'note') {
    return <div className="staged-annotation staged-annotation-note">{descriptor.body}</div>;
  }
  const { concerns, expanded, lineCount, runKey, stage, stageIndex, state } = descriptor;
  return (
    <div className={`staged-annotation staged-annotation-fold staged-fold-${state}`}>
      <button
        aria-expanded={expanded}
        className="staged-annotation-toggle"
        onClick={() => onToggleRun(runKey)}
        type="button"
      >
        <span aria-hidden className="staged-fold-chevron">
          {expanded ? '▾' : '▸'}
        </span>
        {lineCount} {lineCount === 1 ? 'line' : 'lines'}{' '}
        {state === 'earlier' ? 'reviewed in' : 'coming in'} stage {stageIndex + 1}
        <span className="staged-fold-title"> · {stage.title}</span>
      </button>
      {concerns.map((concern) => (
        <div className="staged-fold-concern" key={concern}>
          Also part of this stage: {concern}
        </div>
      ))}
    </div>
  );
}
