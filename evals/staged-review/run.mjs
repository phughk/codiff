#!/usr/bin/env node
// Staged review acceptance runs. See evals/staged-review/README.md.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';

const require = createRequire(import.meta.url);
const here = import.meta.dirname;
const root = resolve(here, '../..');
const { readRepositoryState } = require(join(root, 'electron/git-state.cjs'));
const { getAgent } = require(join(root, 'electron/agent.cjs'));
const { generateStagedReview } = require(join(root, 'electron/staged-review/generate.cjs'));

const print = (line) => process.stdout.write(`${line}\n`);

const { values } = parseArgs({
  options: {
    agents: { default: 'claude', type: 'string' },
    case: { type: 'string' },
    model: { type: 'string' },
    output: { default: join(here, 'results'), type: 'string' },
    repetitions: { default: '1', type: 'string' },
  },
});

const { cases } = JSON.parse(readFileSync(join(here, 'cases.json'), 'utf8'));
const selected = values.case ? cases.filter((entry) => entry.id === values.case) : cases;
const repetitions = Math.max(1, Number(values.repetitions) || 1);
mkdirSync(values.output, { recursive: true });

/** Every refactor named in the case must have its own stage before the first core stage. */
const checkRefactors = (plan, expected) => {
  const coreIndex = plan.stages.findIndex((stage) => stage.kind === 'core');
  return expected.map((needle) => {
    const words = needle.toLowerCase().split(/\s+/).filter(Boolean);
    const index = plan.stages.findIndex((stage) => {
      const text = `${stage.title} ${stage.summary}`.toLowerCase();
      return stage.kind === 'refactor' && words.every((word) => text.includes(word));
    });
    return {
      before: index >= 0 && (coreIndex < 0 || index < coreIndex),
      found: index >= 0,
      needle,
      stage: index >= 0 ? index + 1 : null,
    };
  });
};

const rows = [];
for (const testCase of selected) {
  const repository =
    process.env[testCase.repositoryEnv] ||
    (testCase.repositoryEnv === 'CODIFF_EVAL_CODIFF' ? root : '');
  if (!repository) {
    print(`skip ${testCase.id}: set ${testCase.repositoryEnv} to a checkout`);
    continue;
  }
  const state = await readRepositoryState(repository, testCase.source, {
    localChanges: 'separate',
    showWhitespace: true,
  });
  for (const agentId of values.agents.split(',')) {
    const agent = getAgent(agentId.trim());
    for (let run = 1; run <= repetitions; run += 1) {
      const result = await generateStagedReview({
        agent,
        agentOptions: values.model ? { model: values.model } : {},
        state,
      });
      const file = join(values.output, `${testCase.id}-${agent.id}-${run}.json`);
      writeFileSync(file, JSON.stringify(result, null, 2));
      if (result.status !== 'ready') {
        rows.push({ agent: agent.id, case: testCase.id, error: result.reason, run });
        continue;
      }
      const { diagnostics, pairs, stages } = result.plan;
      const assigned = diagnostics.unitCount - diagnostics.unassignedIds;
      rows.push({
        agent: agent.id,
        case: testCase.id,
        coverage: `${assigned}/${diagnostics.unitCount}`,
        digestChars: diagnostics.digestChars,
        duplicateIds: diagnostics.duplicateIds,
        durationS: Math.round(diagnostics.durationMs / 1000),
        pairsFound: testCase.expectedPairs.every((expected) =>
          pairs.some((pair) => pair.oldPath === expected.oldPath && pair.path === expected.path),
        ),
        refactors: checkRefactors(result.plan, testCase.expectedRefactors),
        run,
        stages: stages.map((stage, index) => `${index + 1}. [${stage.kind}] ${stage.title}`),
        unassigned: diagnostics.unassignedIds,
        unknownIds: diagnostics.unknownIds,
      });
    }
  }
}

writeFileSync(join(values.output, 'report.json'), JSON.stringify(rows, null, 2));
for (const row of rows) {
  print(`\n${row.case} · ${row.agent} · run ${row.run}`);
  if (row.error) {
    print(`  failed: ${row.error}`);
    continue;
  }
  print(
    `  coverage ${row.coverage} · unassigned ${row.unassigned} · unknown ${row.unknownIds} · duplicates ${row.duplicateIds} · ${row.durationS}s · digest ${row.digestChars} chars · pairs ${row.pairsFound ? 'ok' : 'MISSING'}`,
  );
  for (const refactor of row.refactors) {
    print(
      `  refactor "${refactor.needle}": ${refactor.found ? `stage ${refactor.stage}` : 'not found'}${refactor.found && !refactor.before ? ' (after core!)' : ''}`,
    );
  }
  for (const stage of row.stages) {
    print(`  ${stage}`);
  }
}
