# Codiff

<p align="center">
  <img alt="Codiff icon" src="./web/src/assets/icon.webp" width="76" height="76" />
</p>

<p align="center">
  Codiff is a beautiful, minimal, local diff viewer for reviewing Git changes and committing them.
</p>

<p align="center">
  <img alt="Codiff walkthrough in light mode" width="48%" src="./web/src/assets/codiff-light.webp" />
  <img alt="Codiff walkthrough in dark mode" width="48%" src="./web/src/assets/codiff-dark.webp" />
</p>

## Why Codiff

- **Fast Local Reviews:** Review and commit changes in any Git repository.
- **LLM Walkthroughs:** Run `codiff -w` to generate an optimized commit walkthrough. Each stop says in one line why the change is needed, how it was handled before, and how it works after.
- **Inline Review Comments:** Comment directly on GitHub pull requests and GitLab merge requests, add comments to your pending GitHub review to publish them together, or copy review comments as Markdown for follow-ups.
- **Ask the Agent:** Press **Ask** on a review note for an explanation, then reply under the answer to keep the conversation going. The agent can investigate beyond the diff by reading and searching a read-only checkout of the reviewed head (a temporary worktree for pull requests), so it can answer questions about callers, surrounding code, and history. The answer comes first, with its investigation steps collapsed underneath. Click **Ask** in the top bar to ask about the whole change rather than one line, such as design, risk, or what else the change affects.
- **Optional Agent Review:** Click **Review** in the top bar to have your agent review the diff and leave inline comments tagged by severity. Edit, post, or delete each one; running it again replaces the comments you have not edited.
- **Lightweight Definition Navigation:** Mod/Ctrl-click an identifier to find likely local definitions without starting a language server.

## Download

Install with Homebrew:

```bash
brew install --cask nkzw-tech/tap/codiff
```

Download the latest Codiff app from [GitHub Releases](https://github.com/nkzw-tech/codiff/releases).

After installing the app, run `Codiff > Install Terminal Helper` to make the `codiff` command available in your shell.

## Command Line

```bash
codiff
```

Run it from any Git repository, or pass a path:

```bash
codiff /path/to/repository
```

Review a specific commit:

```bash
codiff a1b2c3d
```

Review the current branch against a target branch:

```bash
codiff main
```

Review a GitHub pull request or GitLab merge request using the current repository remote:

```bash
codiff pr 75
codiff pr owner:my-feature-branch
codiff mr 23
```

Branch lookup uses `gh` and selects an open GitHub pull request. Include `owner:` for pull
requests from forks.

To re-review a GitHub pull request after new pushes, open **History** and click **Since** on the
last commit you reviewed. Codiff shows only the pull request's own changes after that commit:
changes that came in by merging or rebasing onto the base branch are left out, by comparing the head
with that commit rebuilt on the current base. Files where that base merge conflicts are listed under
the ⚠ next to the pull request label, since their diff may include base branch changes.

Full GitHub and GitLab review URLs are also supported. GitLab hosts and nested project paths are
derived from the URL or local Git remote and authenticated through `glab`; Codiff does not require
instance-specific configuration.

In the desktop app, use **PRs** or **MRs** next to **History** to browse the current repository's
reviews. The sidebar starts with open requests, including drafts, sorted by most recently updated.
Select a request to open its review while keeping the list in view.

Start with an LLM-generated narrative walkthrough. When generating a walkthrough without an
explicit target, Codiff uses local changes when present and falls back to `HEAD` when the working
tree is clean:

```bash
codiff -w
codiff -w a1b2c3d
```

When walkthrough sharing is available for your Git identity, generate and upload the same
walkthrough without opening Codiff. The same default applies to generated walkthroughs, and the
command prints the final URL:

```bash
codiff --share
codiff --share HEAD
```

Show all available options:

```bash
codiff --help
```

Codiff prints its own shell completions for bash, fish and zsh. They complete every flag, the
values those flags accept, the `pr`, `mr` and `update` keywords, and Git branches, tags and recent
commit hashes for the ref argument, including either side of a `base..head` or `base...head` range:

```bash
# bash, in ~/.bashrc
source <(codiff --completions bash)

# fish, in ~/.config/fish/completions/codiff.fish
codiff --completions fish | source

# zsh, on the fpath
codiff --completions zsh > ~/.zsh/completions/_codiff
```

Launching Codiff in multiple repositories opens a separate native window for each repository.

## Command Bar

Open the command bar with <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> on macOS, or
<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> on other platforms. Type to filter commands, use
<kbd>Up</kbd>/<kbd>Down</kbd> to move through results, press <kbd>Enter</kbd> to run the selected
command, and press <kbd>Esc</kbd> to close it.

The command bar includes actions for common review workflows:

- Focus File Filter
- Find in Diffs
- Show File Tree, Show History, and Show Walkthrough
- Browse Pull and Merge Requests
- Copy Review Comments
- Copy Review Comments and Close
- Toggle Viewed for the currently selected file
- Toggle Diff Layout, with the target layout action shown as the hint
- Open the currently selected file in your editor
- Toggle Sidebar
- Refresh Changes

When a branch comparison or range changes while it is open, for example after a new commit, a
rebase or a fetch, Codiff shows a banner to resync the view. Refresh Changes (<kbd>Cmd+R</kbd>)
resyncs at any time, including pull requests.

## Configuration

Codiff reads `codiff.jsonc` from `CODIFF_CONFIG_DIR` when set, then `$XDG_CONFIG_HOME/codiff`
when `XDG_CONFIG_HOME` is an absolute path, or `~/.codiff` otherwise. Empty values count as unset.
Window state, update state, and saved walkthroughs use the same directory.
Open `Codiff > Open Config File...` to
create the file with defaults and open it in your editor. The file supports JSONC comments and
trailing commas, includes a JSON schema reference for editor completion, and is watched while Codiff
is running so changes apply to open windows.

`settings.agentBackend` and the per-agent model settings pick the default agent and model. To run
walkthroughs (and their commit messages), Review, or Ask on a different agent or model, use
**Agent per Task** in the app menu, or set `settings.taskAgents`: an empty `agent` follows the
default, and an empty `model` uses that agent's model setting.

Set `settings.showWhitespace` to `true` to show whitespace-only changes in diffs and file line
counts; when it is `false`, Codiff hides those changes from the working-tree review state.

`settings.branchLocalChanges` controls how `codiff <branch>` shows uncommitted changes: `separate`
(the default) lists the branch diff followed by staged and unstaged sections, `combined` shows one
diff from the merge-base to your working tree, and `branch` or `local` shows only one side. Switch it
from the branch label in the top bar, **View → Diff → Branch Local Changes**, or the command bar.

```jsonc
{
  "$schema": "https://raw.githubusercontent.com/nkzw-tech/codiff/main/core/config/codiff-config.schema.json",
  "settings": {
    "agentBackend": "codex",
    "branchLocalChanges": "separate",
    "claudeModel": "sonnet",
    "codeFontFamily": "",
    "codeFontSize": 13,
    "copyCommentsOnClose": false,
    "diffStyle": "split",
    "editorCommand": "",
    "lastRepositoryPath": "",
    "openAIModel": "gpt-6.1-terra",
    "openAIReasoningEffort": "",
    "opencodeModel": "opencode-default",
    "piModel": "pi-default",
    "sidebarPosition": "left",
    "showWhitespace": false,
    "stagedReviewPrompt": "",
    "taskAgents": {
      "ask": { "agent": "", "model": "" },
      "review": { "agent": "claude", "model": "claude-opus-4-8" },
      "stagedReview": { "agent": "", "model": "" },
      "walkthrough": { "agent": "", "model": "" },
    },
    "theme": "system",
    "walkthroughCacheMaxAgeDays": 7,
    "walkthroughPrompt": "",
    "wordWrap": false,
  },
  "keymap": {
    "commandBar": "Mod+k",
    "diffSearch": "Mod+f",
    "fileFilter": "Mod+p",
    "nextSearchMatch": "Enter",
    "openFile": "Mod+Shift+o",
    "prevSearchMatch": "Shift+Enter",
    "closeSearch": "Escape",
    "submitComment": "Mod+Enter",
    "askAgent": "Mod+Alt+Enter",
    "discardComment": "Escape",
    "toggleSidebar": "Mod+Shift+b",
  },
}
```

Opening a file, or clicking Open next to Ask while commenting on a line, launches VS Code with the
repository root as its workspace (`code --reuse-window`), at that line. When the reviewed commit,
range or pull request is not checked out, Codiff opens it from a worktree that already has it
checked out, or creates a detached worktree for it in the system temp directory. That way the
editor shows the files as they are in the diff.

Set `settings.editorCommand` to customize file opening. Use `{file}` for the selected file,
`{line}` for its line number when available, and `{repo}` for the workspace root, for example
`"subl \"{repo}\" \"{file}\""`.
Set `settings.sidebarPosition` to `left` or `right` to choose which side of the desktop window shows
the file sidebar.

Choose `View > Diff > Split` or `View > Diff > Unified`, use Toggle Diff Layout in the command bar,
or set `settings.diffStyle` to `split` for side-by-side diffs or `unified` for unified diffs.
Choose `View > Diff > Word Wrap`, use Toggle Word Wrap in the command bar, or set
`settings.wordWrap` to `true` to wrap long diff lines.
Choose `View > Diff > Expand Unchanged Lines` or set `settings.expandUnchanged` to `true` to show
full files instead of collapsing unchanged lines between hunks.
Set `settings.renderMarkdownAs` to `source` to open Markdown files as text diffs by default instead
of rendered previews.
Choose `View > Diff > Font Size`, use the code font size commands in the command bar, or use
<kbd>Cmd/Ctrl</kbd>+<kbd>+</kbd>, <kbd>Cmd/Ctrl</kbd>+<kbd>-</kbd>, and
<kbd>Cmd/Ctrl</kbd>+<kbd>0</kbd> to change only diff and code rendering font size.
Set `settings.codeFontFamily` manually to an installed CSS font family name, for example
`"JetBrains Mono"` or `"SF Mono"`. Leave it empty to use Codiff's bundled mono stack.
Use `Mod` for <kbd>Cmd</kbd> on macOS and <kbd>Ctrl</kbd> on other platforms. Shortcut strings can
combine `Mod`, `Ctrl`, `Alt`, `Shift`, or `Meta` with a key, for example `Mod+k` or
`Alt+Enter`.

## Walkthroughs

Codiff uses a local agent CLI for walkthroughs and inline review assistance. On the first launch
without an existing config file, it selects the first installed CLI in this order: Codex, Claude
Code, OpenCode, then Pi. This checks executable presence only and persists the selection. If none
are installed, Codiff keeps Codex as the default. After that, select a backend with the
`settings.agentBackend` config value (or the `--agent` flag for a single launch) and the `Agent`
application menu:

- `codex` (default) — the OpenAI Codex CLI, configured with `settings.openAIModel`.
- `claude` — the [Claude Code](https://claude.com/claude-code) CLI, configured with `settings.claudeModel`.
- `opencode` — the [OpenCode](https://opencode.ai/) CLI, configured with
  `settings.opencodeModel`.
- `pi` — the Pi CLI, using its configured default model.

When Pi is active, its `Model` menu loads the model list from the installed `pi --list-models` command. Choose `Pi default` to defer to Pi's configured default, or select a specific provider/model. You can also set `settings.piModel` to a provider-qualified ID such as `github-copilot/gpt-6.1-terra`. IDs missing from the discovered list remain configurable and appear as custom choices; Codiff passes them to `pi --model` rather than silently reverting to `pi-default`. If Pi cannot resolve a selected ID, Codiff surfaces Pi's error.

The Codex `Model` and `Reasoning Effort` menus load the installed CLI's model catalog in the
background. They offer its visible models and supported reasoning efforts, including new models
without a Codiff update. The CLI determines model visibility for its configured account and
provider. Models omitted from a successful catalog remain configurable by ID; a selected model
missing from the catalog appears as a custom choice.
If discovery fails or an older CLI does not support it, the predefined model choices remain
available, and selecting Codex or changing configuration retries discovery. Custom model IDs in
`settings.openAIModel` are also accepted.

Codex defaults to GPT-6.1 Terra with medium reasoning. With automatic reasoning selected,
default walkthroughs of 100 or more reviewable hunks use GPT-6.1 Sol with low reasoning.
Unavailable models fall back to Terra and then Sol, skipping the model already attempted.
Saved model selections are preserved; select GPT-6.1 Terra and leave `openAIReasoningEffort`
empty to adopt the new defaults. A saved GPT-5.5 selection can recover through fallback when
it is unavailable, since GPT-5.5 has retired from Codex with ChatGPT sign-in.

Set `settings.openAIReasoningEffort` to an effort supported by your selected model, for example
`"high"` with `settings.openAIModel` set to `"gpt-6.1-sol"`. Selecting a different model in the menu
resets an explicit effort that the new model does not advertise. Leave the effort empty to keep
Codiff's existing defaults for its predefined models and inherit Codex settings for other models.
An unsupported explicit effort reports an error rather than triggering a model fallback.
An explicit effort also applies to a fallback model; clear it to use that model's default.
Walkthrough caches include Codiff's resolved reasoning effort, so a changed model default or
explicit effort does not reuse the previous effort's result.

When a fallback succeeds, Codiff saves that model unless you changed the selection during the
run. An explicit effort keeps the selected model for large walkthroughs too.

Install the backend you want and verify it is available before using `codiff -w`:

```bash
codex --version
claude --version
opencode --version
pi --version
```

Codiff looks for the CLI on `PATH` and the usual install locations. On macOS, it also recognizes
the CLI embedded in `Codex.app` or `ChatGPT.app` under `/Applications` or `~/Applications`. It does
not run your shell startup files to discover CLIs. If a CLI is installed somewhere else, launch
Codiff with an explicit path:

```bash
CODIFF_CODEX_PATH=/absolute/path/to/codex codiff -w
CODIFF_CLAUDE_PATH=/absolute/path/to/claude codiff --agent claude -w
CODIFF_OPENCODE_PATH=/absolute/path/to/opencode codiff --agent opencode -w
CODIFF_PI_PATH=/absolute/path/to/pi codiff --agent pi -w
```

Claude Code rides your existing `claude` login (subscription or `ANTHROPIC_API_KEY`); run `claude`
once and complete `/login` if you have not already.

OpenCode keeps its own configured model when `settings.opencodeModel` is `opencode-default`.
Choose another model from the application `Model` menu, or set a provider-qualified id such as
`anthropic/claude-sonnet-4-6`, `openai/gpt-5.5`, or another model available to your OpenCode
account. When Codiff launches OpenCode for walkthroughs or review assistance and an explicit model
is unavailable, it retries with OpenCode's configured default and persists that fallback. The
managed `/codiff` command runs directly in OpenCode, so OpenCode reports access errors for its
selected model; choose `opencode-default` when portability is more important than pinning.

Set `settings.reviewPrompt`, or use **Edit Review Prompt…** in the app menu or command bar, to add
instructions to the prompt the agent gets when you click **Review**, such as what to focus on or skip.

Set `settings.walkthroughPrompt` to add custom instructions to generated walkthrough prompts. Use it
to request a specific language, tone, or level of detail while Codiff keeps its walkthrough guide,
hunk ids, review-order constraints, and JSON schema in place.

Generated walkthroughs are cached in `~/.codiff/walkthroughs`, keyed by a hash of the diff (file
names, statuses, and changed contents) plus the agent, model, and `settings.walkthroughPrompt`. The
same change reuses its walkthrough whether you review it as staged edits, a commit, a branch, or a
pull request. Regenerating a walkthrough replaces its cache entry. Entries not used for
`settings.walkthroughCacheMaxAgeDays` days (default 7) are deleted; set it to `0` to disable the
cache.

To drive Codiff from your agent, install its integration from the application menu under
`Install Skill`, then choose Codex, Claude Code, Pi, or OpenCode. Codiff updates keep the installed
skill current. The OpenCode integration also installs a managed `/codiff` command that uses
`settings.opencodeModel`; choosing `opencode-default` leaves the command unpinned. Invoke it from
the agent:

```text
$codiff       /codiff        # author a narrative walkthrough and open Codiff
```

In OpenCode, `/codiff` uses the model selected in Codiff while `$codiff` runs as part of the
current session and therefore uses that session's active model.

`codiff` asks Codiff for the current authoring guide (`codiff --walkthrough-guide`), writes a
narrative walkthrough JSON to a temporary file, and opens Codiff on it with `--walkthrough-file`
plus the current session id. Because the guidance lives in Codiff, the installed skill stays a thin
shim while the walkthrough sees the original conversation context without a lossy summary handoff.

## Staged Review

Staged review splits a change into ordered stages, like splitting one large pull request into a
stack of smaller ones, except the stages do not need to build and no code is invented. Open it with
**Stages** in the top bar, **Show Staged Review** in the command bar, or from the command line:

```bash
codiff --staged-review https://github.com/owner/repo/pull/123
codiff --staged-review            # local changes, or HEAD when clean
```

Before the agent runs, Codiff does the mechanical work itself:

- **Change blocks**: every hunk is split into runs of consecutive changed lines. These blocks are the
  units the agent assigns to stages.
- **Renames**: a deleted file and an added file with at least half their lines in common become one
  rename, so a moved file shows only the lines that changed.
- **Moved code**: code removed in one place and added in another, possibly with small edits, becomes
  one move unit. Repeated boilerplate that matches several places is never treated as a move.

The agent reads every unit and the PR description from a temporary digest and assigns each unit to
exactly one stage, ordered as refactors first, then the core change as one stage, then wiring.
Codiff checks the result: anything the agent leaves out appears in a final **Unassigned** stage.

Every stage shows the real diff with real line numbers, in unified style. Lines in the open stage
keep the normal red and green. Lines from earlier stages are tinted dark, desaturated magenta
(removed) and cyan (added); lines from later stages use the same colors, brighter. Runs from other
stages fold into rows such as "12 lines reviewed in stage 2", which expand on click. Moved code
carries a "Moved from" note that expands to show what changed between the two copies.

Choose the agent and model with **Agent per Task → Staged Review** or `settings.taskAgents.stagedReview`,
and add instructions with `settings.stagedReviewPrompt`. Plans are cached in `~/.codiff/staged-reviews`
by the same diff hash as walkthroughs and expire after `settings.walkthroughCacheMaxAgeDays`.

## Development

Use Node.js 24.21.0 or later.

```bash
vp install
vp build
vpr codiff
```

For live development:

```bash
vpr dev
ELECTRON_RENDERER_URL=http://127.0.0.1:5173 vpr electron
```

To try lightweight Mod/Ctrl-click definition navigation against a deterministic temporary Git
repository, run `vpr example:definition-navigation`. See the
[definition navigation example](examples/definition-navigation/README.md) for the expected flow.

Useful checks:

```bash
vp check
vp test
vp build
```

Run `vpr test:integration` to build and test the public sharing service.

## Contributing

Found an issue, or want to improve something? See the
[contributing guide](CONTRIBUTING.md) for local application and public web
service setup.
