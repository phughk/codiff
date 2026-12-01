// @ts-check

const { createHash } = require('node:crypto');
const { formatRange } = require('./digest.cjs');

/**
 * @typedef {import('./blocks.cjs').StagedUnit} StagedUnit
 */

/**
 * @param {{
 *   units: ReadonlyArray<StagedUnit>;
 *   aliasById: ReadonlyMap<string, string>;
 *   digestPath: string;
 *   descriptionPath: string;
 *   customPrompt?: string;
 * }} input
 */
const buildStagedReviewPrompt = ({
  aliasById,
  customPrompt,
  descriptionPath,
  digestPath,
  units,
}) => {
  const unitList = units
    .map((unit) => {
      const alias = aliasById.get(unit.id) ?? unit.id;
      const range = unit.newRange ?? unit.oldRange;
      return `${alias} ${unit.kind} ${unit.path}${range ? `:${formatRange(range)}` : ''} +${unit.added} -${unit.deleted}`;
    })
    .join('\n');
  const custom = typeof customPrompt === 'string' ? customPrompt.trim() : '';

  return `You are splitting a code change into ordered review stages, like splitting one large pull request into a stack of smaller pull requests. Stages do not need to build on their own, and you never write or invent code: every stage is a set of the real changed lines below.

Before answering, read these two files with your read-only tools:
- ${digestPath} — every review unit with its id and full patch.
- ${descriptionPath} — the change's title and description, written by its author.

Read the whole digest. Do not assign a unit you have not read.

Units:
- A "block" is a run of consecutive changed lines inside one hunk.
- A "move" is code Codiff detected as moved from one place to another, possibly with small edits. Both halves are one unit.
- A "rename", "file-op", "generated", or "snapshot" unit is a whole-file operation.

Rules:
1. Assign every unit id to exactly one stage. Do not leave any out and do not list any twice.
2. Order stages so a reviewer can go through them one after another:
   - Refactors first: renames, moves, mechanical changes, and behaviour-preserving restructuring. Each refactor the description names gets its own stage.
   - Then the core change as ONE stage, however large. Never split the main behaviour change to keep stages small.
   - Then wiring and integration (registration, configuration, call sites), and anything left.
3. Put tests and snapshots in the stage whose behaviour they cover. Use kind "tests" only for test changes that cover no single stage.
4. A unit that carries two concerns (for example a refactor and a feature on the same lines) goes in the LATER stage. Add a sharedConcerns entry on that stage naming the earlier stage id (alsoStageId) and what part belongs to it.
5. Size is a hint only: more than a few lines, preferably under about 200 changed lines, but never split the core change to meet it.
6. Each stage title is 2–6 words naming the operation, never a file name. Each summary names the specific files and behaviour the stage covers, in one or two plain sentences.
7. Use notes only for a unit that needs a short explanation in place.
8. Stage ids are "st1", "st2", ... in order. kind is one of refactor, core, wiring, tests, other.
9. Use the unit ids exactly as listed (u1, u2, ...).

Return JSON with: title (one line for the whole change), focus (1–2 sentences), stages.
${custom ? `\nAdditional instructions from the user:\n${custom}\n` : ''}
All ${units.length} unit ids:
${unitList}
`;
};

const STAGED_REVIEW_PROMPT_TEMPLATE_HASH = createHash('sha256')
  .update(
    buildStagedReviewPrompt({
      aliasById: new Map([['x', 'u1']]),
      descriptionPath: '/description.md',
      digestPath: '/digest.md',
      units: [{ added: 1, deleted: 1, id: 'x', kind: 'block', path: 'a.ts', sectionId: 'a' }],
    }),
  )
  .digest('hex');

module.exports = { STAGED_REVIEW_PROMPT_TEMPLATE_HASH, buildStagedReviewPrompt };
