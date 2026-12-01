// @ts-check

const { STAGE_KINDS } = require('./schema.cjs');

/**
 * @typedef {import('./blocks.cjs').StagedUnit} StagedUnit
 * @typedef {import('../../core/staged-review-types.ts').StagedReviewStage} StagedReviewStage
 * @typedef {import('../../core/staged-review-types.ts').StagedReviewDiagnostics} StagedReviewDiagnostics
 */

const MAX_TITLE_CHARS = 120;
const MAX_TEXT_CHARS = 2_000;

/** @param {unknown} value @param {number} max @param {string} [fallback] */
const cleanText = (value, max, fallback = '') => {
  if (typeof value !== 'string') {
    return fallback;
  }
  const text = value.trim();
  if (!text) {
    return fallback;
  }
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

/**
 * Turn the agent's response into stages Codiff can trust: unknown ids are
 * dropped, an id listed twice stays in its first stage, empty stages go away,
 * and every unit the agent missed lands in a final "Unassigned" stage.
 *
 * @param {unknown} response
 * @param {ReadonlyArray<StagedUnit>} units
 * @param {ReadonlyMap<string, string>} idByAlias
 * @returns {{title: string; focus: string; stages: Array<StagedReviewStage>; diagnostics: Pick<StagedReviewDiagnostics, 'unknownIds' | 'duplicateIds' | 'unassignedIds'>}}
 */
const normalizeStagedReview = (response, units, idByAlias) => {
  const input = /** @type {any} */ (response && typeof response === 'object' ? response : {});
  const knownIds = new Set(units.map((unit) => unit.id));
  /** @param {unknown} value */
  const resolveId = (value) => {
    if (typeof value !== 'string') {
      return null;
    }
    const trimmed = value.trim();
    const id = idByAlias.get(trimmed) ?? trimmed;
    return knownIds.has(id) ? id : null;
  };

  let unknownIds = 0;
  let duplicateIds = 0;
  /** @type {Set<string>} */
  const assigned = new Set();
  /** @type {Array<StagedReviewStage & {rawId: string}>} */
  const stages = [];
  const rawStages = Array.isArray(input.stages) ? input.stages : [];

  for (const rawStage of rawStages) {
    if (!rawStage || typeof rawStage !== 'object') {
      continue;
    }
    /** @type {Array<string>} */
    const unitIds = [];
    for (const value of Array.isArray(rawStage.unitIds) ? rawStage.unitIds : []) {
      const id = resolveId(value);
      if (!id) {
        unknownIds += 1;
        continue;
      }
      if (assigned.has(id)) {
        duplicateIds += 1;
        continue;
      }
      assigned.add(id);
      unitIds.push(id);
    }
    if (unitIds.length === 0) {
      continue;
    }
    const kind = STAGE_KINDS.includes(rawStage.kind) ? rawStage.kind : 'other';
    const inStage = new Set(unitIds);
    stages.push({
      id: '',
      kind,
      notes: (Array.isArray(rawStage.notes) ? rawStage.notes : [])
        .map((/** @type {any} */ note) => ({
          body: cleanText(note?.body, MAX_TEXT_CHARS),
          unitId: resolveId(note?.unitId) ?? '',
        }))
        .filter(
          (/** @type {{body: string; unitId: string}} */ note) =>
            note.body && inStage.has(note.unitId),
        ),
      rawId: typeof rawStage.id === 'string' ? rawStage.id.trim() : '',
      sharedConcerns: (Array.isArray(rawStage.sharedConcerns) ? rawStage.sharedConcerns : [])
        .map((/** @type {any} */ concern) => ({
          alsoStageId: typeof concern?.alsoStageId === 'string' ? concern.alsoStageId.trim() : '',
          body: cleanText(concern?.body, MAX_TEXT_CHARS),
          unitId: resolveId(concern?.unitId) ?? '',
        }))
        .filter(
          (/** @type {{alsoStageId: string; body: string; unitId: string}} */ concern) =>
            concern.body && concern.alsoStageId && inStage.has(concern.unitId),
        ),
      summary: cleanText(rawStage.summary, MAX_TEXT_CHARS),
      title: cleanText(rawStage.title, MAX_TITLE_CHARS, `Stage ${stages.length + 1}`),
      unitIds,
    });
  }

  // Renumber stages in order and map the agent's ids to the new ones.
  /** @type {Map<string, string>} */
  const stageIdByRawId = new Map();
  for (const [index, stage] of stages.entries()) {
    stage.id = `st${index + 1}`;
    if (stage.rawId && !stageIdByRawId.has(stage.rawId)) {
      stageIdByRawId.set(stage.rawId, stage.id);
    }
  }
  for (const stage of stages) {
    stage.sharedConcerns = stage.sharedConcerns
      .map((concern) => ({
        ...concern,
        alsoStageId: stageIdByRawId.get(concern.alsoStageId) ?? '',
      }))
      .filter((concern) => concern.alsoStageId && concern.alsoStageId !== stage.id);
  }

  const unassignedIds = units.map((unit) => unit.id).filter((id) => !assigned.has(id));
  /** @type {Array<StagedReviewStage>} */
  const result = stages.map(({ rawId: _rawId, ...stage }) => stage);
  if (unassignedIds.length > 0) {
    result.push({
      id: `st${result.length + 1}`,
      kind: 'unassigned',
      notes: [],
      sharedConcerns: [],
      summary: 'Codiff could not place these changes because the agent left them out.',
      title: 'Unassigned',
      unitIds: unassignedIds,
    });
  }

  return {
    diagnostics: { duplicateIds, unassignedIds: unassignedIds.length, unknownIds },
    focus: cleanText(input.focus, MAX_TEXT_CHARS),
    stages: result,
    title: cleanText(input.title, MAX_TITLE_CHARS, 'Staged review'),
  };
};

module.exports = { normalizeStagedReview };
