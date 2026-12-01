// @ts-check

/** Stage kinds the agent may use. `unassigned` is reserved for Codiff. */
const STAGE_KINDS = Object.freeze(['refactor', 'core', 'wiring', 'tests', 'other']);

/**
 * Strict structured-output schema for a staged review response. Every key is
 * required (Codex strict mode); empty arrays stand in for "none".
 */
const stagedReviewResponseSchema = {
  additionalProperties: false,
  properties: {
    focus: { type: 'string' },
    stages: {
      items: {
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          kind: { enum: [...STAGE_KINDS], type: 'string' },
          notes: {
            items: {
              additionalProperties: false,
              properties: {
                body: { type: 'string' },
                unitId: { type: 'string' },
              },
              required: ['unitId', 'body'],
              type: 'object',
            },
            type: 'array',
          },
          sharedConcerns: {
            items: {
              additionalProperties: false,
              properties: {
                alsoStageId: { type: 'string' },
                body: { type: 'string' },
                unitId: { type: 'string' },
              },
              required: ['unitId', 'alsoStageId', 'body'],
              type: 'object',
            },
            type: 'array',
          },
          summary: { type: 'string' },
          title: { type: 'string' },
          unitIds: { items: { type: 'string' }, type: 'array' },
        },
        required: ['id', 'title', 'kind', 'summary', 'unitIds', 'notes', 'sharedConcerns'],
        type: 'object',
      },
      type: 'array',
    },
    title: { type: 'string' },
  },
  required: ['title', 'focus', 'stages'],
  type: 'object',
};

module.exports = { STAGE_KINDS, stagedReviewResponseSchema };
