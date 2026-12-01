// @ts-check

const { createStagedReviewCache, getStagedReviewCacheKey } = require('./cache.cjs');
const { generateStagedReview } = require('./generate.cjs');

/**
 * @typedef {import('../../core/types.ts').RepositoryState} RepositoryState
 * @typedef {import('../../core/types.ts').ReviewSource} ReviewSource
 * @typedef {import('../../core/staged-review-types.ts').StagedReviewRequestOptions} StagedReviewRequestOptions
 * @typedef {import('../../core/staged-review-types.ts').StagedReviewResult} StagedReviewResult
 * @typedef {import('../agent.cjs').Agent} Agent
 * @typedef {import('../agent.cjs').AgentOptions} AgentOptions
 */

/**
 * Register the staged review IPC handler. Kept in its own module so the main
 * process only gains one registration call.
 *
 * @param {{
 *   ipcMain: Pick<import('electron').IpcMain, 'handle'>;
 *   readState: (webContentsId: number, source: ReviewSource | undefined) => Promise<RepositoryState>;
 *   resolveTaskAgent: (webContentsId: number) => {agent: Agent; agentOptions: AgentOptions & {model?: string; reasoningEffort?: string}};
 *   getCustomPrompt: () => string;
 *   getMaxAgeDays: () => number | undefined;
 * }} dependencies
 */
const registerStagedReviewHandlers = ({
  getCustomPrompt,
  getMaxAgeDays,
  ipcMain,
  readState,
  resolveTaskAgent,
}) => {
  const cache = createStagedReviewCache({ getMaxAgeDays });
  /** @type {Map<number, number>} */
  const generations = new Map();

  ipcMain.handle(
    'codiff:getStagedReview',
    /**
     * @param {import('electron').IpcMainInvokeEvent} event
     * @param {ReviewSource | undefined} source
     * @param {StagedReviewRequestOptions | undefined} options
     * @returns {Promise<StagedReviewResult>}
     */
    async (event, source, options) => {
      const webContentsId = event.sender.id;
      const generation = (generations.get(webContentsId) ?? 0) + 1;
      generations.set(webContentsId, generation);
      /** @param {import('../../core/staged-review-types.ts').StagedReviewProgressPhase} phase */
      const onProgress = (phase) => {
        if (!event.sender.isDestroyed() && generations.get(webContentsId) === generation) {
          event.sender.send('codiff:stagedReviewProgress', { phase });
        }
      };

      try {
        const state = await readState(webContentsId, source);
        const { agent, agentOptions } = resolveTaskAgent(webContentsId);
        const customPrompt = getCustomPrompt();
        const key = getStagedReviewCacheKey(state.files, {
          agentId: agent.id,
          customPrompt,
          model: agent.normalizeModel(agentOptions.model),
          reasoningEffort: agentOptions.reasoningEffort,
        });
        if (!options?.force) {
          const cached = cache.read(key);
          if (cached) {
            return { plan: { ...cached, source: state.source }, status: 'ready' };
          }
        }
        const result = await generateStagedReview({
          agent,
          agentOptions,
          customPrompt,
          onProgress,
          state,
        });
        if (result.status === 'ready') {
          cache.write(key, result.plan);
        }
        return result;
      } catch (error) {
        return {
          reason: error instanceof Error ? error.message : String(error),
          status: 'unavailable',
        };
      }
    },
  );
};

module.exports = { registerStagedReviewHandlers };
