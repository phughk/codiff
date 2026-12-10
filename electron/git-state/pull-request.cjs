// @ts-check

const { spawn } = require('node:child_process');
const { homedir } = require('node:os');
const { join } = require('node:path');
const { findExecutableOnPath, isExecutableFile } = require('../agent-shared.cjs');
const { getCommandEnvironment } = require('../login-shell-environment.cjs');
const {
  IMAGE_FILE_LIMIT,
  bufferToImageRevision,
  createSummary,
  formatBytes,
  getFingerprint,
  getImageMimeType,
  git,
  gitOrEmpty,
  summarizeContent,
  validateRepositoryPath,
} = require('./common.cjs');
const { readGitFiles } = require('./git-files.cjs');
const { parseReviewUrl } = require('../review-source.cjs');

/**
 * @typedef {import('../../core/types.ts').ChangedFile} ChangedFile
 * @typedef {import('../../core/types.ts').DiffImageContentResult} DiffImageContentResult
 * @typedef {import('../../core/types.ts').PullRequestReviewComment} PullRequestReviewComment
 * @typedef {import('../../core/types.ts').RepositoryState} RepositoryState
 * @typedef {import('../../core/types.ts').ReviewSource} ReviewSource
 * @typedef {import('../../core/types.ts').PendingPullRequestCommentRequest} PendingPullRequestCommentRequest
 * @typedef {import('../../core/types.ts').SetPullRequestFileViewedRequest} SetPullRequestFileViewedRequest
 * @typedef {import('../../core/types.ts').SubmitPullRequestCommentRequest} SubmitPullRequestCommentRequest
 * @typedef {import('../../core/types.ts').SubmitPullRequestReviewRequest} SubmitPullRequestReviewRequest
 * @typedef {{owner: string; repo: string}} GitHubRepositoryReference
 * @typedef {{name: string; url: string}} LocalGitRemote
 * @typedef {{full_name?: string; name?: string; owner?: {login?: string}; private?: boolean}} GitHubRepositoryMetadata
 * @typedef {{number: number; owner: string; repo: string; url: string}} PullRequestReference
 * @typedef {{direction: 'fetch' | 'push'; name: string; owner: string; repo: string}} GitHubRemote
 * @typedef {{filename: string; patch?: string; previous_filename?: string; status: string}} GitHubPullRequestFile
 * @typedef {{base?: {ref?: string; repo?: GitHubRepositoryMetadata | null; sha?: string}; body?: string | null; body_html?: string | null; head?: {ref?: string; repo?: GitHubRepositoryMetadata | null; sha?: string}; node_id?: string; title?: string; user?: {avatar_url?: string; html_url?: string; login?: string}}} GitHubPullRequestMetadata
 * @typedef {{author?: {avatar_url?: string}; commit?: {author?: {date?: string; email?: string; name?: string}; message?: string}; parents?: ReadonlyArray<{sha?: string}>; sha?: string}} GitHubCommit
 * @typedef {{[key: string]: any}} GitHubReviewComment
 * @typedef {{comments?: {nodes?: ReadonlyArray<{[key: string]: any} | null>} | null; diffSide?: string; isResolved?: boolean; startDiffSide?: string}} GitHubReviewThread
 */

const GH_NOT_FOUND_CODE = 'GH_NOT_FOUND';
const GH_NOT_FOUND_MESSAGE =
  'GitHub support requires gh. Install gh, authenticate it, and verify `gh --version` works in Terminal. Codiff searches PATH, ~/.local/bin/gh, /opt/homebrew/bin/gh, and /usr/local/bin/gh. If gh is installed somewhere else, quit Codiff, then launch it with `CODIFF_GH_PATH=/absolute/path/to/gh codiff`.';

/** @param {string} [detail] */
const createGhNotFoundError = (detail) =>
  Object.assign(new Error(detail ? `${GH_NOT_FOUND_MESSAGE} ${detail}` : GH_NOT_FOUND_MESSAGE), {
    code: GH_NOT_FOUND_CODE,
  });

/**
 * A Dock or Spotlight launch gives the app a minimal PATH that omits the
 * directories Homebrew and manual installs use, and later `codiff` invocations
 * hand their arguments to that first process rather than replacing it, so `gh`
 * has to be located the same way the other CLIs Codiff shells out to are.
 */
const getGhCommand = () => {
  const ghPath = process.env.CODIFF_GH_PATH?.trim();
  if (ghPath) {
    if (isExecutableFile(ghPath)) {
      return ghPath;
    }

    throw createGhNotFoundError(
      `CODIFF_GH_PATH is set to ${JSON.stringify(ghPath)}, but that file is not executable.`,
    );
  }

  const pathCommand = findExecutableOnPath('gh');
  if (pathCommand) {
    return pathCommand;
  }

  for (const path of [
    join(homedir(), '.local/bin/gh'),
    '/opt/homebrew/bin/gh',
    '/usr/local/bin/gh',
  ]) {
    if (isExecutableFile(path)) {
      return path;
    }
  }

  throw createGhNotFoundError();
};

/** @param {string} value @returns {PullRequestReference} */
const parseGitHubPullRequestUrl = (value) => {
  const parsed = parseReviewUrl(value);
  if (!parsed) {
    throw new Error('Codiff expected a GitHub pull request URL.');
  }

  if (parsed.provider !== 'github') {
    throw new Error('Codiff only supports GitHub pull request URLs.');
  }

  return {
    number: parsed.number,
    owner: parsed.owner,
    repo: parsed.repo,
    url: parsed.url,
  };
};

/** @param {string} value @returns {GitHubRepositoryReference | null} */
const parseGitHubRemoteUrl = (value) => {
  const trimmed = value.trim();
  const sshMatch = trimmed.match(/^(?:git|org-\d+)@github\.com:([^/]+)\/(.+?)(?:\.git)?$/i);
  if (sshMatch) {
    return {
      owner: sshMatch[1],
      repo: sshMatch[2].replace(/\.git$/i, ''),
    };
  }

  try {
    const url = new URL(trimmed);
    if (url.hostname.toLowerCase() !== 'github.com') {
      return null;
    }

    const match = url.pathname.match(/^\/([^/]+)\/(.+?)(?:\.git)?$/);
    return match
      ? {
          owner: match[1],
          repo: match[2].replace(/\.git$/i, ''),
        }
      : null;
  } catch {
    return null;
  }
};

/** @param {string} value @returns {GitHubRepositoryReference | null} */
const parseRemoteRepositoryPath = (value) => {
  const trimmed = value.trim();
  const sshMatch = trimmed.match(/^(?:[^@\s/:]+@)?[^/\s:]+:([^/]+)\/(.+?)(?:\.git)?$/);
  if (sshMatch) {
    return {
      owner: sshMatch[1],
      repo: sshMatch[2].replace(/\.git$/i, ''),
    };
  }

  try {
    const url = new URL(trimmed);
    if (!['git:', 'http:', 'https:', 'ssh:'].includes(url.protocol)) {
      return null;
    }

    const match = url.pathname.match(/^\/([^/]+)\/(.+?)(?:\.git)?\/?$/);
    return match
      ? {
          owner: match[1],
          repo: match[2].replace(/\.git$/i, '').replace(/\/$/, ''),
        }
      : null;
  } catch {
    return null;
  }
};

/** @param {string} repoRoot @returns {Promise<Array<LocalGitRemote>>} */
const readLocalGitRemotes = async (repoRoot) => {
  const names = (await gitOrEmpty(repoRoot, ['remote']))
    .split('\n')
    .map((name) => name.trim())
    .filter(Boolean);
  const remotes = await Promise.all(
    names.map(async (name) => {
      // Read the configured URL instead of `git remote -v`, which applies
      // `insteadOf` rewrites and can hide the original github.com host.
      const url = (await gitOrEmpty(repoRoot, ['config', '--get', `remote.${name}.url`]))
        .split('\n')[0]
        .trim();
      return url ? { name, url } : null;
    }),
  );
  return remotes.filter((remote) => remote != null);
};

/** @param {LocalGitRemote} remote */
const getRemotePriority = (remote) => (remote.name === 'origin' ? 0 : 1);

/**
 * Let Git resolve SSH aliases, credential helpers, and URL rewrites, then make
 * sure the candidate remote exposes this exact GitHub pull request head.
 *
 * @param {string} repoRoot
 * @param {LocalGitRemote} remote
 * @param {PullRequestReference} pullRequest
 * @param {string} expectedHeadSha
 */
const remoteHasPullRequestHead = async (repoRoot, remote, pullRequest, expectedHeadSha) => {
  const headRef = `refs/pull/${pullRequest.number}/head`;
  const output = await gitOrEmpty(repoRoot, ['ls-remote', '--refs', remote.name, headRef]);
  return output.split('\n').some((line) => {
    const [sha, ref] = line.trim().split(/\s+/);
    return ref === headRef && sha?.toLowerCase() === expectedHeadSha.toLowerCase();
  });
};

/** @param {string} repoRoot @param {PullRequestReference} pullRequest @param {string | undefined} expectedHeadSha @returns {Promise<GitHubRemote>} */
const selectPullRequestRemote = async (repoRoot, pullRequest, expectedHeadSha) => {
  const remotes = (await readLocalGitRemotes(repoRoot)).sort(
    (left, right) => getRemotePriority(left) - getRemotePriority(right),
  );
  const remote = remotes
    .map((remote) => ({ remote, repository: parseGitHubRemoteUrl(remote.url) }))
    .filter(
      ({ repository }) =>
        repository?.owner.toLowerCase() === pullRequest.owner.toLowerCase() &&
        repository.repo.toLowerCase() === pullRequest.repo.toLowerCase(),
    )[0]?.remote;

  if (remote) {
    return {
      direction: 'fetch',
      name: remote.name,
      owner: pullRequest.owner,
      repo: pullRequest.repo,
    };
  }

  if (expectedHeadSha) {
    const candidates = remotes.filter(({ url }) => {
      const repository = parseRemoteRepositoryPath(url);
      return (
        repository?.owner.toLowerCase() === pullRequest.owner.toLowerCase() &&
        repository.repo.toLowerCase() === pullRequest.repo.toLowerCase()
      );
    });

    for (const candidate of candidates) {
      if (await remoteHasPullRequestHead(repoRoot, candidate, pullRequest, expectedHeadSha)) {
        return {
          direction: 'fetch',
          name: candidate.name,
          owner: pullRequest.owner,
          repo: pullRequest.repo,
        };
      }
    }
  }

  throw new Error(
    `Pull request ${pullRequest.owner}/${pullRequest.repo} does not match a GitHub remote in this repository.`,
  );
};

/** @param {PullRequestReference} pullRequest @param {GitHubPullRequestMetadata} metadata */
const createPullRequestHistoryFetchRefspecs = (pullRequest, metadata) => [
  `+refs/pull/${pullRequest.number}/head:refs/codiff/pull-requests/${pullRequest.number}/head`,
  ...(metadata.base?.ref
    ? [`+refs/heads/${metadata.base.ref}:refs/codiff/pull-requests/${pullRequest.number}/base`]
    : []),
];

/** @param {string} repoRoot @param {GitHubRemote} remote @param {PullRequestReference} pullRequest @param {GitHubPullRequestMetadata} metadata */
const fetchPullRequestHistoryRefs = (repoRoot, remote, pullRequest, metadata) =>
  git(repoRoot, [
    'fetch',
    '--no-tags',
    remote.name,
    ...createPullRequestHistoryFetchRefspecs(pullRequest, metadata),
  ]);

/**
 * Runs `gh api` and reports how it exited. Callers decide which exit codes are
 * failures because a missing file is a valid answer for content lookups.
 *
 * @param {string} repoRoot
 * @param {ReadonlyArray<string>} args
 * @param {unknown} [input]
 * @returns {Promise<{code: number | null; stderr: string; stdout: Buffer}>}
 */
const runGhApi = async (repoRoot, args, input) => {
  const environment = await getCommandEnvironment();
  return new Promise((resolve, reject) => {
    const child = spawn(getGhCommand(), ['api', ...args], {
      cwd: repoRoot,
      env: environment,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    /** @type {Array<Buffer>} */
    const stdout = [];
    /** @type {Array<Buffer>} */
    const stderr = [];

    child.stdout.on('data', (chunk) => stdout.push(chunk));
    child.stderr.on('data', (chunk) => stderr.push(chunk));
    child.on('error', (error) => reject(error.code === 'ENOENT' ? createGhNotFoundError() : error));
    child.on('close', (code) =>
      resolve({
        code,
        stderr: Buffer.concat(stderr).toString('utf8'),
        stdout: Buffer.concat(stdout),
      }),
    );

    child.stdin.end(input == null ? undefined : JSON.stringify(input));
  });
};

/**
 * @param {string} repoRoot
 * @param {ReadonlyArray<string>} args
 * @param {unknown} [input]
 * @returns {Promise<string>}
 */
const ghApi = async (repoRoot, args, input) => {
  const { code, stderr, stdout } = await runGhApi(repoRoot, args, input);
  if (code === 0) {
    return stdout.toString('utf8');
  }

  throw new Error(stderr.trim() || `gh api exited with code ${code}.`);
};

/**
 * @param {string} repoRoot
 * @param {string} query
 * @param {Record<string, unknown>} variables
 */
const ghGraphql = async (repoRoot, query, variables) => {
  const response = JSON.parse(
    await ghApi(repoRoot, ['graphql', '--input', '-'], { query, variables }),
  );
  if (Array.isArray(response?.errors) && response.errors.length > 0) {
    throw new Error(
      response.errors.map((/** @type {{message?: string}} */ error) => error.message).join('\n'),
    );
  }
  return response?.data;
};

/**
 * @param {string} repoRoot
 * @param {ReadonlyArray<string>} args
 * @returns {Promise<Buffer | undefined>}
 */
const ghApiBuffer = async (repoRoot, args) => {
  const { code, stderr, stdout } = await runGhApi(repoRoot, args);
  if (code === 0) {
    return stdout;
  }

  if (code === 1 && /not found|404/i.test(stderr)) {
    return undefined;
  }

  throw new Error(stderr.trim() || `gh api exited with code ${code}.`);
};

/** @param {string} repoRoot @param {PullRequestReference} pullRequest @returns {Promise<GitHubPullRequestMetadata>} */
const readPullRequestMetadata = async (repoRoot, pullRequest) =>
  JSON.parse(
    await ghApi(repoRoot, [
      '-H',
      'Accept: application/vnd.github.full+json',
      `repos/${pullRequest.owner}/${pullRequest.repo}/pulls/${pullRequest.number}`,
    ]),
  );

const DESCRIPTION_IMAGE_LIMIT = 20;
const DESCRIPTION_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const DESCRIPTION_IMAGE_TIMEOUT_MS = 15_000;
const GITHUB_ASSET_ID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const MARKDOWN_IMAGE_SOURCE_PATTERN = /!\[[^\]\n]*\]\(([^)\s]+)/g;
const HTML_IMAGE_SOURCE_PATTERN = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

/** @param {string} value */
const decodeHtmlAttribute = (value) =>
  value
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');

/** @param {string} markdown @returns {Array<string>} */
const collectMarkdownImageSources = (markdown) => [
  ...new Set([
    ...[...markdown.matchAll(MARKDOWN_IMAGE_SOURCE_PATTERN)].map((match) => match[1]),
    ...[...markdown.matchAll(HTML_IMAGE_SOURCE_PATTERN)].map((match) => match[1] ?? match[2]),
  ]),
];

/**
 * Attachments uploaded to GitHub live behind `github.com/user-attachments`
 * (or the older `github.com/<owner>/<repo>/assets`), which only load for a
 * signed-in browser session on private repositories.
 *
 * @param {string} source
 */
const isGitHubAttachmentSource = (source) => {
  try {
    const url = new URL(source);
    return (
      url.hostname === 'github.com' &&
      /\/assets\//.test(url.pathname) &&
      GITHUB_ASSET_ID_PATTERN.test(url.pathname)
    );
  } catch {
    return false;
  }
};

/** @param {string} url @returns {Promise<string | null>} */
const downloadImageAsDataUrl = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(DESCRIPTION_IMAGE_TIMEOUT_MS) });
  const contentType = response.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
  if (!response.ok || !contentType.startsWith('image/')) {
    return null;
  }
  const length = Number(response.headers.get('content-length'));
  if (length > DESCRIPTION_IMAGE_MAX_BYTES) {
    return null;
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  return bytes.length > DESCRIPTION_IMAGE_MAX_BYTES
    ? null
    : `data:${contentType};base64,${bytes.toString('base64')}`;
};

/**
 * Resolves attachment images in a private pull request's description to data
 * URLs. GitHub's rendered description signs each attachment URL for a few
 * minutes, so the images are downloaded right away instead of handing the
 * expiring URLs to the renderer.
 *
 * @param {string} repoRoot
 * @param {PullRequestReference} pullRequest
 * @param {GitHubPullRequestMetadata} metadata
 * @returns {Promise<Record<string, string> | undefined>}
 */
const readPullRequestDescriptionImages = async (repoRoot, pullRequest, metadata) => {
  const body = metadata.body ?? '';
  if (!body || metadata.base?.repo?.private === false) {
    return undefined;
  }
  const sources = collectMarkdownImageSources(body)
    .filter(isGitHubAttachmentSource)
    .slice(0, DESCRIPTION_IMAGE_LIMIT);
  if (sources.length === 0) {
    return undefined;
  }
  try {
    /** @type {{body_html?: string}} */
    const rendered = JSON.parse(
      await ghApi(repoRoot, [
        '-H',
        'Accept: application/vnd.github.html+json',
        `repos/${pullRequest.owner}/${pullRequest.repo}/pulls/${pullRequest.number}`,
      ]),
    );
    const signedSources = [...(rendered.body_html ?? '').matchAll(HTML_IMAGE_SOURCE_PATTERN)].map(
      (match) => decodeHtmlAttribute(match[1] ?? match[2] ?? ''),
    );
    const entries = await Promise.all(
      sources.map(async (source) => {
        const assetId = GITHUB_ASSET_ID_PATTERN.exec(source)?.[0]?.toLowerCase();
        const signedSource = assetId
          ? signedSources.find((candidate) => candidate.toLowerCase().includes(assetId))
          : undefined;
        if (!signedSource) {
          return null;
        }
        const dataUrl = await downloadImageAsDataUrl(signedSource).catch(() => null);
        return dataUrl ? /** @type {const} */ ([source, dataUrl]) : null;
      }),
    );
    const images = Object.fromEntries(entries.filter((entry) => entry != null));
    return Object.keys(images).length > 0 ? images : undefined;
  } catch {
    return undefined;
  }
};

/** @param {string} repoRoot @param {PullRequestReference} pullRequest @returns {Promise<Array<GitHubPullRequestFile>>} */
const readPullRequestFiles = async (repoRoot, pullRequest) => {
  const pages = JSON.parse(
    await ghApi(repoRoot, [
      '--paginate',
      '--slurp',
      `repos/${pullRequest.owner}/${pullRequest.repo}/pulls/${pullRequest.number}/files?per_page=100`,
    ]),
  );
  return pages.flat();
};

const VIEWED_FILES_QUERY = `query($owner: String!, $repo: String!, $number: Int!, $cursor: String) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      headRefOid
      files(first: 100, after: $cursor) {
        nodes { path viewerViewedState }
        pageInfo { endCursor hasNextPage }
      }
    }
  }
}`;

/** @param {string} repoRoot @param {PullRequestReference} pullRequest */
const readPullRequestViewedFiles = async (repoRoot, pullRequest) => {
  const paths = new Set();
  /** @type {string | undefined} */
  let cursor;
  /** @type {string | undefined} */
  let headSha;
  do {
    const response = JSON.parse(
      await ghApi(repoRoot, [
        'graphql',
        '-f',
        `query=${VIEWED_FILES_QUERY}`,
        '-f',
        `owner=${pullRequest.owner}`,
        '-f',
        `repo=${pullRequest.repo}`,
        '-F',
        `number=${pullRequest.number}`,
        ...(cursor ? ['-f', `cursor=${cursor}`] : []),
      ]),
    );
    const result = response?.data?.repository?.pullRequest;
    if (response.errors?.length || !Array.isArray(result?.files?.nodes) || !result.headRefOid) {
      throw new Error('GitHub did not return file viewed states.');
    }
    if (headSha && headSha !== result.headRefOid) {
      throw new Error('The pull request changed while loading file viewed states.');
    }
    headSha = result.headRefOid;
    for (const file of result.files.nodes) {
      if (file?.viewerViewedState === 'VIEWED' && typeof file.path === 'string') {
        paths.add(file.path);
      }
    }
    const pageInfo = result.files.pageInfo;
    if (pageInfo?.hasNextPage && (!pageInfo.endCursor || pageInfo.endCursor === cursor)) {
      throw new Error('GitHub did not return the next page of file viewed states.');
    }
    cursor = pageInfo?.hasNextPage ? pageInfo.endCursor : undefined;
  } while (cursor);
  return { headSha, paths };
};

/** @param {string} path */
const encodeGitHubContentPath = (path) => path.split('/').map(encodeURIComponent).join('/');

/** @param {GitHubRepositoryMetadata | null | undefined} repository */
const normalizeGitHubRepositoryReference = (repository) => {
  const owner = repository?.owner?.login;
  const repo = repository?.name;
  if (owner && repo) {
    return { owner, repo };
  }

  const [fullNameOwner, fullNameRepo] = repository?.full_name?.split('/') ?? [];
  return fullNameOwner && fullNameRepo
    ? {
        owner: fullNameOwner,
        repo: fullNameRepo,
      }
    : null;
};

/** @param {PullRequestReference} pullRequest @param {GitHubPullRequestMetadata} metadata */
const getPullRequestHeadImageSource = (pullRequest, metadata) => {
  const repository = normalizeGitHubRepositoryReference(metadata.head?.repo);
  return {
    owner: repository?.owner ?? pullRequest.owner,
    ref: repository
      ? (metadata.head?.sha ?? metadata.head?.ref ?? 'HEAD')
      : `refs/pull/${pullRequest.number}/head`,
    repo: repository?.repo ?? pullRequest.repo,
  };
};

/**
 * @param {string} repoRoot
 * @param {GitHubRepositoryReference} repository
 * @param {string} ref
 * @param {string} path
 */
const readGitHubImageFile = async (repoRoot, repository, ref, path) => {
  if (!getImageMimeType(path)) {
    throw new Error('Unsupported image file type.');
  }

  const buffer = await ghApiBuffer(repoRoot, [
    '-H',
    'Accept: application/vnd.github.raw',
    `repos/${repository.owner}/${repository.repo}/contents/${encodeGitHubContentPath(
      path,
    )}?ref=${encodeURIComponent(ref)}`,
  ]);

  if (!buffer) {
    return undefined;
  }

  if (buffer.length > IMAGE_FILE_LIMIT) {
    throw new Error(`Image is ${formatBytes(buffer.length)}, so Codiff skipped rendering it.`);
  }

  return bufferToImageRevision(path, buffer);
};

// GitHub refuses the whole-PR diff once it passes 20,000 diff lines, which
// counts context and header lines, so PRs well under that in additions plus
// deletions can still hit it.
const DIFF_TOO_LARGE_PATTERN = /diff exceeded the maximum number of|HTTP 406/i;

/**
 * The pull request's unified diff from GitHub, or `null` when GitHub will not
 * serve it because it is too large; callers then build patches another way.
 *
 * @param {string} repoRoot
 * @param {PullRequestReference} pullRequest
 * @returns {Promise<string | null>}
 */
const readPullRequestDiff = async (repoRoot, pullRequest) => {
  try {
    return await ghApi(repoRoot, [
      '-H',
      'Accept: application/vnd.github.v3.diff',
      `repos/${pullRequest.owner}/${pullRequest.repo}/pulls/${pullRequest.number}`,
    ]);
  } catch (error) {
    if (error instanceof Error && DIFF_TOO_LARGE_PATTERN.test(error.message)) {
      return null;
    }
    throw error;
  }
};

/** @param {unknown} side */
const fromGitHubReviewSide = (side) => (side === 'LEFT' ? 'deletions' : 'additions');
/** @param {unknown} side */
const isGitHubReviewSide = (side) => side === 'LEFT' || side === 'RIGHT';

/** @param {...unknown} values */
const firstNumber = (...values) => values.find((value) => typeof value === 'number');

/** @param {GitHubReviewComment} comment */
const normalizeGitHubReviewComment = (comment) => {
  const lineNumber = firstNumber(comment.line, comment.original_line);
  if (lineNumber == null || !comment.path || !comment.body) {
    return null;
  }

  const side = fromGitHubReviewSide(comment.side);
  const startLineNumber = firstNumber(comment.start_line, comment.original_start_line);
  const startSide = isGitHubReviewSide(comment.start_side)
    ? fromGitHubReviewSide(comment.start_side)
    : undefined;
  const hasRange =
    startLineNumber != null && (startLineNumber !== lineNumber || (startSide ?? side) !== side);

  return {
    author: {
      avatarUrl: comment.user?.avatar_url,
      login: comment.user?.login || 'GitHub user',
      url: comment.user?.html_url,
    },
    body: comment.body,
    filePath: comment.path,
    id: `github:${comment.id}`,
    ...(typeof comment.line !== 'number' ? { isOutdated: true } : {}),
    lineNumber,
    side,
    ...(hasRange ? { startLineNumber } : {}),
    ...(hasRange && startSide != null && startSide !== side ? { startSide } : {}),
    submittedAt: comment.created_at,
    url: comment.html_url,
  };
};

/** @param {ReadonlyArray<GitHubReviewThread>} threads @returns {Set<number>} */
const collectResolvedReviewCommentIds = (threads) => {
  /** @type {Set<number>} */
  const ids = new Set();
  for (const thread of threads) {
    if (!thread?.isResolved) {
      continue;
    }
    for (const comment of thread.comments?.nodes ?? []) {
      if (typeof comment?.databaseId === 'number') {
        ids.add(comment.databaseId);
      }
    }
  }
  return ids;
};

/** @param {ReadonlyArray<GitHubReviewComment>} comments @param {ReadonlySet<number>} resolvedCommentIds */
const selectUnresolvedReviewComments = (comments, resolvedCommentIds) =>
  comments
    .filter((comment) => !resolvedCommentIds.has(comment.id))
    .map(normalizeGitHubReviewComment)
    .filter(Boolean);

// Review threads carry the resolved state Codiff hides threads by, and the
// viewer's pending comments, which only GraphQL returns with their lines and
// sides. GitHub only shows pending comments to their author.
const REVIEW_THREADS_QUERY = `query($owner: String!, $repo: String!, $number: Int!, $cursor: String) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $cursor) {
        nodes {
          comments(first: 100) {
            nodes {
              author {
                avatarUrl
                login
                url
              }
              body
              createdAt
              databaseId
              id
              line
              originalLine
              originalStartLine
              path
              startLine
              state
              url
            }
          }
          diffSide
          isResolved
          startDiffSide
        }
        pageInfo {
          endCursor
          hasNextPage
        }
      }
    }
  }
}`;

/** @param {string} repoRoot @param {PullRequestReference} pullRequest @returns {Promise<Array<GitHubReviewThread>>} */
const readReviewThreads = async (repoRoot, pullRequest) => {
  /** @type {Array<GitHubReviewThread>} */
  const threads = [];
  /** @type {string | undefined} */
  let cursor;
  let hasNextPage = true;
  while (hasNextPage) {
    const response = JSON.parse(
      await ghApi(repoRoot, [
        'graphql',
        '-f',
        `query=${REVIEW_THREADS_QUERY}`,
        '-f',
        `owner=${pullRequest.owner}`,
        '-f',
        `repo=${pullRequest.repo}`,
        '-F',
        `number=${pullRequest.number}`,
        ...(cursor ? ['-f', `cursor=${cursor}`] : []),
      ]),
    );
    const reviewThreads = response?.data?.repository?.pullRequest?.reviewThreads;
    if (!reviewThreads) {
      break;
    }
    if (Array.isArray(reviewThreads.nodes)) {
      threads.push(...reviewThreads.nodes);
    }
    cursor = reviewThreads.pageInfo?.endCursor ?? undefined;
    hasNextPage = Boolean(reviewThreads.pageInfo?.hasNextPage && cursor);
  }
  return threads;
};

/**
 * The viewer's pending comments in the REST shape the rest of Codiff
 * normalizes, plus their GraphQL node ids.
 *
 * @param {ReadonlyArray<GitHubReviewThread>} threads
 * @returns {Array<GitHubReviewComment>}
 */
const collectPendingReviewComments = (threads) =>
  threads.flatMap((thread) =>
    (thread?.comments?.nodes ?? []).flatMap((node) =>
      node?.state === 'PENDING' && typeof node.databaseId === 'number'
        ? [
            {
              body: node.body,
              created_at: node.createdAt,
              html_url: node.url,
              id: node.databaseId,
              line: node.line,
              node_id: node.id,
              original_line: node.originalLine,
              original_start_line: node.originalStartLine,
              path: node.path,
              side: thread.diffSide,
              start_line: node.startLine,
              start_side: thread.startDiffSide,
              user: {
                avatar_url: node.author?.avatarUrl,
                html_url: node.author?.url,
                login: node.author?.login,
              },
            },
          ]
        : [],
    ),
  );

/**
 * The viewer's own pending review. GitHub only lists a pending review to its
 * author, so the first one is always the viewer's.
 *
 * @param {string} repoRoot
 * @param {PullRequestReference} pullRequest
 * @returns {Promise<{id: number; node_id: string} | null>}
 */
const findPendingPullRequestReview = async (repoRoot, pullRequest) => {
  const pages = JSON.parse(
    await ghApi(repoRoot, [
      '--paginate',
      '--slurp',
      `repos/${pullRequest.owner}/${pullRequest.repo}/pulls/${pullRequest.number}/reviews?per_page=100`,
    ]),
  );
  return (
    (Array.isArray(pages) ? pages.flat() : []).find((review) => review?.state === 'PENDING') ?? null
  );
};

/** @param {GitHubReviewComment} comment */
const normalizePendingGitHubReviewComment = (comment) => {
  const normalized = normalizeGitHubReviewComment(comment);
  if (!normalized) {
    return null;
  }
  // Pending comments are anchored to the head they were written against and
  // are never outdated from the viewer's point of view.
  // Only the viewer sees their pending review, so its comments are theirs to
  // edit or delete.
  const { isOutdated: _isOutdated, ...rest } = normalized;
  return { ...rest, canDelete: true, canEdit: true, isPending: true };
};

/** @param {string} repoRoot @param {PullRequestReference} pullRequest */
const readPullRequestComments = async (repoRoot, pullRequest) => {
  const [pages, threads] = await Promise.all([
    ghApi(repoRoot, [
      '--paginate',
      '--slurp',
      `repos/${pullRequest.owner}/${pullRequest.repo}/pulls/${pullRequest.number}/comments?per_page=100`,
    ]).then((output) => JSON.parse(output)),
    readReviewThreads(repoRoot, pullRequest).catch(() => []),
  ]);
  const pendingComments = collectPendingReviewComments(threads)
    .map(normalizePendingGitHubReviewComment)
    .filter(Boolean);
  const pendingIds = new Set(pendingComments.map((comment) => comment?.id));
  return [
    ...selectUnresolvedReviewComments(
      pages.flat(),
      collectResolvedReviewCommentIds(threads),
    ).filter((comment) => !pendingIds.has(comment?.id)),
    ...pendingComments,
  ];
};

/** @param {string} repoRoot @param {PullRequestReference} pullRequest @returns {Promise<Array<GitHubCommit>>} */
const readPullRequestCommits = async (repoRoot, pullRequest) => {
  const pages = JSON.parse(
    await ghApi(repoRoot, [
      '--paginate',
      '--slurp',
      `repos/${pullRequest.owner}/${pullRequest.repo}/pulls/${pullRequest.number}/commits?per_page=100`,
    ]),
  );
  return pages.flat();
};

/** @param {string} repoRoot @param {PullRequestReference} pullRequest @param {string} sha @param {number} limit @returns {Promise<Array<GitHubCommit>>} */
const readRepositoryCommits = async (repoRoot, pullRequest, sha, limit) => {
  /** @type {Array<GitHubCommit>} */
  const commits = [];
  for (let page = 1; commits.length < limit; page += 1) {
    const pageCommits = JSON.parse(
      await ghApi(repoRoot, [
        `repos/${pullRequest.owner}/${pullRequest.repo}/commits?sha=${encodeURIComponent(
          sha,
        )}&per_page=${Math.min(limit - commits.length, 100)}&page=${page}`,
      ]),
    );
    if (!Array.isArray(pageCommits) || pageCommits.length === 0) {
      break;
    }
    commits.push(...pageCommits);
  }
  return commits;
};

/** @param {GitHubCommit} commit @param {'base' | 'pull-request'} [scope] */
const normalizeGitHubCommit = (commit, scope) => {
  const ref = commit.sha;
  const committedAt = Date.parse(commit.commit?.author?.date || '');
  const message = commit.commit?.message || '';
  if (!ref || !message || !Number.isFinite(committedAt)) {
    return null;
  }

  return {
    author: commit.commit?.author?.name || '',
    committedAt,
    gravatarUrl: commit.author?.avatar_url,
    parents: commit.parents?.map((parent) => parent.sha).filter(Boolean) || [],
    ref,
    ...(scope ? { scope } : {}),
    subject: message.split('\n')[0],
  };
};

/** @param {GitHubCommit} commit */
const normalizeGitHubPullRequestCommit = (commit) => normalizeGitHubCommit(commit, 'pull-request');

/** @param {string} launchPath @param {Extract<ReviewSource, {type: 'pull-request'}>} source @param {number} [limit] */
const listPullRequestHistory = async (launchPath, source, limit = 200) => {
  const repoRoot = (await git(launchPath, ['rev-parse', '--show-toplevel'])).trim();
  const pullRequest = parseGitHubPullRequestUrl(source.url);
  const [metadata, commits] = await Promise.all([
    readPullRequestMetadata(repoRoot, pullRequest),
    readPullRequestCommits(repoRoot, pullRequest),
  ]);
  const remote = await selectPullRequestRemote(repoRoot, pullRequest, metadata.head?.sha);
  await fetchPullRequestHistoryRefs(repoRoot, remote, pullRequest, metadata);
  const baseCommits = metadata.base?.sha
    ? await readRepositoryCommits(repoRoot, pullRequest, metadata.base.sha, limit)
    : [];
  return {
    entries: [
      ...commits.map(normalizeGitHubPullRequestCommit).filter(Boolean).reverse(),
      ...baseCommits.map((commit) => normalizeGitHubCommit(commit, 'base')).filter(Boolean),
    ],
    root: repoRoot,
  };
};

/** @param {string} diff @returns {Map<string, string>} */
const splitPullRequestDiff = (diff) => {
  const chunks = diff
    .split(/(?=^diff --git )/m)
    .map((chunk) => chunk.trimEnd())
    .filter((chunk) => chunk.startsWith('diff --git '));
  const map = new Map();

  for (const chunk of chunks) {
    const newPath = chunk.match(/^\+\+\+\s+b\/(.+)$/m)?.[1];
    const oldPath = chunk.match(/^---\s+a\/(.+)$/m)?.[1];
    const renamePath = chunk.match(/^rename to (.+)$/m)?.[1];
    const path = newPath && newPath !== '/dev/null' ? newPath : renamePath || oldPath;
    if (path) {
      map.set(path, `${chunk}\n`);
    }
  }

  return map;
};

/** @param {string} path */
const quotePatchPath = (path) => path.replace(/\\/g, '\\\\').replace(/\n/g, '\\n');

/** @param {GitHubPullRequestFile} file */
const createPatchFromPullRequestFile = (file) => {
  if (!file.patch) {
    return '';
  }

  const oldPath = file.previous_filename || file.filename;
  const header = [
    `diff --git a/${quotePatchPath(oldPath)} b/${quotePatchPath(file.filename)}`,
    file.status === 'added' ? '--- /dev/null' : `--- a/${quotePatchPath(oldPath)}`,
    file.status === 'removed' ? '+++ /dev/null' : `+++ b/${quotePatchPath(file.filename)}`,
  ];

  return `${header.join('\n')}\n${file.patch}\n`;
};

/** @param {string} status @returns {GitFileStatus} */
const normalizePullRequestFileStatus = (status) =>
  status === 'added'
    ? 'added'
    : status === 'removed'
      ? 'deleted'
      : status === 'renamed'
        ? 'renamed'
        : 'modified';

const signedAssetSourcePattern =
  /<(?:img|video)\b[^>]*?\ssrc="(https:\/\/private-user-images\.githubusercontent\.com\/[^"]+)"/gi;
const signedAssetIdPattern =
  /\/\d+-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.[a-z0-9]+$/i;

// GitHub only signs private attachment URLs in the rendered HTML. Map each attachment id to
// its signed URL so the renderer can load it without changing the Markdown that gets edited.
/** @param {string | null | undefined} bodyHtml */
const readSignedAssetUrls = (bodyHtml) => {
  /** @type {Record<string, string>} */
  const assetUrls = {};
  for (const match of bodyHtml?.matchAll(signedAssetSourcePattern) ?? []) {
    const url = match[1].replaceAll('&amp;', '&');
    const parsed = URL.parse(url);
    if (parsed?.origin !== 'https://private-user-images.githubusercontent.com') {
      continue;
    }
    const id = signedAssetIdPattern.exec(parsed.pathname)?.[1];
    if (id) {
      assetUrls[id.toLowerCase()] = url;
    }
  }
  return assetUrls;
};

/** @param {PullRequestReference} pullRequest @param {GitHubPullRequestMetadata} metadata @returns {Extract<ReviewSource, {type: 'pull-request'}>} */
const createPullRequestSource = (pullRequest, metadata) => {
  const description = metadata.body?.replace(/^(?:[ \t]*\r?\n)+/, '').trimEnd();
  return {
    ...(metadata.user?.login
      ? {
          author: {
            avatarUrl: metadata.user.avatar_url,
            login: metadata.user.login,
            url: metadata.user.html_url,
          },
        }
      : {}),
    ...(description ? { description } : {}),
    headSha: metadata.head?.sha,
    host: 'github.com',
    number: pullRequest.number,
    owner: pullRequest.owner,
    projectPath: `${pullRequest.owner}/${pullRequest.repo}`,
    provider: 'github',
    repo: pullRequest.repo,
    title: metadata.title,
    type: 'pull-request',
    url: pullRequest.url,
  };
};

/**
 * Make sure the pull request head and base branch are available as local refs
 * and resolve the two commits to diff against. GitHub computes the pull request
 * diff against the merge base of the base branch and the head, so mirror that to
 * keep line numbers and changes aligned with the GitHub review.
 *
 * Returns `null` when the full file contents cannot be resolved, in which case
 * callers fall back to the GitHub-provided patch (which cannot expand
 * unmodified context).
 *
 * @param {string} repoRoot
 * @param {PullRequestReference} pullRequest
 * @param {GitHubPullRequestMetadata} metadata
 * @param {GitHubRemote} [selectedRemote]
 * @returns {Promise<{base: string; head: string} | null>}
 */
const resolvePullRequestContentRefs = async (repoRoot, pullRequest, metadata, selectedRemote) => {
  if (!metadata.base?.ref) {
    return null;
  }

  const headRef = `refs/codiff/pull-requests/${pullRequest.number}/head`;
  const baseRef = `refs/codiff/pull-requests/${pullRequest.number}/base`;
  const headSha = metadata.head?.sha;
  const baseSha = metadata.base?.sha;
  const localHead = (
    await gitOrEmpty(repoRoot, ['rev-parse', '--verify', '--quiet', headRef])
  ).trim();
  const localBase = (
    await gitOrEmpty(repoRoot, ['rev-parse', '--verify', '--quiet', baseRef])
  ).trim();

  // Refetch when a ref is missing or has moved -- including when the base branch
  // advanced or the pull request was retargeted (localBase !== base sha) -- so
  // the merge base is always resolved against the current base and head rather
  // than stale contents.
  if (
    localBase === '' ||
    localHead === '' ||
    (headSha != null && localHead !== headSha) ||
    (baseSha != null && localBase !== baseSha)
  ) {
    try {
      const remote =
        selectedRemote ??
        (await selectPullRequestRemote(repoRoot, pullRequest, metadata.head?.sha));
      await fetchPullRequestHistoryRefs(repoRoot, remote, pullRequest, metadata);
    } catch {
      return null;
    }
  }

  const mergeBase = (await gitOrEmpty(repoRoot, ['merge-base', baseRef, headRef])).trim();
  return mergeBase ? { base: mergeBase, head: headRef } : null;
};

/**
 * git/GitHub emit `Binary files a/x and b/x differ` as a diff metadata line.
 * Anchor to the start of a line so the same text appearing inside a patch's
 * added/removed/context lines (which are prefixed with `+`/`-`/space) does not
 * misclassify a text file as binary.
 */
const BINARY_DIFF_MARKER = /^Binary files .* differ/m;

/**
 * Build a diff section for a pull request file. When the full base and head
 * contents are available the section carries `oldFile`/`newFile` so Codiff
 * renders a recomputed diff with expandable unmodified context (matching commits
 * and the working tree). Otherwise it falls back to the GitHub patch.
 *
 * @param {PullRequestReference} pullRequest
 * @param {GitHubPullRequestFile} file
 * @param {string} patch
 * @param {import('./common.cjs').FileContentResult} [oldFile]
 * @param {import('./common.cjs').FileContentResult} [newFile]
 * @returns {import('../../core/types.ts').DiffSection}
 */
const createPullRequestSection = (pullRequest, file, patch, oldFile, newFile) => {
  const id = `${file.filename}:pull-request:${pullRequest.number}`;
  const patchBinary = !patch || BINARY_DIFF_MARKER.test(patch);
  // Expandable context can only be rendered when both sides' contents are present.
  const attemptedContent = oldFile != null && newFile != null;

  if (attemptedContent && !patchBinary) {
    const summary = summarizeContent(oldFile, newFile);
    const status = normalizePullRequestFileStatus(file.status);
    const oldContents = oldFile.file?.contents ?? '';
    const newContents = newFile.file?.contents ?? '';
    // A modification that reads empty on both sides means the content failed to
    // load; keep the patch instead of rendering it as an empty (no-op) diff.
    const contentMissing =
      (status === 'modified' || status === 'renamed') && oldContents === '' && newContents === '';

    if (!summary.binary && summary.loadState === 'ready' && !contentMissing) {
      return {
        binary: false,
        id,
        kind: 'pull-request',
        loadState: 'ready',
        newFile: newFile.file,
        oldFile: oldFile.file,
        patch,
      };
    }
  }

  // Pull request contents are loaded up front, so a file that falls back to its
  // patch (binary, oversized, or refs unavailable) cannot be loaded on demand.
  return {
    binary: patchBinary,
    id,
    kind: 'pull-request',
    loadState: patchBinary ? 'binary' : 'ready',
    patch,
    summary: createSummary(
      patchBinary ? 'Binary file changed.' : 'Showing the pull request patch for this file.',
      { canLoad: false },
    ),
  };
};

/**
 * The tree `sinceCommit` would have if it were based on `currentBase`, built
 * with `git merge-tree` so nothing in the worktree changes. Diffing it against
 * the head leaves only the pull request's own changes: whatever arrived by
 * merging (or rebasing onto) the base branch is in both trees. Paths that
 * conflict in that merge are returned separately.
 *
 * @param {string} repoRoot
 * @param {string} sinceCommit
 * @param {string} currentBase
 * @returns {Promise<{conflictPaths: Array<string>; tree: string} | null>} `null` when merge-tree is unavailable.
 */
const readTreeRebasedOnBase = async (repoRoot, sinceCommit, currentBase) => {
  const alreadyBased = await git(repoRoot, [
    'merge-base',
    '--is-ancestor',
    currentBase,
    sinceCommit,
  ]).then(
    () => true,
    () => false,
  );
  if (alreadyBased) {
    return { conflictPaths: [], tree: `${sinceCommit}^{tree}` };
  }

  /** @type {string} */
  let output;
  try {
    output = await git(repoRoot, [
      'merge-tree',
      '--write-tree',
      '--name-only',
      '--no-messages',
      sinceCommit,
      currentBase,
    ]);
  } catch (error) {
    // Exit status 1 means the merge has conflicts; the output still names the
    // tree (with conflict markers) and the conflicted paths.
    const failure = /** @type {{code?: number; stdout?: string}} */ (error);
    if (failure.code !== 1 || typeof failure.stdout !== 'string' || !failure.stdout.trim()) {
      return null;
    }
    output = failure.stdout;
  }
  const [tree = '', ...conflictPaths] = output.split('\n').filter(Boolean);
  return tree ? { conflictPaths: [...new Set(conflictPaths)], tree } : null;
};

/** @param {string} status @returns {GitHubPullRequestFile['status']} */
const gitStatusToPullRequestStatus = (status) =>
  status.startsWith('A')
    ? 'added'
    : status.startsWith('D')
      ? 'removed'
      : status.startsWith('R')
        ? 'renamed'
        : 'modified';

/**
 * The pull request's own changes after `sinceRef`, compared locally. The head
 * and base come from the refs Codiff fetches for the pull request.
 *
 * @param {string} repoRoot
 * @param {PullRequestReference} pullRequest
 * @param {GitHubPullRequestMetadata} metadata
 * @param {LocalGitRemote | null} remote
 * @param {string} sinceRef
 * @returns {Promise<{conflictPaths: Array<string>; files: Array<ChangedFile>; sinceCommit: string}>}
 */
const readPullRequestFilesSince = async (repoRoot, pullRequest, metadata, remote, sinceRef) => {
  const contentRefs = await resolvePullRequestContentRefs(repoRoot, pullRequest, metadata, remote);
  if (!contentRefs) {
    throw new Error(
      `Codiff could not fetch PR #${pullRequest.number} locally, which it needs to show the changes since a commit.`,
    );
  }
  const sinceCommit = (
    await gitOrEmpty(repoRoot, ['rev-parse', '--verify', '--quiet', `${sinceRef}^{commit}`])
  ).trim();
  if (!sinceCommit) {
    throw new Error(`Commit ${sinceRef} is not available in this repository.`);
  }

  const head = contentRefs.head;
  const rebased = await readTreeRebasedOnBase(repoRoot, sinceCommit, contentRefs.base);
  // Without merge-tree, fall back to a plain comparison that may include base changes.
  const oldTree = rebased?.tree ?? sinceCommit;
  const conflictPaths = rebased ? rebased.conflictPaths : [];
  const conflictSet = new Set(conflictPaths);

  const [nameStatus, diff] = await Promise.all([
    git(repoRoot, ['diff', '--name-status', '-z', '--find-renames', oldTree, head]),
    git(repoRoot, ['diff', '--patch', '--no-ext-diff', '--find-renames', oldTree, head]),
  ]);
  const diffByPath = splitPullRequestDiff(diff);
  const fields = nameStatus.split('\0').filter(Boolean);
  /** @type {Array<GitHubPullRequestFile>} */
  const changed = [];
  for (let index = 0; index < fields.length;) {
    const status = fields[index] ?? '';
    const renamed = status.startsWith('R') || status.startsWith('C');
    const previous = renamed ? fields[index + 1] : undefined;
    const filename = fields[index + (renamed ? 2 : 1)] ?? '';
    index += renamed ? 3 : 2;
    changed.push({
      filename,
      ...(status.startsWith('R') && previous ? { previous_filename: previous } : {}),
      status: gitStatusToPullRequestStatus(status),
    });
  }

  // A conflicted file's rebuilt old side holds conflict markers, so compare it
  // with the commit itself instead and flag that base changes may show.
  const conflictPatches = new Map(
    await Promise.all(
      [...conflictSet].map(
        async (path) =>
          /** @type {const} */ ([
            path,
            await gitOrEmpty(repoRoot, [
              'diff',
              '--patch',
              '--no-ext-diff',
              sinceCommit,
              head,
              '--',
              path,
            ]),
          ]),
      ),
    ),
  );
  const oldPathFor = (/** @type {GitHubPullRequestFile} */ file) =>
    file.previous_filename || file.filename;
  const cleanFiles = changed.filter((file) => !conflictSet.has(file.filename));
  const conflictFiles = changed.filter((file) => conflictSet.has(file.filename));
  const [oldFiles, conflictOldFiles, newFiles] = await Promise.all([
    readGitFiles(repoRoot, oldTree, cleanFiles.map(oldPathFor), { refScopedEmptyCacheKey: true }),
    readGitFiles(repoRoot, sinceCommit, conflictFiles.map(oldPathFor), {
      refScopedEmptyCacheKey: true,
    }),
    readGitFiles(
      repoRoot,
      head,
      changed.map((file) => file.filename),
      { refScopedEmptyCacheKey: true },
    ),
  ]);

  const files = changed
    .map((file) => {
      const conflicted = conflictSet.has(file.filename);
      const patch =
        (conflicted ? conflictPatches.get(file.filename) : diffByPath.get(file.filename)) || '';
      const binary = BINARY_DIFF_MARKER.test(patch);
      const oldFile = binary
        ? null
        : (conflicted ? conflictOldFiles : oldFiles).get(oldPathFor(file));
      const newFile = binary ? null : newFiles.get(file.filename);
      const section = createPullRequestSection(pullRequest, file, patch, oldFile, newFile);
      return {
        fingerprint: getFingerprint(
          [
            metadata.head?.sha || '',
            sinceCommit,
            file.status,
            file.previous_filename || '',
            file.filename,
            section.loadState || 'ready',
            patch,
          ].join('\n'),
        ),
        oldPath: file.previous_filename,
        path: file.filename,
        sections: [section],
        status: normalizePullRequestFileStatus(file.status),
      };
    })
    .filter((file) => file.sections[0]?.patch || file.status === 'renamed')
    .sort((left, right) => left.path.localeCompare(right.path));

  return { conflictPaths, files, sinceCommit };
};

/** @param {string} launchPath @param {Extract<ReviewSource, {type: 'pull-request'}>} source @returns {Promise<RepositoryState>} */
const readPullRequestState = async (launchPath, source) => {
  const repoRoot = (await git(launchPath, ['rev-parse', '--show-toplevel'])).trim();
  const pullRequest = parseGitHubPullRequestUrl(source.url);

  if (source.sinceRef) {
    const [metadata, reviewComments] = await Promise.all([
      readPullRequestMetadata(repoRoot, pullRequest),
      readPullRequestComments(repoRoot, pullRequest),
    ]);
    const descriptionImages = readPullRequestDescriptionImages(repoRoot, pullRequest, metadata);
    const remote = await selectPullRequestRemote(repoRoot, pullRequest, metadata.head?.sha);
    const since = await readPullRequestFilesSince(
      repoRoot,
      pullRequest,
      metadata,
      remote,
      source.sinceRef,
    );
    const pathSet = new Set(since.files.map((file) => file.path));
    const resolvedDescriptionImages = await descriptionImages;
    return {
      ...(resolvedDescriptionImages ? { descriptionImages: resolvedDescriptionImages } : {}),
      files: since.files,
      generatedAt: Date.now(),
      launchPath,
      // Only comments on files in this narrower diff can be placed.
      reviewComments: reviewComments.filter((comment) => pathSet.has(comment.filePath)),
      root: repoRoot,
      source: {
        ...createPullRequestSource(pullRequest, metadata),
        ...(since.conflictPaths.length > 0 ? { sinceConflictPaths: since.conflictPaths } : {}),
        sinceRef: since.sinceCommit,
      },
    };
  }

  const [metadata, apiFiles, diff, reviewComments, viewedFiles] = await Promise.all([
    readPullRequestMetadata(repoRoot, pullRequest),
    readPullRequestFiles(repoRoot, pullRequest),
    readPullRequestDiff(repoRoot, pullRequest),
    readPullRequestComments(repoRoot, pullRequest),
    // Viewing a PR must still work when GitHub's optional progress lookup fails.
    readPullRequestViewedFiles(repoRoot, pullRequest).catch(() => undefined),
  ]);
  const descriptionImages = readPullRequestDescriptionImages(repoRoot, pullRequest, metadata);
  const remote = await selectPullRequestRemote(repoRoot, pullRequest, metadata.head?.sha);
  // Load every file's base and head contents up front from the local refs, so
  // each diff renders in its final collapsed layout immediately and never shifts
  // as expandable context becomes available. Files larger than the eager limit
  // stay patch-only.
  const contentRefs = await resolvePullRequestContentRefs(
    repoRoot,
    pullRequest,
    metadata,
    remote,
  ).catch(() => null);
  // When GitHub will not serve the whole diff, compute it from the fetched refs;
  // without them each file falls back to the patch the files API returned.
  const diffByPath = splitPullRequestDiff(
    diff ??
      (contentRefs
        ? await gitOrEmpty(repoRoot, [
            'diff',
            '--patch',
            '--no-ext-diff',
            '--find-renames',
            contentRefs.base,
            contentRefs.head,
          ])
        : ''),
  );
  const reviewFiles = [...apiFiles].map((file) => {
    const patch = diffByPath.get(file.filename) || createPatchFromPullRequestFile(file);
    return {
      file,
      oldPath: file.previous_filename || file.filename,
      patch,
    };
  });
  const contentFiles = reviewFiles.filter(({ patch }) => !BINARY_DIFF_MARKER.test(patch));
  const [oldFiles, newFiles] = contentRefs
    ? await Promise.all([
        readGitFiles(
          repoRoot,
          contentRefs.base,
          contentFiles.map(({ oldPath }) => oldPath),
          { refScopedEmptyCacheKey: true },
        ),
        readGitFiles(
          repoRoot,
          contentRefs.head,
          contentFiles.map(({ file }) => file.filename),
          { refScopedEmptyCacheKey: true },
        ),
      ])
    : [new Map(), new Map()];

  /** @type {Array<ChangedFile>} */
  const files = reviewFiles
    .map(({ file, oldPath, patch }) => {
      const oldFile = contentRefs && !BINARY_DIFF_MARKER.test(patch) ? oldFiles.get(oldPath) : null;
      const newFile =
        contentRefs && !BINARY_DIFF_MARKER.test(patch) ? newFiles.get(file.filename) : null;
      const section = createPullRequestSection(pullRequest, file, patch, oldFile, newFile);

      return {
        fingerprint: getFingerprint(
          [
            metadata.head?.sha || '',
            file.status,
            file.previous_filename || '',
            file.filename,
            section.loadState || 'ready',
            section.oldFile?.cacheKey || '',
            section.newFile?.cacheKey || '',
            patch,
          ].join('\n'),
        ),
        oldPath: file.previous_filename,
        path: file.filename,
        sections: [section],
        status: normalizePullRequestFileStatus(file.status),
      };
    })
    .sort((left, right) => left.path.localeCompare(right.path));
  const resolvedDescriptionImages = await descriptionImages;

  const descriptionAssetUrls = readSignedAssetUrls(metadata.body_html);
  return {
    ...(resolvedDescriptionImages ? { descriptionImages: resolvedDescriptionImages } : {}),
    ...(Object.keys(descriptionAssetUrls).length > 0 ? { descriptionAssetUrls } : {}),
    files,
    generatedAt: Date.now(),
    launchPath,
    reviewComments,
    root: repoRoot,
    source: createPullRequestSource(pullRequest, metadata),
    ...(viewedFiles && viewedFiles.headSha === metadata.head?.sha
      ? {
          viewedFiles: Object.fromEntries(
            files
              .filter((file) => viewedFiles.paths.has(file.path))
              .map((file) => [file.path, file.fingerprint]),
          ),
        }
      : {}),
  };
};

/**
 * @param {string} launchPath
 * @param {Extract<ReviewSource, {type: 'pull-request'}>} source
 * @param {string} requestedPath
 * @returns {Promise<DiffImageContentResult>}
 */
const readPullRequestImageContent = async (launchPath, source, requestedPath) => {
  try {
    const repoRoot = (await git(launchPath, ['rev-parse', '--show-toplevel'])).trim();
    const path = validateRepositoryPath(requestedPath);
    const pullRequest = parseGitHubPullRequestUrl(source.url);

    const [metadata, files] = await Promise.all([
      readPullRequestMetadata(repoRoot, pullRequest),
      readPullRequestFiles(repoRoot, pullRequest),
    ]);
    await selectPullRequestRemote(repoRoot, pullRequest, metadata.head?.sha);
    const file = files.find((candidate) => candidate.filename === path);
    if (!file) {
      throw new Error('File is not part of this pull request.');
    }

    const headImageSource = getPullRequestHeadImageSource(pullRequest, metadata);
    const [oldImage, newImage] = await Promise.all([
      metadata.base?.sha
        ? readGitHubImageFile(
            repoRoot,
            pullRequest,
            metadata.base.sha,
            file.previous_filename || file.filename,
          )
        : undefined,
      readGitHubImageFile(repoRoot, headImageSource, headImageSource.ref, file.filename),
    ]);

    if (!oldImage && !newImage) {
      return {
        reason: 'Codiff could not load either side of this image.',
        status: 'unavailable',
      };
    }

    return {
      ...(newImage ? { newImage } : {}),
      ...(oldImage ? { oldImage } : {}),
      status: 'ready',
    };
  } catch (error) {
    return {
      reason: error instanceof Error ? error.message : 'Codiff could not load this image.',
      status: 'unavailable',
    };
  }
};

/** @param {PullRequestReviewComment['side']} side */
const toGitHubReviewSide = (side) => (side === 'deletions' ? 'LEFT' : 'RIGHT');

/** @param {PullRequestReviewComment} comment */
const normalizePullRequestComment = (comment) => {
  /** @type {{body: string; line: number; path: string; side: string; start_line?: number; start_side?: string}} */
  const payload = {
    body: comment.body,
    line: comment.lineNumber,
    path: comment.filePath,
    side: toGitHubReviewSide(comment.side),
  };
  const startSide = comment.startSide ?? comment.side;
  if (
    typeof comment.startLineNumber === 'number' &&
    comment.startLineNumber !== comment.lineNumber
  ) {
    payload.start_line = comment.startLineNumber;
    payload.start_side = toGitHubReviewSide(startSide);
  }
  return payload;
};

const PENDING_REVIEW_COMMENT_ERROR =
  'You already have a pending GitHub review on this pull request. Use "Add to review" to add this comment to it, or submit or discard the review, then retry. Your comment draft is still here.';

/** @param {unknown} error */
const isGitHubValidationError = (error) =>
  error instanceof Error && /(?:validation failed|http 422)/i.test(error.message);

/** @param {string} repoRoot @param {PullRequestReference} pullRequest */
const hasPendingPullRequestReview = async (repoRoot, pullRequest) =>
  (await findPendingPullRequestReview(repoRoot, pullRequest)) != null;

const ADD_PENDING_REVIEW_THREAD_MUTATION = `mutation($input: AddPullRequestReviewThreadInput!) {
  addPullRequestReviewThread(input: $input) {
    thread {
      comments(last: 1) {
        nodes {
          author {
            avatarUrl
            login
            url
          }
          body
          createdAt
          databaseId
          url
        }
      }
    }
  }
}`;

/**
 * @param {string} repoRoot
 * @param {PullRequestReference} pullRequest
 * @param {string | undefined} headSha
 * @returns {Promise<{id: number; node_id: string}>}
 */
const findOrCreatePendingPullRequestReview = async (repoRoot, pullRequest, headSha) => {
  const existing = await findPendingPullRequestReview(repoRoot, pullRequest);
  if (existing) {
    return existing;
  }
  // A review created without an `event` stays pending until it is submitted.
  return JSON.parse(
    await ghApi(
      repoRoot,
      [
        '-X',
        'POST',
        `repos/${pullRequest.owner}/${pullRequest.repo}/pulls/${pullRequest.number}/reviews`,
        '--input',
        '-',
      ],
      headSha ? { commit_id: headSha } : {},
    ),
  );
};

/** @param {string} reviewNodeId @param {PullRequestReviewComment} comment */
const createPendingReviewThreadInput = (reviewNodeId, comment) => {
  const payload = normalizePullRequestComment(comment);
  return {
    body: payload.body,
    line: payload.line,
    path: payload.path,
    pullRequestReviewId: reviewNodeId,
    side: payload.side,
    ...(payload.start_line != null
      ? { startLine: payload.start_line, startSide: payload.start_side }
      : {}),
  };
};

/**
 * @param {string} repoRoot
 * @param {string} reviewNodeId
 * @param {PullRequestReviewComment} comment
 */
const addPendingReviewThread = async (repoRoot, reviewNodeId, comment) => {
  const data = await ghGraphql(repoRoot, ADD_PENDING_REVIEW_THREAD_MUTATION, {
    input: createPendingReviewThreadInput(reviewNodeId, comment),
  });
  return data?.addPullRequestReviewThread?.thread?.comments?.nodes?.[0] ?? null;
};

/** @param {string} launchPath @param {SubmitPullRequestCommentRequest} request */
const addPendingPullRequestComment = async (launchPath, request) => {
  const repoRoot = (await git(launchPath, ['rev-parse', '--show-toplevel'])).trim();
  const pullRequest = parseGitHubPullRequestUrl(request.source.url);
  const metadata = await readPullRequestMetadata(repoRoot, pullRequest);
  await selectPullRequestRemote(repoRoot, pullRequest, metadata.head?.sha);
  const review = await findOrCreatePendingPullRequestReview(
    repoRoot,
    pullRequest,
    metadata.head?.sha,
  );
  const node = await addPendingReviewThread(repoRoot, review.node_id, request.comment);
  if (typeof node?.databaseId !== 'number') {
    throw new Error('GitHub accepted the comment but did not return comment metadata.');
  }
  // The mutation only echoes the comment itself, so the line anchor is the one
  // Codiff sent.
  return {
    ...request.comment,
    author: {
      avatarUrl: node.author?.avatarUrl,
      login: node.author?.login || 'GitHub user',
      url: node.author?.url,
    },
    body: node.body || request.comment.body,
    canDelete: true,
    canEdit: true,
    id: `github:${node.databaseId}`,
    isPending: true,
    submittedAt: node.createdAt,
    url: node.url,
  };
};

const UPDATE_PENDING_REVIEW_COMMENT_MUTATION = `mutation($input: UpdatePullRequestReviewCommentInput!) {
  updatePullRequestReviewComment(input: $input) {
    pullRequestReviewComment {
      body
    }
  }
}`;

const DELETE_PENDING_REVIEW_COMMENT_MUTATION = `mutation($input: DeletePullRequestReviewCommentInput!) {
  deletePullRequestReviewComment(input: $input) {
    clientMutationId
  }
}`;

/**
 * The GraphQL node id of a comment in the viewer's pending review, since Codiff
 * only keeps the database id.
 *
 * @param {string} launchPath
 * @param {PendingPullRequestCommentRequest} request
 */
const resolvePendingReviewComment = async (launchPath, request) => {
  const repoRoot = (await git(launchPath, ['rev-parse', '--show-toplevel'])).trim();
  const pullRequest = parseGitHubPullRequestUrl(request.source.url);
  const databaseId = Number(request.commentId.replace(/^github:/, ''));
  const comment = collectPendingReviewComments(await readReviewThreads(repoRoot, pullRequest)).find(
    (candidate) => candidate.id === databaseId,
  );
  if (typeof comment?.node_id !== 'string') {
    throw new Error(
      'This comment is no longer part of your pending review. Reload the pull request and try again.',
    );
  }
  return { nodeId: comment.node_id, repoRoot };
};

/**
 * @param {string} launchPath
 * @param {PendingPullRequestCommentRequest & {body: string}} request
 */
const updatePendingPullRequestComment = async (launchPath, request) => {
  const body = request.body.trim();
  if (!body) {
    throw new Error('A comment needs a body.');
  }
  const { nodeId, repoRoot } = await resolvePendingReviewComment(launchPath, request);
  const data = await ghGraphql(repoRoot, UPDATE_PENDING_REVIEW_COMMENT_MUTATION, {
    input: { body, pullRequestReviewCommentId: nodeId },
  });
  return { body: data?.updatePullRequestReviewComment?.pullRequestReviewComment?.body || body };
};

/** @param {string} launchPath @param {PendingPullRequestCommentRequest} request */
const deletePendingPullRequestComment = async (launchPath, request) => {
  const { nodeId, repoRoot } = await resolvePendingReviewComment(launchPath, request);
  await ghGraphql(repoRoot, DELETE_PENDING_REVIEW_COMMENT_MUTATION, { input: { id: nodeId } });
};

/** @param {string} launchPath @param {SubmitPullRequestCommentRequest} request */
const submitPullRequestComment = async (launchPath, request) => {
  if (request.pending) {
    return addPendingPullRequestComment(launchPath, request);
  }
  const repoRoot = (await git(launchPath, ['rev-parse', '--show-toplevel'])).trim();
  const pullRequest = parseGitHubPullRequestUrl(request.source.url);
  const metadata = await readPullRequestMetadata(repoRoot, pullRequest);
  await selectPullRequestRemote(repoRoot, pullRequest, metadata.head?.sha);
  const payload = {
    ...normalizePullRequestComment(request.comment),
    commit_id: metadata.head?.sha,
  };

  const rawComment = await ghApi(
    repoRoot,
    [
      '-X',
      'POST',
      `repos/${pullRequest.owner}/${pullRequest.repo}/pulls/${pullRequest.number}/comments`,
      '--input',
      '-',
    ],
    payload,
  ).catch(async (error) => {
    if (isGitHubValidationError(error)) {
      const hasPendingReview = await hasPendingPullRequestReview(repoRoot, pullRequest).catch(
        () => false,
      );
      if (hasPendingReview) {
        throw new Error(PENDING_REVIEW_COMMENT_ERROR);
      }
    }
    throw error;
  });
  const comment = normalizeGitHubReviewComment(JSON.parse(rawComment));
  if (!comment) {
    throw new Error('GitHub accepted the comment but did not return line metadata.');
  }
  return comment;
};

/** @param {string} launchPath @param {SubmitPullRequestReviewRequest} request */
const submitPullRequestReview = async (launchPath, request) => {
  const repoRoot = (await git(launchPath, ['rev-parse', '--show-toplevel'])).trim();
  const pullRequest = parseGitHubPullRequestUrl(request.source.url);
  const metadata = await readPullRequestMetadata(repoRoot, pullRequest);
  await selectPullRequestRemote(repoRoot, pullRequest, metadata.head?.sha);

  // GitHub allows one pending review per viewer, and creating another one
  // fails, so a review that is already pending is completed and submitted.
  const pendingReview = await findPendingPullRequestReview(repoRoot, pullRequest);
  if (pendingReview) {
    for (const comment of request.comments) {
      await addPendingReviewThread(repoRoot, pendingReview.node_id, comment);
    }
    await ghApi(
      repoRoot,
      [
        '-X',
        'POST',
        `repos/${pullRequest.owner}/${pullRequest.repo}/pulls/${pullRequest.number}/reviews/${pendingReview.id}/events`,
        '--input',
        '-',
      ],
      createPendingPullRequestReviewEventPayload(request),
    );
    return;
  }

  await ghApi(
    repoRoot,
    [
      '-X',
      'POST',
      `repos/${pullRequest.owner}/${pullRequest.repo}/pulls/${pullRequest.number}/reviews`,
      '--input',
      '-',
    ],
    createPullRequestReviewPayload(request),
  );
};

/**
 * The pending review already holds comments, so unlike a new review a comment
 * review needs no body of its own.
 *
 * @param {SubmitPullRequestReviewRequest} request
 */
const createPendingPullRequestReviewEventPayload = (request) => {
  const body = request.body?.trim() || '';
  return { ...(body ? { body } : {}), event: request.event };
};

/** @param {string} launchPath @param {SetPullRequestFileViewedRequest} request */
const setPullRequestFileViewed = async (launchPath, request) => {
  const repoRoot = (await git(launchPath, ['rev-parse', '--show-toplevel'])).trim();
  const pullRequest = parseGitHubPullRequestUrl(request.source.url);
  validateRepositoryPath(request.path);
  if (typeof request.viewed !== 'boolean') {
    throw new Error('Expected a boolean file viewed state.');
  }
  const metadata = await readPullRequestMetadata(repoRoot, pullRequest);
  await selectPullRequestRemote(repoRoot, pullRequest, metadata.head?.sha);
  if (!metadata.node_id) {
    throw new Error('GitHub did not return the pull request ID.');
  }
  if (request.viewed && request.source.headSha && request.source.headSha !== metadata.head?.sha) {
    throw new Error('The pull request has new changes. Refresh before marking files as Viewed.');
  }
  const mutation = request.viewed ? 'markFileAsViewed' : 'unmarkFileAsViewed';
  const inputType = request.viewed ? 'MarkFileAsViewedInput' : 'UnmarkFileAsViewedInput';
  const response = JSON.parse(
    await ghApi(repoRoot, ['graphql', '--input', '-'], {
      query: `mutation($input: ${inputType}!) { ${mutation}(input: $input) { clientMutationId } }`,
      variables: { input: { path: request.path, pullRequestId: metadata.node_id } },
    }),
  );
  if (response.errors?.length || !response.data?.[mutation]) {
    throw new Error(response.errors?.[0]?.message || 'GitHub did not save the file viewed state.');
  }
};

/** @param {SubmitPullRequestReviewRequest} request */
const createPullRequestReviewPayload = (request) => {
  const body = request.body?.trim() || '';
  if (request.event === 'COMMENT' && request.comments.length === 0 && !body) {
    throw new Error('A comment review requires an inline comment or a review comment.');
  }

  return {
    body:
      body ||
      (request.event === 'REQUEST_CHANGES' && request.comments.length === 0
        ? 'Requesting changes.'
        : ''),
    comments: request.comments.map(normalizePullRequestComment),
    event: request.event,
  };
};

module.exports = {
  GH_NOT_FOUND_CODE,
  PENDING_REVIEW_COMMENT_ERROR,
  collectPendingReviewComments,
  collectResolvedReviewCommentIds,
  createPatchFromPullRequestFile,
  createPendingPullRequestReviewEventPayload,
  createPendingReviewThreadInput,
  createPullRequestHistoryFetchRefspecs,
  createPullRequestSection,
  createPullRequestSource,
  deletePendingPullRequestComment,
  getGhCommand,
  getPullRequestHeadImageSource,
  ghApi,
  listPullRequestHistory,
  normalizeGitHubCommit,
  normalizeGitHubPullRequestCommit,
  normalizeGitHubReviewComment,
  normalizePendingGitHubReviewComment,
  normalizePullRequestComment,
  parseGitHubPullRequestUrl,
  readPullRequestDescriptionImages,
  readPullRequestImageContent,
  readPullRequestState,
  readTreeRebasedOnBase,
  readPullRequestViewedFiles,
  resolvePullRequestContentRefs,
  selectPullRequestRemote,
  selectUnresolvedReviewComments,
  setPullRequestFileViewed,
  submitPullRequestComment,
  submitPullRequestReview,
  updatePendingPullRequestComment,
};
