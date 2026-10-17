import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import * as GitManager from "../../git/GitManager.ts";
import * as GitWorkflowService from "../../git/GitWorkflowService.ts";
import * as JjWorkflow from "../../jj/JjWorkflow.ts";

export function makeTestWorkflowService(
  overrides: Partial<GitWorkflowService.GitWorkflowService["Service"]>,
): GitWorkflowService.GitWorkflowService["Service"] {
  const unimplemented = (method: string) => Effect.die(`unexpected GitWorkflowService.${method}`);
  return GitWorkflowService.GitWorkflowService.of({
    repositoryRoot: () => Effect.succeed("/repo"),
    isRepository: () => Effect.succeed(true),
    providerCwd: (cwd) => Effect.succeed(cwd),
    committedBase: () => Effect.succeed(null),
    listWorkspacePaths: () => Effect.succeed([]),
    currentRefName: () => Effect.succeed(null),
    readNonDefaultBranch: () => unimplemented("readNonDefaultBranch"),
    validateWorkspace: () => Effect.succeed(true),
    hasCommit: () => unimplemented("hasCommit"),
    hasRefNamed: () => unimplemented("hasRefNamed"),
    status: () => unimplemented("status"),
    localStatus: () => unimplemented("localStatus"),
    currentBranch: () => Effect.succeed(null),
    upstreamDivergence: () => Effect.succeed(null),
    remoteStatus: () => Effect.succeed(null),
    invalidateLocalStatus: () => Effect.void,
    invalidateRemoteStatus: () => Effect.void,
    readStatusRefreshRefs: () => Effect.succeed(null),
    readStatusPoll: () => Effect.succeed(null),
    readRefSnapshot: () => Effect.succeed(null),
    invalidateStatus: () => Effect.void,
    headPath: () => Effect.succeed(null),
    pullCurrentBranch: () => unimplemented("pullCurrentBranch"),
    autoPullDefaultBranch: () => unimplemented("autoPullDefaultBranch"),
    runStackedAction: () => unimplemented("runStackedAction"),
    resolvePullRequest: () => unimplemented("resolvePullRequest"),
    preparePullRequestThread: () => unimplemented("preparePullRequestThread"),
    listRefs: () => unimplemented("listRefs"),
    createWorktree: () => unimplemented("createWorktree"),
    prepareWorktreeCheckout: () => unimplemented("prepareWorktreeCheckout"),
    updateWorktreeSubmodules: () => unimplemented("updateWorktreeSubmodules"),
    listLocalBranchNames: () => unimplemented("listLocalBranchNames"),
    fetchRemote: () => unimplemented("fetchRemote"),
    remoteExists: () => unimplemented("remoteExists"),
    remoteBranchExists: () => unimplemented("remoteBranchExists"),
    resolvePrimaryRemoteName: () => unimplemented("resolvePrimaryRemoteName"),
    resolvePublishedBranchRef: () => unimplemented("resolvePublishedBranchRef"),
    resolveRemoteTrackingCommit: () => unimplemented("resolveRemoteTrackingCommit"),
    resolveWorktreeBaseRemote: () => unimplemented("resolveWorktreeBaseRemote"),
    fetchWorktreeBaseCommit: () => unimplemented("fetchWorktreeBaseCommit"),
    resolveDefaultBranchName: () => unimplemented("resolveDefaultBranchName"),
    removeWorktree: () => unimplemented("removeWorktree"),
    pruneWorktrees: () => unimplemented("pruneWorktrees"),
    removeKeepingHead: () => unimplemented("removeKeepingHead"),
    findSavedWorktreeHead: () => unimplemented("findSavedWorktreeHead"),
    forgetWorktreeHead: () => unimplemented("forgetWorktreeHead"),
    deleteLocalBranch: () => unimplemented("deleteLocalBranch"),
    createRef: () => unimplemented("createRef"),
    switchRef: () => unimplemented("switchRef"),
    renameBranch: () => unimplemented("renameBranch"),
    ...overrides,
  });
}

export function makeTestGitManager(
  overrides: Partial<GitManager.GitManager["Service"]>,
): GitManager.GitManager["Service"] {
  const unimplemented = (method: string) => Effect.die(`unexpected GitManager.${method}`);
  return GitManager.GitManager.of({
    createWorktree: () => unimplemented("createWorktree"),
    prepareWorktreeCheckout: () => unimplemented("prepareWorktreeCheckout"),
    updateWorktreeSubmodules: () => unimplemented("updateWorktreeSubmodules"),
    status: () => unimplemented("status"),
    localStatus: () => unimplemented("localStatus"),
    remoteStatus: () => unimplemented("remoteStatus"),
    readNonDefaultBranch: () => unimplemented("readNonDefaultBranch"),
    branchPullRequest: () => unimplemented("branchPullRequest"),
    commitPullRequest: () => unimplemented("commitPullRequest"),
    checkedOutPullRequest: () => unimplemented("checkedOutPullRequest"),
    pullRequestDetail: () => unimplemented("pullRequestDetail"),
    pullRequestRead: () => unimplemented("pullRequestRead"),
    invalidateLocalStatus: () => Effect.void,
    invalidateRemoteStatus: () => Effect.void,
    invalidateStatus: () => Effect.void,
    resolvePullRequest: () => unimplemented("resolvePullRequest"),
    preparePullRequestThread: () => unimplemented("preparePullRequestThread"),
    runStackedAction: () => unimplemented("runStackedAction"),
    createPullRequest: () => unimplemented("createPullRequest"),
    subscribePullRequestStateChanges: Effect.succeed(Stream.empty),
    ...overrides,
  });
}

export function makeTestJjWorkflow(
  overrides: Partial<JjWorkflow.JjWorkflow["Service"]>,
): JjWorkflow.JjWorkflow["Service"] {
  const unimplemented = (method: string) => Effect.die(`unexpected JjWorkflow.${method}`);
  return JjWorkflow.JjWorkflow.of({
    hasCommit: () => unimplemented("hasCommit"),
    hasRefNamed: () => unimplemented("hasRefNamed"),
    status: () => unimplemented("status"),
    localStatus: () => unimplemented("localStatus"),
    remoteStatus: () => unimplemented("remoteStatus"),
    pullCurrentBranch: () => unimplemented("pullCurrentBranch"),
    runStackedAction: () => unimplemented("runStackedAction"),
    resolvePullRequest: () => unimplemented("resolvePullRequest"),
    preparePullRequestThread: () => unimplemented("preparePullRequestThread"),
    listRefs: () => unimplemented("listRefs"),
    createWorktree: () => unimplemented("createWorktree"),
    listLocalBranchNames: () => unimplemented("listLocalBranchNames"),
    fetchRemote: () => unimplemented("fetchRemote"),
    remoteExists: () => unimplemented("remoteExists"),
    remoteBranchExists: () => unimplemented("remoteBranchExists"),
    resolveRemoteTrackingCommit: () => unimplemented("resolveRemoteTrackingCommit"),
    resolveWorktreeBaseRemote: () => unimplemented("resolveWorktreeBaseRemote"),
    fetchWorktreeBaseCommit: () => unimplemented("fetchWorktreeBaseCommit"),
    removeWorktree: () => unimplemented("removeWorktree"),
    pruneWorktrees: () => unimplemented("pruneWorktrees"),
    deleteLocalBranch: () => unimplemented("deleteLocalBranch"),
    createRef: () => unimplemented("createRef"),
    switchRef: () => unimplemented("switchRef"),
    renameBranch: () => unimplemented("renameBranch"),
    publishRepository: () => unimplemented("publishRepository"),
    invalidateLocalStatus: () => Effect.void,
    invalidateRemoteStatus: () => Effect.void,
    invalidateStatus: () => Effect.void,
    ...overrides,
  });
}
