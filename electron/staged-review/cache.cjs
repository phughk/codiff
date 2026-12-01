// @ts-check

const { createHash } = require('node:crypto');
const {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} = require('node:fs');
const { join } = require('node:path');
const { getConfigDir } = require('../config-dir.cjs');
const { getWalkthroughDiffHash } = require('../walkthrough-cache.cjs');
const { STAGED_REVIEW_ALGORITHM_VERSION } = require('./prepare.cjs');
const { STAGED_REVIEW_PROMPT_TEMPLATE_HASH } = require('./prompt.cjs');
const { stagedReviewResponseSchema } = require('./schema.cjs');

/**
 * @typedef {import('../../core/types.ts').ChangedFile} ChangedFile
 * @typedef {import('../../core/staged-review-types.ts').StagedReviewPlan} StagedReviewPlan
 */

const CACHE_VERSION = 1;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_STORED_PLAN_BYTES = 32 * 1024 * 1024;

const getStagedReviewCacheDir = () => join(getConfigDir(), 'staged-reviews');

/**
 * @param {ReadonlyArray<ChangedFile>} files
 * @param {{agentId: string; model: string; customPrompt?: string; reasoningEffort?: string}} input
 */
const getStagedReviewCacheKey = (files, { agentId, customPrompt, model, reasoningEffort }) =>
  createHash('sha256')
    .update(
      JSON.stringify({
        agent: agentId,
        algorithm: STAGED_REVIEW_ALGORITHM_VERSION,
        customPrompt: typeof customPrompt === 'string' ? customPrompt.trim() : '',
        diff: getWalkthroughDiffHash(files),
        model,
        prompt: STAGED_REVIEW_PROMPT_TEMPLATE_HASH,
        reasoningEffort: reasoningEffort ?? '',
        schema: stagedReviewResponseSchema,
        version: CACHE_VERSION,
      }),
    )
    .digest('hex');

/** @param {string} key */
const getPath = (key) => join(getStagedReviewCacheDir(), `${key}.json`);

/** @param {unknown} value @returns {value is StagedReviewPlan} */
const isStoredPlan = (value) => {
  const plan = /** @type {any} */ (value);
  return (
    plan &&
    typeof plan === 'object' &&
    plan.kind === 'staged-review' &&
    plan.version === 1 &&
    Array.isArray(plan.stages) &&
    Array.isArray(plan.units)
  );
};

/**
 * @param {{getMaxAgeDays?: () => number | undefined; now?: () => number}} [options]
 */
const createStagedReviewCache = ({ getMaxAgeDays = () => 7, now = () => Date.now() } = {}) => {
  const prune = () => {
    const maxAgeDays = getMaxAgeDays();
    if (maxAgeDays == null || maxAgeDays <= 0) {
      return;
    }
    const directory = getStagedReviewCacheDir();
    if (!existsSync(directory)) {
      return;
    }
    const cutoff = now() - maxAgeDays * DAY_MS;
    for (const name of readdirSync(directory)) {
      const path = join(directory, name);
      try {
        if (statSync(path).mtimeMs < cutoff) {
          rmSync(path, { force: true });
        }
      } catch {
        // Another window may have removed it.
      }
    }
  };

  return {
    /** @param {string} key @returns {StagedReviewPlan | null} */
    read: (key) => {
      const path = getPath(key);
      try {
        if (!existsSync(path) || statSync(path).size > MAX_STORED_PLAN_BYTES) {
          return null;
        }
        const value = JSON.parse(readFileSync(path, 'utf8'));
        if (!isStoredPlan(value)) {
          return null;
        }
        const time = new Date(now());
        utimesSync(path, time, time);
        return value;
      } catch {
        return null;
      }
    },
    /** @param {string} key @param {StagedReviewPlan} plan */
    write: (key, plan) => {
      try {
        const directory = getStagedReviewCacheDir();
        mkdirSync(directory, { recursive: true });
        const path = getPath(key);
        const temporary = `${path}.${process.pid}.tmp`;
        writeFileSync(temporary, JSON.stringify(plan), 'utf8');
        renameSync(temporary, path);
        prune();
      } catch {
        // Caching is best effort.
      }
    },
  };
};

module.exports = { createStagedReviewCache, getStagedReviewCacheDir, getStagedReviewCacheKey };
