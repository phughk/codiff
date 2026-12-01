// @ts-check

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { parseJSONMessage } = require('../agent-shared.cjs');
const { removeDigest, writeDigest } = require('./digest.cjs');
const { normalizeStagedReview } = require('./normalize.cjs');
const { prepareStagedReview } = require('./prepare.cjs');
const { buildStagedReviewPrompt } = require('./prompt.cjs');
const { stagedReviewResponseSchema } = require('./schema.cjs');

const execFileAsync = promisify(execFile);

/**
 * @typedef {import('../../core/types.ts').RepositoryState} RepositoryState
 * @typedef {import('../../core/types.ts').ReviewSource} ReviewSource
 * @typedef {import('../../core/staged-review-types.ts').StagedReviewPlan} StagedReviewPlan
 * @typedef {import('../../core/staged-review-types.ts').StagedReviewResult} StagedReviewResult
 * @typedef {import('../../core/staged-review-types.ts').StagedReviewUnit} StagedReviewUnit
 * @typedef {import('../../core/staged-review-types.ts').StagedReviewProgressPhase} StagedReviewProgressPhase
 * @typedef {import('../agent.cjs').Agent} Agent
 * @typedef {import('../agent.cjs').AgentOptions} AgentOptions
 * @typedef {import('./blocks.cjs').StagedUnit} StagedUnit
 */

const BASE_TIMEOUT_MS = 180_000;
const TIMEOUT_MS_PER_UNIT = 600;
const MAX_TIMEOUT_MS = 900_000;

/** @param {number} unitCount @param {number} minimumMs */
const getStagedReviewTimeoutMs = (unitCount, minimumMs) =>
  Math.min(MAX_TIMEOUT_MS, Math.max(minimumMs, BASE_TIMEOUT_MS + unitCount * TIMEOUT_MS_PER_UNIT));

/**
 * The author's own words about the change: the PR title and description, or
 * the commit message.
 *
 * @param {string} root
 * @param {ReviewSource} source
 * @returns {Promise<{title?: string; body?: string} | null>}
 */
const readChangeDescription = async (root, source) => {
  if (source.type === 'pull-request') {
    return { body: source.description ?? '', title: source.title ?? '' };
  }
  if (source.type === 'commit') {
    try {
      const { stdout } = await execFileAsync(
        'git',
        ['log', '-1', '--format=%s%n%n%b', source.ref],
        {
          cwd: root,
          maxBuffer: 1024 * 1024,
        },
      );
      const [title = '', ...rest] = stdout.split('\n');
      return { body: rest.join('\n').trim(), title };
    } catch {
      return null;
    }
  }
  return null;
};

/** @param {StagedUnit} unit @returns {StagedReviewUnit} */
const toPlanUnit = ({ patch: _patch, ...unit }) => unit;

/**
 * Generate a staged review plan: prepare units, write the digest, run the
 * agent once, and normalise its answer. The digest is always removed.
 *
 * @param {{
 *   state: RepositoryState;
 *   agent: Agent;
 *   agentOptions: AgentOptions;
 *   customPrompt?: string;
 *   onProgress?: (phase: StagedReviewProgressPhase) => void;
 *   now?: () => number;
 * }} input
 * @returns {Promise<StagedReviewResult>}
 */
const generateStagedReview = async ({
  agent,
  agentOptions,
  customPrompt,
  now = () => Date.now(),
  onProgress,
  state,
}) => {
  const startedAt = now();
  onProgress?.('preparing');
  const prepared = prepareStagedReview(state.files);
  if (prepared.units.length === 0) {
    return { reason: 'There are no changes to stage.', status: 'unavailable' };
  }

  /** @type {Map<string, string>} */
  const aliasById = new Map();
  /** @type {Map<string, string>} */
  const idByAlias = new Map();
  for (const [index, unit] of prepared.units.entries()) {
    const alias = `u${index + 1}`;
    aliasById.set(unit.id, alias);
    idByAlias.set(alias, unit.id);
  }

  const description = await readChangeDescription(state.root, state.source);
  const digest = await writeDigest(prepared.units, aliasById, description);
  try {
    const prompt = buildStagedReviewPrompt({
      aliasById,
      customPrompt,
      descriptionPath: digest.descriptionPath,
      digestPath: digest.digestPath,
      units: prepared.units,
    });
    const timeoutMs = getStagedReviewTimeoutMs(prepared.units.length, agent.defaultTimeoutMs);
    onProgress?.('agent-generation');
    const response = await agent.run(
      state.root,
      prompt,
      stagedReviewResponseSchema,
      'staged-review.json',
      `${agent.label} staged review timed out after ${Math.ceil(timeoutMs / 1_000)} seconds while processing ${prepared.units.length} units.`,
      {
        ...agentOptions,
        investigate: true,
        readableDirectories: [digest.directory],
        timeoutMs,
      },
    );
    onProgress?.('response-received');
    const normalized = normalizeStagedReview(parseJSONMessage(response), prepared.units, idByAlias);
    /** @type {StagedReviewPlan} */
    const plan = {
      agent: agent.id,
      diagnostics: {
        ...normalized.diagnostics,
        digestChars: digest.digestChars,
        durationMs: now() - startedAt,
        pairingSkippedFiles: prepared.skipped.length,
        unitCount: prepared.units.length,
      },
      focus: normalized.focus,
      generatedAt: new Date(now()).toISOString(),
      kind: 'staged-review',
      pairedFiles: prepared.files.filter((file) =>
        prepared.pairs.some((pair) => pair.path === file.path && file.oldPath === pair.oldPath),
      ),
      pairs: prepared.pairs,
      repo: { branch: state.branch, root: state.root },
      source: state.source,
      stages: normalized.stages,
      title: normalized.title,
      units: prepared.units.map(toPlanUnit),
      version: 1,
    };
    return { plan, status: 'ready' };
  } catch (error) {
    if (agent.isNotFoundError(error)) {
      return {
        code: /** @type {any} */ (agent.notFoundCode),
        reason: error instanceof Error ? error.message : String(error),
        status: 'unavailable',
      };
    }
    return {
      reason: error instanceof Error ? error.message : String(error),
      status: 'unavailable',
    };
  } finally {
    await removeDigest(digest.directory).catch(() => {});
  }
};

module.exports = { generateStagedReview, getStagedReviewTimeoutMs, readChangeDescription };
