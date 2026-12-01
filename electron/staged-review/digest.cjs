// @ts-check

const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

/**
 * @typedef {import('./blocks.cjs').StagedUnit} StagedUnit
 */

/** @param {{start: number; end: number} | undefined} range */
const formatRange = (range) =>
  range ? (range.start === range.end ? `${range.start}` : `${range.start}-${range.end}`) : '';

/**
 * One digest entry per unit: alias, kind, location, and the full patch.
 *
 * @param {StagedUnit} unit
 * @param {string} alias
 */
const formatUnit = (unit, alias) => {
  const location = [
    unit.oldRange ? `old ${formatRange(unit.oldRange)}` : '',
    unit.newRange ? `new ${formatRange(unit.newRange)}` : '',
  ]
    .filter(Boolean)
    .join(', ');
  const heading = `### ${alias} · ${unit.kind} · ${unit.path}${location ? ` (${location})` : ''} · +${unit.added} -${unit.deleted}`;
  /** @type {Array<string>} */
  const lines = [heading];
  if (unit.oldPath) {
    lines.push(`Renamed from: ${unit.oldPath}`);
  }
  if (unit.kind === 'move' && unit.moveFrom) {
    lines.push(
      `Moved from: ${unit.moveFrom.path} lines ${formatRange(unit.moveFrom.range)} (similarity ${Math.round((unit.similarity ?? 0) * 100)}%)`,
    );
    lines.push('Changes between the removed and added halves:');
    lines.push('```diff', unit.innerPatch || '(identical)', '```');
    return lines.join('\n');
  }
  if (unit.summary) {
    lines.push(unit.summary);
  }
  if (unit.patch && unit.kind === 'block') {
    lines.push('```diff', unit.patch, '```');
  }
  return lines.join('\n');
};

/**
 * Write the digest and the PR description to a private temporary directory
 * the agent reads with its read-only tools.
 *
 * @param {ReadonlyArray<StagedUnit>} units
 * @param {ReadonlyMap<string, string>} aliasById
 * @param {{title?: string; body?: string} | null} description
 */
const writeDigest = async (units, aliasById, description) => {
  const directory = await mkdtemp(join(tmpdir(), 'codiff-staged-'));
  const digest = [
    '# Staged review digest',
    '',
    `${units.length} units. Every unit id below must be assigned to exactly one stage.`,
    '',
    ...units.map((unit) => formatUnit(unit, aliasById.get(unit.id) ?? unit.id)),
    '',
  ].join('\n\n');
  const digestPath = join(directory, 'digest.md');
  await writeFile(digestPath, digest, 'utf8');

  const descriptionText = [
    `# ${description?.title?.trim() || '(no title)'}`,
    '',
    description?.body?.trim() || '(no description)',
    '',
  ].join('\n');
  const descriptionPath = join(directory, 'description.md');
  await writeFile(descriptionPath, descriptionText, 'utf8');

  return { descriptionPath, digestChars: digest.length, digestPath, directory };
};

/** @param {string} directory */
const removeDigest = (directory) => rm(directory, { force: true, recursive: true });

module.exports = { formatRange, removeDigest, writeDigest };
