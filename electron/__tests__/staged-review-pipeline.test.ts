import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';

const require = createRequire(import.meta.url);

const { normalizeStagedReview } = require('../staged-review/normalize.cjs') as {
  normalizeStagedReview: (
    response: unknown,
    units: ReadonlyArray<{ id: string }>,
    idByAlias: ReadonlyMap<string, string>,
  ) => {
    diagnostics: { duplicateIds: number; unassignedIds: number; unknownIds: number };
    focus: string;
    stages: Array<any>;
    title: string;
  };
};

let configDir = '';
let previousConfigDir: string | undefined;

beforeEach(() => {
  previousConfigDir = process.env.CODIFF_CONFIG_DIR;
  configDir = mkdtempSync(join(tmpdir(), 'codiff-staged-review-'));
  process.env.CODIFF_CONFIG_DIR = configDir;
});

afterEach(() => {
  if (previousConfigDir == null) {
    delete process.env.CODIFF_CONFIG_DIR;
  } else {
    process.env.CODIFF_CONFIG_DIR = previousConfigDir;
  }
  rmSync(configDir, { force: true, recursive: true });
});

const units = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
const aliases = new Map([
  ['u1', 'a'],
  ['u2', 'b'],
  ['u3', 'c'],
  ['u4', 'd'],
]);

test('normalizeStagedReview drops unknown ids, keeps first duplicates, and collects missing units', () => {
  const result = normalizeStagedReview(
    {
      focus: 'Focus.',
      stages: [
        {
          id: 'x1',
          kind: 'refactor',
          notes: [
            { body: 'Note on a', unitId: 'u1' },
            { body: 'Stray', unitId: 'u3' },
          ],
          sharedConcerns: [],
          summary: 'Refactor summary',
          title: 'Rename error types',
          unitIds: ['u1', 'u9'],
        },
        {
          id: 'x2',
          kind: 'core',
          notes: [],
          sharedConcerns: [{ alsoStageId: 'x1', body: 'Also renames', unitId: 'u2' }],
          summary: 'Core summary',
          title: 'Add collection tools',
          unitIds: ['u2', 'u1'],
        },
        {
          id: 'x3',
          kind: 'wiring',
          notes: [],
          sharedConcerns: [],
          summary: '',
          title: 'Empty',
          unitIds: [],
        },
      ],
      title: 'Per-collection tools',
    },
    units,
    aliases,
  );
  expect(result.diagnostics).toEqual({ duplicateIds: 1, unassignedIds: 2, unknownIds: 1 });
  expect(result.stages.map((stage) => [stage.id, stage.kind, stage.unitIds])).toEqual([
    ['st1', 'refactor', ['a']],
    ['st2', 'core', ['b']],
    ['st3', 'unassigned', ['c', 'd']],
  ]);
  expect(result.stages[0].notes).toEqual([{ body: 'Note on a', unitId: 'a' }]);
  expect(result.stages[1].sharedConcerns).toEqual([
    { alsoStageId: 'st1', body: 'Also renames', unitId: 'b' },
  ]);
});

test('normalizeStagedReview never lets the agent author the unassigned stage', () => {
  const result = normalizeStagedReview(
    {
      stages: [
        {
          id: 's',
          kind: 'unassigned',
          notes: [],
          sharedConcerns: [],
          summary: '',
          title: 'X',
          unitIds: ['u1', 'u2', 'u3', 'u4'],
        },
      ],
    },
    units,
    aliases,
  );
  expect(result.stages).toHaveLength(1);
  expect(result.stages[0].kind).toBe('other');
});

const loadPipeline = () => {
  for (const module of [
    '../config-dir.cjs',
    '../staged-review/cache.cjs',
    '../staged-review/generate.cjs',
  ]) {
    delete require.cache[require.resolve(module)];
  }
  return {
    cache: require('../staged-review/cache.cjs') as {
      createStagedReviewCache: () => {
        read: (key: string) => any;
        write: (key: string, plan: any) => void;
      };
      getStagedReviewCacheKey: (files: ReadonlyArray<any>, input: any) => string;
    },
    generate: require('../staged-review/generate.cjs') as {
      generateStagedReview: (input: any) => Promise<any>;
    },
  };
};

const state = {
  branch: 'main',
  files: [
    {
      fingerprint: 'a',
      path: 'src/a.ts',
      sections: [
        {
          binary: false,
          id: 'src/a.ts:commit',
          kind: 'commit',
          patch: '@@ -1,5 +1,5 @@\n a\n-b\n+B\n c\n-d\n+D\n e\n',
        },
      ],
      status: 'modified',
    },
  ],
  generatedAt: 0,
  root: process.cwd(),
  source: { type: 'working-tree' },
};

const createAgent = (respond: (prompt: string, options: any) => Promise<string> | string) => ({
  defaultTimeoutMs: 1000,
  id: 'claude',
  isNotFoundError: () => false,
  label: 'Claude Code',
  notFoundCode: 'CLAUDE_NOT_FOUND',
  run: vi.fn(
    async (
      _root: string,
      prompt: string,
      _schema: unknown,
      _name: string,
      _msg: string,
      options: any,
    ) => respond(prompt, options),
  ),
});

test('generateStagedReview writes a readable digest, runs the agent once, and removes the digest', async () => {
  const { generate } = loadPipeline();
  let digestDirectory = '';
  let digest = '';
  const agent = createAgent((prompt, options) => {
    digestDirectory = options.readableDirectories[0];
    const digestPath = /- (\S+digest\.md)/.exec(prompt)?.[1] ?? '';
    digest = readFileSync(digestPath, 'utf8');
    expect(options.investigate).toBe(true);
    expect(prompt).toContain('u1 block src/a.ts:2');
    expect(prompt).toContain('u2 block src/a.ts:4');
    return JSON.stringify({
      focus: 'Two edits.',
      stages: [
        {
          id: 'st1',
          kind: 'refactor',
          notes: [],
          sharedConcerns: [],
          summary: 'First',
          title: 'First edit',
          unitIds: ['u1'],
        },
      ],
      title: 'Edits',
    });
  });
  const phases: Array<string> = [];
  const result = await generate.generateStagedReview({
    agent,
    agentOptions: {},
    onProgress: (phase: string) => phases.push(phase),
    state,
  });
  expect(agent.run).toHaveBeenCalledTimes(1);
  expect(digest).toContain('### u1 · block · src/a.ts');
  expect(digest).toContain('-b\n+B');
  expect(existsSync(digestDirectory)).toBe(false);
  expect(phases).toEqual(['preparing', 'agent-generation', 'response-received']);
  expect(result.status).toBe('ready');
  expect(result.plan.stages.map((stage: any) => stage.title)).toEqual(['First edit', 'Unassigned']);
  expect(result.plan.diagnostics).toMatchObject({ unassignedIds: 1, unitCount: 2 });
  // Unit patches stay out of the plan sent to the renderer.
  expect(result.plan.units.every((unit: any) => unit.patch === undefined)).toBe(true);
});

test('generateStagedReview removes the digest when the agent fails', async () => {
  const { generate } = loadPipeline();
  let digestDirectory = '';
  const agent = createAgent((_prompt, options) => {
    digestDirectory = options.readableDirectories[0];
    throw new Error('timed out');
  });
  const result = await generate.generateStagedReview({ agent, agentOptions: {}, state });
  expect(result).toEqual({ reason: 'timed out', status: 'unavailable' });
  expect(existsSync(digestDirectory)).toBe(false);
});

test('staged review cache keys change with the diff and round-trip plans', () => {
  const { cache } = loadPipeline();
  const input = { agentId: 'claude', customPrompt: '', model: 'sonnet' };
  const key = cache.getStagedReviewCacheKey(state.files, input);
  expect(cache.getStagedReviewCacheKey(state.files, input)).toBe(key);
  expect(
    cache.getStagedReviewCacheKey(
      [
        {
          ...state.files[0],
          sections: [{ ...state.files[0].sections[0], patch: '@@ -1 +1 @@\n-x\n+y\n' }],
        },
      ],
      input,
    ),
  ).not.toBe(key);
  expect(cache.getStagedReviewCacheKey(state.files, { ...input, model: 'opus' })).not.toBe(key);

  const store = cache.createStagedReviewCache();
  expect(store.read(key)).toBeNull();
  const plan = { kind: 'staged-review', stages: [], title: 'x', units: [], version: 1 };
  store.write(key, plan);
  expect(store.read(key)).toEqual(plan);
});
