export type CodiffDiffStyle = 'split' | 'unified';
export type CodiffTheme = 'system' | 'light' | 'dark';
export type CodiffAgentBackend = 'codex' | 'claude' | 'opencode' | 'pi';
/**
 * How a branch comparison (`codiff <branch>`) presents uncommitted changes:
 * as separate staged/unstaged sections after the branch diff, joined into one
 * merge-base → working tree diff, or only one side.
 */
export type BranchLocalChangesMode = 'branch' | 'combined' | 'local' | 'separate';
/** The AI operations whose agent and model can be chosen separately. */
export type CodiffAgentTask = 'ask' | 'review' | 'stagedReview' | 'walkthrough';

/** An empty `agent` uses the default agent; an empty `model` uses that agent's model setting. */
export type CodiffTaskAgent = {
  agent: CodiffAgentBackend | '';
  model: string;
};

export type CodiffSettings = {
  agentBackend: CodiffAgentBackend;
  branchLocalChanges: BranchLocalChangesMode;
  checkForUpdates: boolean;
  claudeModel: string;
  codeFontFamily: string;
  codeFontSize: number;
  copyCommentsOnClose: boolean;
  diffStyle: CodiffDiffStyle;
  editorCommand: string;
  expandUnchanged: boolean;
  lastRepositoryPath: string;
  openAIModel: string;
  openAIReasoningEffort: string;
  opencodeModel: string;
  piModel: string;
  renderMarkdownAs: 'preview' | 'source';
  reviewCommentsPrefix: string;
  reviewPrompt: string;
  showOutdated: boolean;
  showWhitespace: boolean;
  sidebarPosition: 'left' | 'right';
  /** Extra instructions appended to staged review prompts. */
  stagedReviewPrompt: string;
  taskAgents: Record<CodiffAgentTask, CodiffTaskAgent>;
  theme: CodiffTheme;
  walkthroughCacheMaxAgeDays: number;
  walkthroughPrompt: string;
  wordWrap: boolean;
};

export type KeyCombo = string;

// A shortcut can be a single combo or a list of aliases that all trigger the action.
export type KeyComboBinding = KeyCombo | ReadonlyArray<KeyCombo>;

export type CodiffKeymap = {
  askAgent: KeyCombo;
  closeSearch: KeyCombo;
  commandBar: KeyCombo;
  diffSearch: KeyCombo;
  discardComment: KeyCombo;
  doneEditing: KeyCombo;
  editFile: KeyCombo;
  fileFilter: KeyCombo;
  nextHunk: KeyComboBinding;
  nextSearchMatch: KeyCombo;
  openFile: KeyCombo;
  prevHunk: KeyComboBinding;
  prevSearchMatch: KeyCombo;
  revertChange: KeyCombo;
  shortcutsHelp: KeyCombo;
  submitComment: KeyCombo;
  toggleSidebar: KeyCombo;
  toggleWordWrap: KeyCombo;
};

export type CodiffConfig = {
  keymap: CodiffKeymap;
  settings: CodiffSettings;
};
