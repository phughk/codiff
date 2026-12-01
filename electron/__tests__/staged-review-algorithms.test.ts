import { createRequire } from 'node:module';
import { expect, test } from 'vite-plus/test';

const require = createRequire(import.meta.url);

const { buildUnifiedHunks, createRenamePatch, diffLines } =
  require('../staged-review/line-diff.cjs') as {
    buildUnifiedHunks: (
      left: ReadonlyArray<string>,
      right: ReadonlyArray<string>,
      options?: { context?: number },
    ) => Array<string>;
    createRenamePatch: (
      oldPath: string,
      newPath: string,
      oldContents: string,
      newContents: string,
      similarity: number,
    ) => string;
    diffLines: (
      left: ReadonlyArray<string>,
      right: ReadonlyArray<string>,
    ) => Array<{ newIndex: number; oldIndex: number; type: 'delete' | 'equal' | 'insert' }>;
  };
const { pairFiles } = require('../staged-review/file-pairing.cjs') as {
  pairFiles: (
    files: ReadonlyArray<any>,
    options?: { threshold?: number },
  ) => { files: Array<any>; pairs: Array<any>; skipped: Array<string> };
};
const { extractRawBlocks, isSnapshotPath } = require('../staged-review/blocks.cjs') as {
  extractRawBlocks: (files: ReadonlyArray<any>) => { blocks: Array<any>; fileUnits: Array<any> };
  isSnapshotPath: (path: string) => boolean;
};
const { detectMoves } = require('../staged-review/moves.cjs') as {
  detectMoves: (blocks: ReadonlyArray<any>) => Array<any>;
};
const { prepareStagedReview } = require('../staged-review/prepare.cjs') as {
  prepareStagedReview: (files: ReadonlyArray<any>) => {
    files: Array<any>;
    pairs: Array<any>;
    skipped: Array<string>;
    units: Array<any>;
  };
};

const lines = (count: number, prefix = 'line') =>
  Array.from({ length: count }, (_, index) => `${prefix} ${index + 1}`);

const addedFile = (path: string, contents: ReadonlyArray<string>) => ({
  fingerprint: path,
  path,
  sections: [
    {
      binary: false,
      id: `${path}:commit`,
      kind: 'commit',
      patch: `@@ -0,0 +1,${contents.length} @@\n${contents.map((line) => `+${line}`).join('\n')}\n`,
    },
  ],
  status: 'added',
});

const deletedFile = (path: string, contents: ReadonlyArray<string>) => ({
  fingerprint: path,
  path,
  sections: [
    {
      binary: false,
      id: `${path}:commit`,
      kind: 'commit',
      patch: `@@ -1,${contents.length} +0,0 @@\n${contents.map((line) => `-${line}`).join('\n')}\n`,
    },
  ],
  status: 'deleted',
});

const modifiedFile = (path: string, patch: string) => ({
  fingerprint: path,
  path,
  sections: [{ binary: false, id: `${path}:commit`, kind: 'commit', patch }],
  status: 'modified',
});

test('diffLines aligns equal lines and lists deletions before insertions', () => {
  const ops = diffLines(['a', 'b', 'c', 'd'], ['a', 'x', 'y', 'd']);
  expect(ops.map((op) => op.type)).toEqual([
    'equal',
    'delete',
    'delete',
    'insert',
    'insert',
    'equal',
  ]);
});

test('buildUnifiedHunks produces git-style hunk headers', () => {
  const before = lines(20);
  const after = [...before];
  after[9] = 'changed 10';
  expect(buildUnifiedHunks(before, after)).toEqual([
    '@@ -7,7 +7,7 @@',
    ' line 7',
    ' line 8',
    ' line 9',
    '-line 10',
    '+changed 10',
    ' line 11',
    ' line 12',
    ' line 13',
  ]);
});

test('createRenamePatch for identical contents has no hunks', () => {
  const patch = createRenamePatch('a.ts', 'b.ts', 'x\n', 'x\n', 1);
  expect(patch).toContain('rename from a.ts');
  expect(patch).not.toContain('@@');
});

test('pairFiles pairs a moved file and keeps only its edited lines', () => {
  const original = lines(75);
  const moved = [...original];
  moved.splice(10, 4, 'edit 1', 'edit 2', 'edit 3', 'edit 4');
  const result = pairFiles([
    deletedFile('src/tools/mutate_schema.rs', original),
    addedFile('src/general_tools/mutate_schema.rs', moved),
  ]);
  expect(result.pairs).toHaveLength(1);
  expect(result.pairs[0]).toMatchObject({
    oldPath: 'src/tools/mutate_schema.rs',
    path: 'src/general_tools/mutate_schema.rs',
  });
  expect(result.files).toHaveLength(1);
  const [file] = result.files;
  expect(file.status).toBe('renamed');
  const changed = file.sections[0].patch
    .split('\n')
    .filter((line: string) => /^[+-][^+-]/.test(line));
  expect(changed).toHaveLength(8);
});

test('pairFiles leaves dissimilar files alone and prefers matching names on ties', () => {
  const shared = lines(10);
  const result = pairFiles([
    deletedFile('a/one.ts', shared),
    addedFile('b/other.ts', shared),
    addedFile('b/one.ts', shared),
    addedFile('c/unrelated.ts', lines(10, 'different')),
  ]);
  expect(result.pairs).toEqual([{ oldPath: 'a/one.ts', path: 'b/one.ts', similarity: 1 }]);
  expect(result.files.map((file) => file.path)).toEqual([
    'b/other.ts',
    'b/one.ts',
    'c/unrelated.ts',
  ]);
});

test('pairFiles skips files whose contents are unavailable', () => {
  const result = pairFiles([
    {
      ...deletedFile('a.bin', []),
      sections: [{ binary: true, id: 'a.bin:commit', kind: 'commit', patch: '' }],
    },
  ]);
  expect(result.skipped).toEqual(['a.bin']);
});

test('extractRawBlocks splits a hunk into change blocks at unchanged lines', () => {
  const file = modifiedFile(
    'src/a.ts',
    '@@ -1,7 +1,7 @@\n one\n-two\n+TWO\n three\n four\n-five\n+FIVE\n+FIVE-B\n six\n',
  );
  const { blocks } = extractRawBlocks([file]);
  expect(blocks.map((block) => block.key)).toEqual([
    'src/a.ts:commit:h1.b1',
    'src/a.ts:commit:h1.b2',
  ]);
  expect(blocks[0].lines).toEqual([
    { line: 2, sign: '-', text: 'two' },
    { line: 2, sign: '+', text: 'TWO' },
  ]);
  expect(blocks[1].lines.map((line: any) => [line.sign, line.line])).toEqual([
    ['-', 5],
    ['+', 5],
    ['+', 6],
  ]);
});

test('whole-file operations and snapshots become single units', () => {
  const { fileUnits } = extractRawBlocks([
    {
      fingerprint: 'img',
      path: 'logo.png',
      sections: [{ binary: true, id: 'logo.png:commit', kind: 'commit', patch: '' }],
      status: 'modified',
    },
    {
      fingerprint: 'snap',
      path: 'crates/x/tests/ai/presentation/snapshots/update-post-depth-0.yaml',
      sections: [
        {
          binary: false,
          id: 'snap:commit',
          kind: 'commit',
          patch: '@@ -0,0 +1,2 @@\n+a\n+b\n',
        },
      ],
      status: 'added',
    },
  ]);
  expect(fileUnits.map((unit) => unit.kind)).toEqual(['file-op', 'snapshot']);
  expect(isSnapshotPath('src/__snapshots__/a.snap')).toBe(true);
  expect(isSnapshotPath('src/snapshots.ts')).toBe(false);
});

test('detectMoves finds code moved between files with a small edit', () => {
  const body = [
    'fn tool_result_message(&self) -> String {',
    '  match self {',
    '    Self::InvalidToolInput { detail } => detail.clone(),',
    '    Self::ToolSerializationFailed { detail } => detail.clone(),',
    '    Self::ToolExecuteError { detail } => detail.clone(),',
    '    _ => self.to_string(),',
    '  }',
    '}',
  ];
  const edited = [...body];
  edited[5] = '    _ => self.describe(),';
  const files = [
    modifiedFile(
      'src/error.rs',
      `@@ -1,10 +1,2 @@\n context\n${body.map((line) => `-${line}`).join('\n')}\n tail\n`,
    ),
    modifiedFile(
      'src/tools/error.rs',
      `@@ -1,2 +1,10 @@\n head\n${edited.map((line) => `+${line}`).join('\n')}\n end\n`,
    ),
  ];
  const { units } = prepareStagedReview(files);
  const moves = units.filter((unit) => unit.kind === 'move');
  expect(moves).toHaveLength(1);
  expect(moves[0]).toMatchObject({
    moveFrom: { path: 'src/error.rs', range: { end: 9, start: 2 } },
    newRange: { end: 9, start: 2 },
    path: 'src/tools/error.rs',
  });
  expect(moves[0].innerPatch).toContain('-    _ => self.to_string(),');
  expect(moves[0].innerPatch).toContain('+    _ => self.describe(),');
  // Nothing else is left over: the whole move is one unit.
  expect(units.filter((unit) => unit.kind === 'block')).toHaveLength(0);
});

test('detectMoves cuts a block when only part of it moved', () => {
  const moved = lines(6, 'moved statement');
  const stays = ['let local_only = compute_something_else();'];
  const files = [
    modifiedFile(
      'src/a.rs',
      `@@ -1,9 +1,2 @@\n start\n${[...moved, ...stays].map((line) => `-${line}`).join('\n')}\n finish\n`,
    ),
    modifiedFile(
      'src/b.rs',
      `@@ -1,2 +1,8 @@\n head\n${moved.map((line) => `+${line}`).join('\n')}\n end\n`,
    ),
  ];
  const { units } = prepareStagedReview(files);
  expect(units.filter((unit) => unit.kind === 'move')).toHaveLength(1);
  const leftovers = units.filter((unit) => unit.kind === 'block');
  expect(leftovers).toHaveLength(1);
  expect(leftovers[0]).toMatchObject({
    deleted: 1,
    oldRange: { end: 8, start: 8 },
    path: 'src/a.rs',
  });
});

test('detectMoves rejects ambiguous boilerplate that matches several places', () => {
  const boilerplate = [
    'impl Context for Error {',
    '    fn kind(&self) -> Kind {',
    '        Kind::Internal',
    '    }',
    '}',
  ];
  const files = [
    modifiedFile(
      'src/a.rs',
      `@@ -1,7 +1,2 @@\n x\n${boilerplate.map((line) => `-${line}`).join('\n')}\n y\n`,
    ),
    modifiedFile(
      'src/b.rs',
      `@@ -1,2 +1,7 @@\n x\n${boilerplate.map((line) => `+${line}`).join('\n')}\n y\n`,
    ),
    modifiedFile(
      'src/c.rs',
      `@@ -1,2 +1,7 @@\n x\n${boilerplate.map((line) => `+${line}`).join('\n')}\n y\n`,
    ),
  ];
  const { blocks } = extractRawBlocks(files);
  expect(detectMoves(blocks)).toEqual([]);
});

test('detectMoves ignores runs below the minimum and punctuation-only matches', () => {
  const files = [
    modifiedFile('src/a.rs', '@@ -1,5 +1,2 @@\n x\n-}\n-}\n-)\n y\n'),
    modifiedFile('src/b.rs', '@@ -1,2 +1,5 @@\n x\n+}\n+}\n+)\n y\n'),
  ];
  const { blocks } = extractRawBlocks(files);
  expect(detectMoves(blocks)).toEqual([]);
});

test('prepareStagedReview covers every changed line exactly once', () => {
  const files = [
    modifiedFile('src/a.ts', '@@ -1,8 +1,9 @@\n a\n-b\n+B\n c\n d\n-e\n-f\n+E\n+F\n+G\n g\n h\n'),
    deletedFile('src/old.ts', lines(12)),
    addedFile('src/new.ts', [...lines(11), 'extra']),
  ];
  const { units } = prepareStagedReview(files);
  const covered = new Map<string, number>();
  for (const unit of units) {
    if (unit.kind !== 'block' && unit.kind !== 'move') {
      continue;
    }
    for (const [side, range, path] of [
      ['+', unit.newRange, unit.path],
      ['-', unit.oldRange, unit.moveFrom?.path ?? unit.path],
    ] as const) {
      if (!range) {
        continue;
      }
      for (let line = range.start; line <= range.end; line += 1) {
        const key = `${path}${side}${line}`;
        covered.set(key, (covered.get(key) ?? 0) + 1);
      }
    }
  }
  expect([...covered.values()].every((count) => count === 1)).toBe(true);
  // src/a.ts: 3 removed + 4 added; the paired rename keeps 1 removed + 1 added.
  expect(covered.size).toBe(9);
  expect(units.some((unit) => unit.kind === 'rename' && unit.oldPath === 'src/old.ts')).toBe(true);
});

test('prepareStagedReview ids are deterministic', () => {
  const build = () =>
    prepareStagedReview([
      modifiedFile('src/a.ts', '@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n'),
      addedFile('src/b.ts', lines(4)),
    ]).units.map((unit) => unit.id);
  expect(build()).toEqual(build());
});

test('a re-indented move reports only real edits in its inner diff', () => {
  const body = ['call_one(alpha);', 'call_two(beta);', 'call_three(gamma);', 'call_four(delta);'];
  const files = [
    modifiedFile(
      'src/a.rs',
      `@@ -1,6 +1,2 @@\n x\n${body.map((line) => `-  ${line}`).join('\n')}\n y\n`,
    ),
    modifiedFile(
      'src/b.rs',
      `@@ -1,2 +1,6 @@\n x\n${body.map((line) => `+      ${line}`).join('\n')}\n y\n`,
    ),
  ];
  const [move] = prepareStagedReview(files).units.filter((unit) => unit.kind === 'move');
  expect(move.innerPatch).toBe('');
});
