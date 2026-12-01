import type { NativeKeyboardLayout } from './config/keyboard-layout.ts';
import type { CodiffAgentBackend, CodiffConfig } from './config/types.ts';
import type { SessionCommentExport } from './lib/review-comments.ts';
import type {
  StagedReviewProgressPhase,
  StagedReviewRequestOptions,
  StagedReviewResult,
} from './staged-review-types.ts';
import type {
  AgentReviewRequest,
  AgentReviewResult,
  AgentSkillStatus,
  CodiffFeatureFlags,
  CodiffLaunchOptions,
  CodiffMarkdownDocument,
  CodiffPreferences,
  CodiffUpdateStatus,
  DefinitionSearchRequest,
  DefinitionSearchResult,
  DiffImageContentRequest,
  DiffImageContentResult,
  DiffSection,
  DiffSectionContentRequest,
  GitIdentity,
  NarrativeWalkthroughRequestOptions,
  NarrativeWalkthroughResult,
  OpenReviewSourceKind,
  PlanHandoffStatus,
  PlanReview,
  RepositoryHistory,
  RepositoryFileDocument,
  RepositoryState,
  ReviewAssistantActivityEvent,
  ReviewAssistantRequest,
  ReviewAssistantResult,
  ReviewProject,
  ReviewRequestListQuery,
  ReviewRequestPage,
  ReviewSource,
  SaveMarkdownDocumentRequest,
  SaveMarkdownDocumentResult,
  SaveRepositoryFileRequest,
  SaveRepositoryFileResult,
  SetPullRequestFileViewedRequest,
  SharePlanResult,
  SharedWalkthroughSnapshot,
  ShareWalkthroughResult,
  PendingPullRequestCommentRequest,
  SubmitPullRequestCommentRequest,
  PullRequestExistingReviewComment,
  SubmitPullRequestReviewRequest,
  TerminalHelperStatus,
  WalkthroughCommitMessageRequest,
  WalkthroughCommitMessageResult,
  WalkthroughCommitRequest,
  WalkthroughCommitResult,
  WalkthroughProgressEvent,
} from './types.ts';

declare module '*.css';

declare global {
  interface Window {
    codiff: {
      applyUpdate: () => Promise<CodiffUpdateStatus>;
      askReviewAssistant: (request: ReviewAssistantRequest) => Promise<ReviewAssistantResult>;
      completePlan: (review: PlanReview, status: PlanHandoffStatus) => Promise<void>;
      createWalkthroughCommit: (
        request: WalkthroughCommitRequest,
      ) => Promise<WalkthroughCommitResult>;
      decreaseCodeFontSize: () => Promise<void>;
      deletePendingPullRequestComment: (request: PendingPullRequestCommentRequest) => Promise<void>;
      dismissUpdate: () => Promise<CodiffUpdateStatus>;
      findDefinitions: (request: DefinitionSearchRequest) => Promise<DefinitionSearchResult>;
      getAgentSkillStatus: () => Promise<AgentSkillStatus>;
      getConfig: () => Promise<CodiffConfig>;
      getDiffImageContent: (request: DiffImageContentRequest) => Promise<DiffImageContentResult>;
      getDiffSectionContent: (request: DiffSectionContentRequest) => Promise<DiffSection>;
      getFeatureFlags: () => Promise<CodiffFeatureFlags>;
      getGitIdentity: () => Promise<GitIdentity>;
      getKeyboardLayout: () => Promise<NativeKeyboardLayout | null>;
      getLaunchOptions: () => Promise<CodiffLaunchOptions>;
      getMarkdownDocument: (request: {
        kind: CodiffMarkdownDocument['kind'];
        path: string;
      }) => Promise<CodiffMarkdownDocument>;
      getNarrativeWalkthrough: (
        source?: ReviewSource,
        options?: NarrativeWalkthroughRequestOptions,
      ) => Promise<NarrativeWalkthroughResult>;
      getPlanReview: () => Promise<PlanReview | null>;
      getPreferences: () => Promise<CodiffPreferences>;
      getRepositoryFile: (path: string) => Promise<RepositoryFileDocument>;
      getRepositoryHistory: (limit?: number, source?: ReviewSource) => Promise<RepositoryHistory>;
      getRepositoryState: (source?: ReviewSource) => Promise<RepositoryState>;
      getReviewProjects: () => Promise<ReadonlyArray<ReviewProject>>;
      getSourceRevision: (source: ReviewSource) => Promise<string | null>;
      getStagedReview?: (
        source?: ReviewSource,
        options?: StagedReviewRequestOptions,
      ) => Promise<StagedReviewResult>;
      getTerminalHelperStatus: () => Promise<TerminalHelperStatus>;
      getUpdateStatus: () => Promise<CodiffUpdateStatus>;
      increaseCodeFontSize: () => Promise<void>;
      installAgentSkill: () => Promise<AgentSkillStatus>;
      installTerminalHelper: () => Promise<TerminalHelperStatus>;
      isWindowFullScreen: () => Promise<boolean>;
      listReviewRequests: (query: ReviewRequestListQuery) => Promise<ReviewRequestPage>;
      markPlanReady: () => Promise<void>;
      markWindowReady: () => void;
      onConfigChanged: (callback: (config: CodiffConfig) => void) => () => void;
      onCopyPendingCommentsRequest: (callback: () => string | Promise<string>) => () => void;
      onEditReviewPrompt: (callback: () => void) => () => void;
      onFindInDiffs: (callback: () => void) => () => void;
      onKeyboardLayoutChanged: (callback: (layout: NativeKeyboardLayout) => void) => () => void;
      onMarkdownDocumentChanged: (
        callback: (
          change:
            | { deleted: true; id: string }
            | { deleted: false; document: CodiffMarkdownDocument; id: string },
        ) => void,
      ) => () => void;
      onOpenReviewSource: (callback: (kind: OpenReviewSourceKind) => void) => () => void;
      onPlanCloseRequested: (callback: () => void) => () => void;
      onRefreshRequest: (callback: () => void) => () => void;
      onRepositoryChanged: (callback: (change: { root: string }) => void) => () => void;
      onReviewAssistantActivity?: (
        callback: (payload: ReviewAssistantActivityEvent) => void,
      ) => () => void;
      onSessionCommentReplyRequest: (
        callback: (reply: {
          agentId?: CodiffAgentBackend;
          body: string;
          commentId: string;
        }) => { status: 'ok' } | { reason: string; status: 'error' },
      ) => () => void;
      onSessionCommentsRequest: (callback: () => ReadonlyArray<SessionCommentExport>) => () => void;
      onStagedReviewProgress?: (
        callback: (progress: { phase: StagedReviewProgressPhase }) => void,
      ) => () => void;
      onUpdateStatusChanged: (callback: (status: CodiffUpdateStatus) => void) => () => void;
      onWalkthroughCommitOutput: (callback: (chunk: string) => void) => () => void;
      onWalkthroughProgress: (callback: (progress: WalkthroughProgressEvent) => void) => () => void;
      onWindowFullScreenChanged: (callback: (isFullScreen: boolean) => void) => () => void;
      openConfigFile: () => Promise<void>;
      openFile: (path: string, lineNumber?: number) => Promise<void>;
      openReleasePage: () => Promise<void>;
      openRepositoryFolder: () => Promise<void>;
      resetCodeFontSize: () => Promise<void>;
      resolvePullRequestUrl: (value: string) => Promise<string>;
      reviewDiffWithAgent: (request: AgentReviewRequest) => Promise<AgentReviewResult>;
      saveMarkdownDocument: (
        request: SaveMarkdownDocumentRequest,
      ) => Promise<SaveMarkdownDocumentResult>;
      savePlanReview: (review: PlanReview) => Promise<PlanReview>;
      saveRepositoryFile: (request: SaveRepositoryFileRequest) => Promise<SaveRepositoryFileResult>;
      setBranchLocalChanges: (value: CodiffPreferences['branchLocalChanges']) => Promise<void>;
      setDiffStyle: (value: CodiffPreferences['diffStyle']) => Promise<void>;
      setPullRequestFileViewed: (request: SetPullRequestFileViewedRequest) => Promise<void>;
      setReviewPrompt: (value: string) => Promise<void>;
      setShowOutdated: (value: boolean) => Promise<void>;
      setWordWrap: (value: boolean) => Promise<void>;
      sharePlan: (review: PlanReview) => Promise<SharePlanResult>;
      shareWalkthrough: (snapshot: SharedWalkthroughSnapshot) => Promise<ShareWalkthroughResult>;
      showInFolder: (path: string) => Promise<void>;
      submitPullRequestComment: (
        request: SubmitPullRequestCommentRequest,
      ) => Promise<PullRequestExistingReviewComment>;
      submitPullRequestReview: (request: SubmitPullRequestReviewRequest) => Promise<void>;
      updatePendingPullRequestComment: (
        request: PendingPullRequestCommentRequest & { body: string },
      ) => Promise<{ body: string }>;
      updateWalkthroughCommitMessage: (
        request: WalkthroughCommitMessageRequest,
      ) => Promise<WalkthroughCommitMessageResult>;
    };
  }
}
