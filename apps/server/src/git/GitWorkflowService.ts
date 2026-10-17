import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FileSystem from "effect/FileSystem";

import { trimAsciiWhitespace } from "@t3tools/contracts/baseSchemas";
import {
  GitManagerError,
  GitCommandError,
  type VcsSwitchRefInput,
  type VcsSwitchRefResult,
  type VcsCreateRefInput,
  type VcsCreateRefResult,
  type VcsCreateWorktreeInput,
  type VcsCreateWorktreeResult,
  type VcsListRefsInput,
  type VcsListRefsResult,
  type GitManagerServiceError,
  type GitPreparePullRequestThreadInput,
  type GitPreparePullRequestThreadResult,
  type GitPullRequestRefInput,
  type VcsPullResult,
  type GitResolvePullRequestResult,
  type GitRunStackedActionInput,
  type GitRunStackedActionResult,
  type VcsStatusInput,
  type VcsStatusLocalResult,
  type VcsStatusRemoteResult,
  type VcsStatusResult,
} from "@t3tools/contracts/git";
import type { VcsError } from "@t3tools/contracts/vcs";

import * as JjWorkflow from "../jj/JjWorkflow.ts";
import * as JjVcsDriver from "../vcs/JjVcsDriver.ts";
import * as GitManager from "./GitManager.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import { withGitActionLease, withGitCheckoutLease } from "../workspace/workspaceLease.ts";

export interface GitWorkflowCheckoutOptions {
  /** Runs inside the checkout lease before changing HEAD. */
  readonly beforeCheckout?: Effect.Effect<void, GitCommandError>;
}

export class GitWorkflowService extends Context.Service<
  GitWorkflowService,
  {
    /** Whether this service supports the repository containing the supplied path. */
    readonly isRepository: (cwd: string) => Effect.Effect<boolean, GitManagerServiceError>;
    readonly providerCwd: (cwd: string) => Effect.Effect<string, GitManagerServiceError>;
    readonly committedBase: (cwd: string) => Effect.Effect<string | null, GitCommandError>;
    readonly listWorkspacePaths: (
      cwd: string,
    ) => Effect.Effect<ReadonlyArray<string>, GitCommandError>;
    readonly currentRefName: (cwd: string) => Effect.Effect<string | null, GitManagerServiceError>;
    readonly readNonDefaultBranch: (
      cwd: string,
    ) => Effect.Effect<string | null, GitManagerServiceError>;
    readonly validateWorkspace: (
      projectCwd: string,
      workspacePath: string | null,
    ) => Effect.Effect<boolean, GitManagerServiceError>;
    readonly repositoryRoot: (cwd: string) => Effect.Effect<string | null, GitManagerServiceError>;
    readonly hasCommit: (input: {
      readonly cwd: string;
      readonly refName: string;
    }) => Effect.Effect<boolean, GitCommandError>;
    readonly hasRefNamed: (input: {
      readonly cwd: string;
      readonly refName: string;
    }) => Effect.Effect<boolean, GitCommandError>;
    readonly status: (
      input: VcsStatusInput,
    ) => Effect.Effect<VcsStatusResult, GitManagerServiceError>;
    readonly localStatus: (
      input: VcsStatusInput,
      options?: GitManager.GitLocalStatusOptions,
    ) => Effect.Effect<VcsStatusLocalResult, GitManagerServiceError>;
    readonly currentBranch: (cwd: string) => Effect.Effect<string | null, GitManagerServiceError>;
    readonly upstreamDivergence: (cwd: string) => Effect.Effect<
      {
        readonly refName: string;
        readonly aheadCount: number;
        readonly behindCount: number;
        readonly details: GitVcsDriver.GitRemoteStatusDetails;
      } | null,
      GitManagerServiceError
    >;
    readonly remoteStatus: (
      input: VcsStatusInput,
      options?: GitManager.GitRemoteStatusOptions,
    ) => Effect.Effect<VcsStatusRemoteResult | null, GitManagerServiceError>;
    readonly invalidateLocalStatus: (cwd: string) => Effect.Effect<void, never>;
    readonly invalidateRemoteStatus: (cwd: string) => Effect.Effect<void, never>;
    readonly readStatusRefreshRefs: GitVcsDriver.GitVcsDriver["Service"]["readStatusRefreshRefs"];
    readonly readStatusPoll: GitVcsDriver.GitVcsDriver["Service"]["readStatusPoll"];
    readonly readRefSnapshot: GitVcsDriver.GitVcsDriver["Service"]["readRefSnapshot"];
    readonly invalidateStatus: (cwd: string) => Effect.Effect<void, never>;
    /** The checkout's own HEAD file, inside a linked worktree's admin directory when there is one. */
    readonly headPath: (cwd: string) => Effect.Effect<string | null, never>;
    readonly pullCurrentBranch: (cwd: string) => Effect.Effect<VcsPullResult, GitCommandError>;
    readonly autoPullDefaultBranch: (
      cwd: string,
      expectedBranch: string,
    ) => Effect.Effect<
      VcsPullResult | "checkout-changed" | "not-on-default-branch" | "working-tree-changes",
      GitCommandError
    >;
    readonly runStackedAction: (
      input: GitRunStackedActionInput,
      options?: GitManager.GitRunStackedActionOptions,
    ) => Effect.Effect<GitRunStackedActionResult, GitManagerServiceError>;
    readonly resolvePullRequest: (
      input: GitPullRequestRefInput,
    ) => Effect.Effect<GitResolvePullRequestResult, GitManagerServiceError>;
    readonly preparePullRequestThread: (
      input: GitPreparePullRequestThreadInput,
      options?: GitWorkflowCheckoutOptions,
    ) => Effect.Effect<GitPreparePullRequestThreadResult, GitManagerServiceError>;
    readonly listRefs: (
      input: VcsListRefsInput,
    ) => Effect.Effect<VcsListRefsResult, GitCommandError>;
    readonly createWorktree: (
      input: VcsCreateWorktreeInput,
      options?: GitVcsDriver.CreateWorktreeOptions,
    ) => Effect.Effect<VcsCreateWorktreeResult, GitCommandError>;
    readonly prepareWorktreeCheckout: GitVcsDriver.GitVcsDriver["Service"]["prepareWorktreeCheckout"];
    readonly updateWorktreeSubmodules: (input: {
      readonly cwd: string;
      readonly worktreePath: string;
    }) => Effect.Effect<void, GitCommandError>;
    readonly listLocalBranchNames: (cwd: string) => Effect.Effect<string[], GitCommandError>;
    readonly fetchRemote: (input: {
      readonly cwd: string;
      readonly remoteName: string;
      readonly refName?: string;
    }) => Effect.Effect<void, GitCommandError>;
    readonly remoteExists: (input: {
      readonly cwd: string;
      readonly remoteName: string;
    }) => Effect.Effect<boolean, GitCommandError>;
    readonly remoteBranchExists: (input: {
      readonly cwd: string;
      readonly remoteName: string;
      readonly refName: string;
    }) => Effect.Effect<boolean, GitCommandError>;
    readonly resolvePrimaryRemoteName: (cwd: string) => Effect.Effect<string, GitCommandError>;
    readonly resolvePublishedBranchRef: (
      cwd: string,
      branch: string,
    ) => Effect.Effect<string | null, GitCommandError>;
    readonly resolveRemoteTrackingCommit: (input: {
      readonly cwd: string;
      readonly refName: string;
      readonly fallbackRemoteName: string;
    }) => Effect.Effect<
      { readonly commitSha: string; readonly remoteRefName: string },
      GitCommandError
    >;
    readonly resolveWorktreeBaseRemote: GitVcsDriver.GitVcsDriver["Service"]["resolveWorktreeBaseRemote"];
    readonly fetchWorktreeBaseCommit: (input: {
      readonly cwd: string;
      readonly refName: string;
      readonly remote?: GitVcsDriver.GitWorktreeBaseRemote;
    }) => Effect.Effect<
      { readonly commitSha: string; readonly remoteRefName: string } | null,
      GitCommandError
    >;
    readonly resolveDefaultBranchName: (
      cwd: string,
      remoteName: string,
    ) => Effect.Effect<string | null, GitCommandError>;
    readonly removeWorktree: GitVcsDriver.GitVcsDriver["Service"]["removeWorktree"];
    readonly pruneWorktrees: GitVcsDriver.GitVcsDriver["Service"]["pruneWorktrees"];
    readonly removeKeepingHead: GitVcsDriver.GitVcsDriver["Service"]["removeKeepingHead"];
    readonly findSavedWorktreeHead: GitVcsDriver.GitVcsDriver["Service"]["findSavedWorktreeHead"];
    readonly forgetWorktreeHead: GitVcsDriver.GitVcsDriver["Service"]["forgetWorktreeHead"];
    readonly deleteLocalBranch: (
      input: GitVcsDriver.GitDeleteLocalBranchInput,
    ) => Effect.Effect<void, GitCommandError>;
    readonly createRef: (
      input: VcsCreateRefInput,
      options?: GitWorkflowCheckoutOptions,
    ) => Effect.Effect<VcsCreateRefResult, GitCommandError>;
    readonly switchRef: (
      input: VcsSwitchRefInput,
      options?: GitWorkflowCheckoutOptions,
    ) => Effect.Effect<VcsSwitchRefResult, GitCommandError>;
    readonly renameBranch: (input: {
      readonly exactName?: boolean;
      readonly cwd: string;
      readonly oldBranch: string;
      readonly newBranch: string;
    }) => Effect.Effect<{ readonly branch: string }, GitManagerServiceError>;
  }
>()("t3/git/GitWorkflowService") {}

export type VcsWorkflowOps = Pick<
  GitWorkflowService["Service"],
  | "hasCommit"
  | "hasRefNamed"
  | "status"
  | "localStatus"
  | "remoteStatus"
  | "invalidateLocalStatus"
  | "invalidateRemoteStatus"
  | "invalidateStatus"
  | "pullCurrentBranch"
  | "runStackedAction"
  | "resolvePullRequest"
  | "preparePullRequestThread"
  | "listRefs"
  | "createWorktree"
  | "listLocalBranchNames"
  | "fetchRemote"
  | "remoteExists"
  | "remoteBranchExists"
  | "resolveRemoteTrackingCommit"
  | "resolveWorktreeBaseRemote"
  | "fetchWorktreeBaseCommit"
  | "removeWorktree"
  | "pruneWorktrees"
  | "deleteLocalBranch"
  | "createRef"
  | "switchRef"
  | "renameBranch"
>;

function nonRepositoryLocalStatus(): VcsStatusLocalResult {
  return {
    isRepo: false,
    hasPrimaryRemote: false,
    isDefaultRef: false,
    refName: null,
    hasWorkingTreeChanges: false,
    workingTree: {
      files: [],
      insertions: 0,
      deletions: 0,
    },
  };
}

function nonRepositoryStatus(): VcsStatusResult {
  return {
    ...nonRepositoryLocalStatus(),
    hasUpstream: false,
    aheadCount: 0,
    behindCount: 0,
    aheadOfDefaultCount: 0,
    pr: null,
  };
}

function nonRepositoryListRefs(): VcsListRefsResult {
  return {
    refs: [],
    isRepo: false,
    hasPrimaryRemote: false,
    nextCursor: null,
    totalCount: 0,
  };
}

const detectionDetail = (cause: VcsError, fallback: string) =>
  cause._tag === "VcsRepositoryDetectionError" ? cause.detail : fallback;

type GitWorkflowManager = Pick<
  GitManager.GitManager["Service"],
  | "status"
  | "localStatus"
  | "remoteStatus"
  | "invalidateLocalStatus"
  | "invalidateRemoteStatus"
  | "invalidateStatus"
  | "resolvePullRequest"
  | "preparePullRequestThread"
  | "runStackedAction"
  | "createWorktree"
  | "prepareWorktreeCheckout"
  | "updateWorktreeSubmodules"
>;

/** @public */
export const makeWithGitManager = Effect.fn("GitWorkflowService.makeWithGitManager")(function* (
  gitManager: GitWorkflowManager,
  jjServices?: {
    readonly workflow: JjWorkflow.JjWorkflow["Service"];
    readonly driver: JjVcsDriver.JjVcsDriver["Service"];
  },
) {
  const registry = yield* VcsDriverRegistry.VcsDriverRegistry;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const fileSystem = yield* FileSystem.FileSystem;

  // Nested projects and path aliases must share the checkout's branch-mutation lease.
  const checkoutRoot = (rootPath: string) =>
    fileSystem.realPath(rootPath).pipe(Effect.orElseSucceed(() => rootPath));
  const withCheckoutLease = <A, E, R>(rootPath: string, effect: Effect.Effect<A, E, R>) =>
    checkoutRoot(rootPath).pipe(Effect.flatMap((cwd) => withGitCheckoutLease(cwd, effect)));
  const withCheckout = <A, E, R>(
    rootPath: string,
    effect: Effect.Effect<A, E, R>,
    options: GitWorkflowCheckoutOptions | undefined,
  ) =>
    withCheckoutLease(
      rootPath,
      (options?.beforeCheckout ?? Effect.void).pipe(Effect.andThen(effect)),
    );

  const ensureGit = Effect.fn("GitWorkflowService.ensureGit")(function* (
    operation: string,
    cwd: string,
  ) {
    const handle = yield* registry.resolve({ cwd }).pipe(
      Effect.mapError(
        (cause) =>
          new GitManagerError({
            operation,
            cwd,
            detail: detectionDetail(
              cause,
              "Failed to resolve the VCS driver for this Git workflow.",
            ),
            cause,
          }),
      ),
    );
    return handle;
  });

  const ensureGitCommand = Effect.fn("GitWorkflowService.ensureGitCommand")(function* (
    operation: string,
    cwd: string,
  ) {
    const handle = yield* registry.resolve({ cwd }).pipe(
      Effect.mapError(
        (cause) =>
          new GitCommandError({
            operation,
            command: "vcs-route",
            cwd,
            detail: detectionDetail(
              cause,
              "Failed to resolve the VCS driver for this Git command.",
            ),
            cause,
          }),
      ),
    );
    return handle;
  });

  const unavailable = (operation: string, cwd: string) =>
    new GitCommandError({
      operation,
      command: "vcs-route",
      cwd,
      detail: "This command is not supported in Jujutsu workspaces.",
    });
  const asWorkflowError = (operation: string, cwd: string) =>
    Effect.mapError(
      (cause: VcsError) =>
        new GitManagerError({
          operation,
          cwd,
          detail: "Failed to detect a VCS repository for this Git workflow.",
          cause,
        }),
    );
  const detect = (operation: string, cwd: string) =>
    registry.detect({ cwd }).pipe(asWorkflowError(operation, cwd));
  const detectJj = (cwd: string) =>
    jjServices
      ? registry.detect({ cwd, jjOnly: true }).pipe(Effect.orElseSucceed(() => null))
      : Effect.succeed(null);
  const isJj = (cwd: string) => detectJj(cwd).pipe(Effect.map((handle) => handle?.kind === "jj"));
  const jjCommandError = (operation: string, cwd: string) =>
    Effect.mapError(
      (cause: VcsError) =>
        new GitCommandError({
          operation,
          command: "jj",
          cwd,
          detail: detectionDetail(cause, "Jujutsu command failed."),
          cause,
        }),
    );
  const forStatus = <A, E>(cwd: string, gitRead: Effect.Effect<A, E>, jjValue: A) =>
    isJj(cwd).pipe(Effect.flatMap((jj) => (jj ? Effect.succeed(jjValue) : gitRead)));
  const command = <A, E>(
    operation: string,
    cwd: string,
    gitRun: (handle: VcsDriverRegistry.VcsDriverHandle) => Effect.Effect<A, E>,
    jjRun?: (
      workflow: JjWorkflow.JjWorkflow["Service"],
      driver: JjVcsDriver.JjVcsDriver["Service"],
      handle: VcsDriverRegistry.VcsDriverHandle,
    ) => Effect.Effect<A, E>,
  ) =>
    ensureGitCommand(operation, cwd).pipe(
      Effect.flatMap((handle): Effect.Effect<A, E | GitCommandError> =>
        handle.kind !== "jj"
          ? gitRun(handle)
          : jjServices && jjRun
            ? jjRun(jjServices.workflow, jjServices.driver, handle)
            : Effect.fail(unavailable(operation, cwd)),
      ),
    );
  const workflow = <A, E>(
    operation: string,
    cwd: string,
    gitRun: (handle: VcsDriverRegistry.VcsDriverHandle) => Effect.Effect<A, E>,
    jjRun: (
      workflow: JjWorkflow.JjWorkflow["Service"],
      handle: VcsDriverRegistry.VcsDriverHandle,
    ) => Effect.Effect<A, E>,
  ) =>
    ensureGit(operation, cwd).pipe(
      Effect.flatMap((handle) =>
        handle.kind === "jj" && jjServices ? jjRun(jjServices.workflow, handle) : gitRun(handle),
      ),
    );
  const invalidate =
    (key: "invalidateLocalStatus" | "invalidateRemoteStatus" | "invalidateStatus") =>
    (cwd: string) =>
      isJj(cwd).pipe(
        Effect.flatMap((jj) => (jj && jjServices ? jjServices.workflow : gitManager)[key](cwd)),
      );

  return GitWorkflowService.of({
    repositoryRoot: Effect.fn("GitWorkflowService.repositoryRoot")(function (cwd) {
      return detect("GitWorkflowService.repositoryRoot", cwd).pipe(
        Effect.map((handle) => handle?.repository.rootPath ?? null),
      );
    }),
    isRepository: Effect.fn("GitWorkflowService.isRepository")(function (cwd) {
      return detect("GitWorkflowService.isRepository", cwd).pipe(
        Effect.map((handle) => handle !== null && handle.kind !== "unknown"),
      );
    }),
    providerCwd: Effect.fn("GitWorkflowService.providerCwd")(function (cwd) {
      return isJj(cwd).pipe(
        Effect.flatMap((jj) =>
          jj && jjServices
            ? jjServices.driver.ensureUsable("GitWorkflowService.providerCwd", cwd).pipe(
                Effect.mapError(
                  (cause) =>
                    new GitManagerError({
                      operation: "GitWorkflowService.providerCwd",
                      cwd,
                      detail: "Failed to resolve the provider working directory.",
                      cause,
                    }),
                ),
                Effect.map((paths) => paths.mainWorkspaceRoot),
              )
            : Effect.succeed(cwd),
        ),
      );
    }),
    committedBase: Effect.fn("GitWorkflowService.committedBase")(function (cwd) {
      return isJj(cwd).pipe(
        Effect.flatMap((jj) =>
          jj && jjServices
            ? jjServices.driver.changeAt(cwd, "@-").pipe(
                Effect.map((change) => change?.commitId ?? null),
                Effect.mapError(
                  (cause) =>
                    new GitCommandError({
                      operation: "GitWorkflowService.committedBase",
                      command: "jj log",
                      cwd,
                      detail: "Failed to resolve the committed base.",
                      cause,
                    }),
                ),
              )
            : git
                .resolveCommit({ cwd, revision: "HEAD" })
                .pipe(Effect.map((commit) => commit.commitSha)),
        ),
      );
    }),
    listWorkspacePaths: Effect.fn("GitWorkflowService.listWorkspacePaths")(function* (cwd) {
      const gitPaths = git.listWorktreePaths(cwd).pipe(Effect.orElseSucceed(() => []));
      if (!jjServices || !(yield* isJj(cwd))) return yield* gitPaths;
      const workspaces = yield* jjServices.driver.listWorkspaces(cwd).pipe(
        Effect.mapError(
          (cause) =>
            new GitCommandError({
              operation: "GitWorkflowService.listWorkspacePaths",
              command: "jj workspace list",
              cwd,
              detail: "Failed to list workspace paths.",
              cause,
            }),
        ),
      );
      return [...new Set([...workspaces.map((workspace) => workspace.root), ...(yield* gitPaths)])];
    }),
    currentRefName: Effect.fn("GitWorkflowService.currentRefName")(function (cwd) {
      return isJj(cwd).pipe(
        Effect.flatMap((jj) =>
          jj && jjServices
            ? jjServices.workflow.localStatus({ cwd }).pipe(Effect.map((status) => status.refName))
            : git.resolveBranchName(cwd, "HEAD"),
        ),
      );
    }),
    readNonDefaultBranch: Effect.fn("GitWorkflowService.readNonDefaultBranch")(function (cwd) {
      return isJj(cwd).pipe(
        Effect.flatMap((jj) =>
          jj && jjServices
            ? jjServices.workflow
                .localStatus({ cwd })
                .pipe(Effect.map((status) => (status.isDefaultRef ? null : status.refName)))
            : git.readNonDefaultBranch(cwd),
        ),
      );
    }),
    validateWorkspace: Effect.fn("GitWorkflowService.validateWorkspace")(
      function* (projectCwd, workspacePath) {
        if (!jjServices) return true;
        const operation = "GitWorkflowService.validateWorkspace";
        const project = yield* registry
          .detect({ cwd: projectCwd, jjOnly: true })
          .pipe(asWorkflowError(operation, projectCwd));
        if (project?.kind !== "jj") return true;
        if (workspacePath === null) return false;
        const workspace = yield* registry
          .detect({ cwd: workspacePath, jjOnly: true })
          .pipe(asWorkflowError(operation, workspacePath));
        return (
          workspace?.kind === "jj" && workspace.repository.rootPath !== project.repository.rootPath
        );
      },
    ),
    hasCommit: Effect.fn("GitWorkflowService.hasCommit")(function (input) {
      return command(
        "GitWorkflowService.hasCommit",
        input.cwd,
        () =>
          git
            .execute({
              operation: "GitWorkflowService.hasCommit",
              cwd: input.cwd,
              args: ["rev-parse", "--verify", `${input.refName}^{commit}`],
              allowNonZeroExit: true,
            })
            .pipe(Effect.map((result) => result.exitCode === 0)),
        (jj) => jj.hasCommit(input),
      );
    }),
    hasRefNamed: Effect.fn("GitWorkflowService.hasRefNamed")(function (input) {
      return /[*?[\\]/.test(input.refName)
        ? Effect.succeed(false)
        : command(
            "GitWorkflowService.hasRefNamed",
            input.cwd,
            () =>
              git
                .execute({
                  operation: "GitWorkflowService.hasRefNamed",
                  cwd: input.cwd,
                  args: [
                    "for-each-ref",
                    "--count=1",
                    "--format=%(refname)",
                    `refs/**/${input.refName}`,
                  ],
                })
                .pipe(Effect.map((result) => result.stdout.trim().length > 0)),
            (jj) => jj.hasRefNamed(input),
          );
    }),
    status: Effect.fn("GitWorkflowService.status")(function* (input) {
      const handle = yield* detect("GitWorkflowService.status", input.cwd);
      if (!handle || handle.kind === "unknown") return nonRepositoryStatus();
      if (handle.kind === "jj" && jjServices) return yield* jjServices.workflow.status(input);
      const result = yield* gitManager.status(input);
      return handle.notice
        ? { ...result, vcs: { kind: "git" as const, notice: handle.notice } }
        : result;
    }),
    localStatus: Effect.fn("GitWorkflowService.localStatus")(function* (input, options) {
      const handle = yield* detect("GitWorkflowService.localStatus", input.cwd);
      if (!handle || handle.kind === "unknown") return nonRepositoryLocalStatus();
      if (handle.kind === "jj" && jjServices)
        return yield* jjServices.workflow.localStatus(input, options);
      const result = yield* gitManager.localStatus(input, options);
      return handle.notice
        ? { ...result, vcs: { kind: "git" as const, notice: handle.notice } }
        : result;
    }),
    currentBranch: Effect.fn("GitWorkflowService.currentBranch")(function* (cwd) {
      const handle = yield* detect("GitWorkflowService.currentBranch", cwd);
      if (!handle || handle.kind === "unknown") return null;
      if (handle.kind === "jj" && jjServices) {
        return (yield* jjServices.workflow.localStatus({ cwd })).refName;
      }
      const result = yield* git.execute({
        operation: "GitWorkflowService.currentBranch",
        cwd,
        args: ["symbolic-ref", "--quiet", "HEAD"],
        allowNonZeroExit: true,
        timeoutMs: 5_000,
      });
      if (result.exitCode === 0) {
        return trimAsciiWhitespace(result.stdout).replace(/^refs\/heads\//, "") || null;
      }
      if (result.exitCode === 1) return null;
      return yield* new GitCommandError({
        operation: "GitWorkflowService.currentBranch",
        command: "git symbolic-ref",
        cwd,
        argumentCount: 3,
        ...(result.exitCode === null ? {} : { exitCode: result.exitCode }),
        stdoutLength: result.stdout.length,
        stderrLength: result.stderr.length,
        detail: "Failed to read the checked-out branch.",
      });
    }),
    upstreamDivergence: Effect.fn("GitWorkflowService.upstreamDivergence")(function* (cwd) {
      if (yield* isJj(cwd)) return null;
      const details = yield* git.statusDetailsRemote(cwd, { refreshUpstream: false });
      return details.hasUpstream && details.branch !== null
        ? {
            refName: details.branch,
            aheadCount: details.aheadCount,
            behindCount: details.behindCount,
            details,
          }
        : null;
    }),
    remoteStatus: Effect.fn("GitWorkflowService.remoteStatus")(function* (input, options) {
      const handle = yield* detect("GitWorkflowService.remoteStatus", input.cwd);
      if (!handle || handle.kind === "unknown") return null;
      return yield* (
        handle.kind === "jj" && jjServices ? jjServices.workflow : gitManager
      ).remoteStatus(input, options);
    }),
    invalidateLocalStatus: invalidate("invalidateLocalStatus"),
    invalidateRemoteStatus: invalidate("invalidateRemoteStatus"),
    invalidateStatus: invalidate("invalidateStatus"),
    readStatusRefreshRefs: Effect.fn("GitWorkflowService.readStatusRefreshRefs")(function (cwd) {
      return forStatus(cwd, git.readStatusRefreshRefs(cwd), null);
    }),
    readStatusPoll: Effect.fn("GitWorkflowService.readStatusPoll")(
      function (cwd, branch, refreshUpstream) {
        return forStatus(cwd, git.readStatusPoll(cwd, branch, refreshUpstream), null);
      },
    ),
    readRefSnapshot: Effect.fn("GitWorkflowService.readRefSnapshot")(function (cwd, refs) {
      return forStatus(cwd, git.readRefSnapshot(cwd, refs), null);
    }),
    headPath: Effect.fn("GitWorkflowService.headPath")(function* (cwd) {
      if (yield* isJj(cwd)) return null;
      // Clients keep watching threads whose worktree was removed; spawning there fails noisily.
      if (!(yield* fileSystem.exists(cwd).pipe(Effect.orElseSucceed(() => true)))) return null;
      return yield* git
        .execute({
          operation: "GitWorkflowService.headPath",
          cwd,
          args: ["rev-parse", "--path-format=absolute", "--git-path", "HEAD"],
          allowNonZeroExit: true,
        })
        .pipe(
          Effect.map((result) => (result.exitCode === 0 ? result.stdout.trim() || null : null)),
          Effect.orElseSucceed(() => null),
        );
    }),
    pullCurrentBranch: Effect.fn("GitWorkflowService.pullCurrentBranch")(function (cwd) {
      return command(
        "GitWorkflowService.pullCurrentBranch",
        cwd,
        ({ repository }) => withCheckoutLease(repository.rootPath, git.pullCurrentBranch(cwd)),
        (jj) => jj.pullCurrentBranch(cwd),
      );
    }),
    autoPullDefaultBranch: Effect.fn("GitWorkflowService.autoPullDefaultBranch")(
      function (cwd, expectedBranch) {
        return command(
          "GitWorkflowService.autoPullDefaultBranch",
          cwd,
          ({ repository }) =>
            withCheckoutLease(
              repository.rootPath,
              Effect.gen(function* () {
                const local = yield* git.statusDetailsLocal(cwd, {
                  includeNumstat: false,
                  fullStatCheck: true,
                });
                if (
                  !local.isRepo ||
                  local.branch !== expectedBranch ||
                  !local.hasUpstream ||
                  local.aheadCount > 0 ||
                  local.behindCount <= 0
                )
                  return "checkout-changed" as const;
                if (!local.isDefaultBranch) return "not-on-default-branch" as const;
                if (local.hasWorkingTreeChanges) return "working-tree-changes" as const;
                return yield* git.pullCurrentBranch(cwd);
              }),
            ),
          () => Effect.succeed("checkout-changed" as const),
        );
      },
    ),
    runStackedAction: Effect.fn("GitWorkflowService.runStackedAction")(function (input, options) {
      return workflow(
        "GitWorkflowService.runStackedAction",
        input.cwd,
        ({ repository }) =>
          checkoutRoot(repository.rootPath).pipe(
            Effect.flatMap((cwd) =>
              withGitActionLease(cwd, (withLocalChanges) =>
                gitManager.runStackedAction(input, { ...options, withLocalChanges }),
              ),
            ),
          ),
        (jj) => jj.runStackedAction(input, options),
      );
    }),
    resolvePullRequest: Effect.fn("GitWorkflowService.resolvePullRequest")(function (input) {
      return workflow(
        "GitWorkflowService.resolvePullRequest",
        input.cwd,
        () => gitManager.resolvePullRequest(input),
        (jj) => jj.resolvePullRequest(input),
      );
    }),
    preparePullRequestThread: Effect.fn("GitWorkflowService.preparePullRequestThread")(
      function (input, options) {
        return workflow(
          "GitWorkflowService.preparePullRequestThread",
          input.cwd,
          ({ repository }) =>
            input.mode === "local"
              ? withCheckout(
                  repository.rootPath,
                  gitManager.preparePullRequestThread(input),
                  options,
                )
              : gitManager.preparePullRequestThread(input),
          (jj, { repository }) =>
            input.mode === "local"
              ? withCheckout(repository.rootPath, jj.preparePullRequestThread(input), options)
              : jj.preparePullRequestThread(input),
        );
      },
    ),
    listRefs: Effect.fn("GitWorkflowService.listRefs")(function* (input) {
      const handle = yield* registry.detect({ cwd: input.cwd }).pipe(
        Effect.mapError(
          (cause) =>
            new GitCommandError({
              operation: "GitWorkflowService.listRefs",
              command: "vcs-route",
              cwd: input.cwd,
              detail: "Failed to detect a VCS repository for this Git command.",
              cause,
            }),
        ),
      );
      if (!handle || handle.kind === "unknown") return nonRepositoryListRefs();
      return yield* handle.kind === "jj" && jjServices
        ? jjServices.workflow.listRefs(input)
        : git.listRefs(input);
    }),
    createWorktree: Effect.fn("GitWorkflowService.createWorktree")(function (input, options) {
      return command(
        "GitWorkflowService.createWorktree",
        input.cwd,
        () => gitManager.createWorktree(input, options),
        // Held like the Git driver's own refusal: every draft edit asks again once this ends.
        (jj) =>
          input.ahead
            ? Effect.sleep("5 minutes").pipe(
                Effect.andThen(
                  Effect.fail(unavailable("GitWorkflowService.createWorktree", input.cwd)),
                ),
              )
            : jj.createWorktree(input, options),
      );
    }),
    prepareWorktreeCheckout: Effect.fn("GitWorkflowService.prepareWorktreeCheckout")(
      function* (cwd, refName) {
        // The prepared copy is a Git checkout; jj workspaces populate themselves.
        if (yield* isJj(cwd)) return Effect.succeed(null);
        return yield* gitManager.prepareWorktreeCheckout(cwd, refName);
      },
    ),
    updateWorktreeSubmodules: Effect.fn("GitWorkflowService.updateWorktreeSubmodules")(
      function (input) {
        return command(
          "GitWorkflowService.updateWorktreeSubmodules",
          input.cwd,
          () => gitManager.updateWorktreeSubmodules(input),
          () => Effect.void,
        );
      },
    ),
    listLocalBranchNames: Effect.fn("GitWorkflowService.listLocalBranchNames")(function (cwd) {
      return command(
        "GitWorkflowService.listLocalBranchNames",
        cwd,
        () => git.listLocalBranchNames(cwd),
        (jj) => jj.listLocalBranchNames(cwd),
      );
    }),
    fetchRemote: Effect.fn("GitWorkflowService.fetchRemote")(function (input) {
      return command(
        "GitWorkflowService.fetchRemote",
        input.cwd,
        () => git.fetchRemote(input),
        (jj) => jj.fetchRemote(input),
      );
    }),
    remoteExists: Effect.fn("GitWorkflowService.remoteExists")(function (input) {
      return command(
        "GitWorkflowService.remoteExists",
        input.cwd,
        () => git.remoteExists(input),
        (jj) => jj.remoteExists(input),
      );
    }),
    remoteBranchExists: Effect.fn("GitWorkflowService.remoteBranchExists")(function (input) {
      return command(
        "GitWorkflowService.remoteBranchExists",
        input.cwd,
        () => git.remoteBranchExists(input),
        (jj) => jj.remoteBranchExists(input),
      );
    }),
    resolvePrimaryRemoteName: Effect.fn("GitWorkflowService.resolvePrimaryRemoteName")(
      function (cwd) {
        return command(
          "GitWorkflowService.resolvePrimaryRemoteName",
          cwd,
          () => git.resolvePrimaryRemoteName(cwd),
          (_workflow, driver) =>
            driver.resolvePrimaryRemoteName(cwd).pipe(
              jjCommandError("GitWorkflowService.resolvePrimaryRemoteName", cwd),
              Effect.map((remote) => remote ?? "origin"),
            ),
        );
      },
    ),
    resolvePublishedBranchRef: Effect.fn("GitWorkflowService.resolvePublishedBranchRef")(
      function (cwd, branch) {
        return command(
          "GitWorkflowService.resolvePublishedBranchRef",
          cwd,
          () => git.resolvePublishedBranchRef(cwd, branch),
          (_workflow, driver) =>
            driver.listBookmarks(cwd).pipe(
              jjCommandError("GitWorkflowService.resolvePublishedBranchRef", cwd),
              Effect.map((bookmarks) => {
                const published = bookmarks.find(
                  (bookmark) =>
                    bookmark.name === branch &&
                    bookmark.remote !== null &&
                    bookmark.target !== null &&
                    bookmark.tracked &&
                    !bookmark.conflict,
                );
                return published ? `${published.name}@${published.remote}` : null;
              }),
            ),
        );
      },
    ),
    resolveRemoteTrackingCommit: Effect.fn("GitWorkflowService.resolveRemoteTrackingCommit")(
      function (input) {
        return command(
          "GitWorkflowService.resolveRemoteTrackingCommit",
          input.cwd,
          () => git.resolveRemoteTrackingCommit(input),
          (jj) => jj.resolveRemoteTrackingCommit(input),
        );
      },
    ),
    resolveWorktreeBaseRemote: Effect.fn("GitWorkflowService.resolveWorktreeBaseRemote")(
      function (input) {
        return command(
          "GitWorkflowService.resolveWorktreeBaseRemote",
          input.cwd,
          () => git.resolveWorktreeBaseRemote(input),
          (jj) => jj.resolveWorktreeBaseRemote(input),
        );
      },
    ),
    fetchWorktreeBaseCommit: Effect.fn("GitWorkflowService.fetchWorktreeBaseCommit")(
      function (input) {
        return command(
          "GitWorkflowService.fetchWorktreeBaseCommit",
          input.cwd,
          () => git.fetchWorktreeBaseCommit(input),
          (jj) => jj.fetchWorktreeBaseCommit(input),
        );
      },
    ),
    resolveDefaultBranchName: Effect.fn("GitWorkflowService.resolveDefaultBranchName")(
      function (cwd, remoteName) {
        return command(
          "GitWorkflowService.resolveDefaultBranchName",
          cwd,
          () => git.resolveDefaultBranchName(cwd, remoteName),
          (_workflow, driver) =>
            driver
              .resolveDefaultBookmark(cwd)
              .pipe(jjCommandError("GitWorkflowService.resolveDefaultBranchName", cwd)),
        );
      },
    ),
    removeWorktree: Effect.fn("GitWorkflowService.removeWorktree")(function* (input) {
      // Bare Git repositories and legacy Git worktrees under jj projects must remain removable.
      const operation = "GitWorkflowService.removeWorktree";
      const detectWorkspace = (cwd: string) =>
        registry.detect({ cwd }).pipe(
          Effect.mapError(
            (cause) =>
              new GitCommandError({
                operation,
                command: "vcs-route",
                cwd,
                detail: detectionDetail(cause, "Failed to detect the workspace repository."),
                cause,
              }),
          ),
        );
      if (jjServices && (yield* detectWorkspace(input.cwd))?.kind === "jj") {
        const workspace = yield* detectWorkspace(input.path);
        if (workspace?.kind !== "git") return yield* jjServices.workflow.removeWorktree(input);
      }
      return yield* git.removeWorktree(input);
    }),
    pruneWorktrees: Effect.fn("GitWorkflowService.pruneWorktrees")(function (input) {
      return command(
        "GitWorkflowService.pruneWorktrees",
        input.cwd,
        () => git.pruneWorktrees(input),
        (jj) => jj.pruneWorktrees(input),
      );
    }),
    removeKeepingHead: Effect.fn("GitWorkflowService.removeKeepingHead")(function (input, removal) {
      // Jujutsu removal keeps commits reachable from a bookmark, so there is no head to record.
      return ensureGitCommand("GitWorkflowService.removeKeepingHead", input.path).pipe(
        Effect.flatMap((handle) =>
          handle.kind === "jj" ? removal : git.removeKeepingHead(input, removal),
        ),
      );
    }),
    findSavedWorktreeHead: Effect.fn("GitWorkflowService.findSavedWorktreeHead")(function (input) {
      return command(
        "GitWorkflowService.findSavedWorktreeHead",
        input.cwd,
        () => git.findSavedWorktreeHead(input),
        // Cleanup records what a legacy Git worktree under a jj project had checked out. jj cannot
        // open a detached commit that no branch reaches, so those use the thread's branch instead.
        (_workflow, driver) =>
          driver.ensureUsable("GitWorkflowService.findSavedWorktreeHead", input.cwd).pipe(
            jjCommandError("GitWorkflowService.findSavedWorktreeHead", input.cwd),
            Effect.flatMap(({ mainWorkspaceRoot }) =>
              git.findSavedWorktreeHead({ ...input, cwd: mainWorkspaceRoot }),
            ),
            Effect.map((saved) => (saved?.refName === saved?.savedRef ? null : saved)),
          ),
      );
    }),
    forgetWorktreeHead: Effect.fn("GitWorkflowService.forgetWorktreeHead")(function (input) {
      return command(
        "GitWorkflowService.forgetWorktreeHead",
        input.cwd,
        () => git.forgetWorktreeHead(input),
        (_workflow, driver) =>
          driver.ensureUsable("GitWorkflowService.forgetWorktreeHead", input.cwd).pipe(
            jjCommandError("GitWorkflowService.forgetWorktreeHead", input.cwd),
            Effect.flatMap(({ mainWorkspaceRoot }) =>
              git.forgetWorktreeHead({ ...input, cwd: mainWorkspaceRoot }),
            ),
          ),
      );
    }),
    deleteLocalBranch: Effect.fn("GitWorkflowService.deleteLocalBranch")(function (input) {
      return command(
        "GitWorkflowService.deleteLocalBranch",
        input.cwd,
        () => git.deleteLocalBranch(input),
        (jj) => jj.deleteLocalBranch(input),
      );
    }),
    createRef: Effect.fn("GitWorkflowService.createRef")(function (input, options) {
      return command(
        "GitWorkflowService.createRef",
        input.cwd,
        ({ repository }) =>
          input.switchRef
            ? withCheckout(repository.rootPath, git.createRef(input), options)
            : git.createRef(input),
        (jj, _driver, { repository }) =>
          input.switchRef
            ? withCheckout(repository.rootPath, jj.createRef(input), options)
            : jj.createRef(input),
      );
    }),
    switchRef: Effect.fn("GitWorkflowService.switchRef")(function (input, options) {
      return command(
        "GitWorkflowService.switchRef",
        input.cwd,
        ({ repository }) =>
          withCheckout(repository.rootPath, Effect.scoped(git.switchRef(input)), options),
        (jj, _driver, { repository }) =>
          withCheckout(repository.rootPath, jj.switchRef(input), options),
      );
    }),
    renameBranch: Effect.fn("GitWorkflowService.renameBranch")(function (input) {
      return workflow(
        "GitWorkflowService.renameBranch",
        input.cwd,
        () => git.renameBranch(input),
        (jj) => jj.renameBranch(input),
      );
    }),
  });
});

/** @public */
export const make = Effect.gen(function* () {
  const gitManager = yield* GitManager.GitManager;
  const workflow = yield* JjWorkflow.JjWorkflow;
  const driver = yield* JjVcsDriver.JjVcsDriver;
  return yield* makeWithGitManager(gitManager, { workflow, driver });
});

export const layer = Layer.effect(GitWorkflowService, make);

/**
 * Git-only workflow layer backed directly by `GitVcsDriver` without requiring `GitManager`
 * (pull-request / stacked-action operations fail if called).
 */
export const layerGitOnly = Layer.effect(
  GitWorkflowService,
  Effect.gen(function* () {
    const git = yield* GitVcsDriver.GitVcsDriver;
    const unsupported = (op: string) => Effect.die(`GitWorkflowService.layerGitOnly: ${op}`);
    return yield* makeWithGitManager({
      status: () => unsupported("status"),
      localStatus: () => unsupported("localStatus"),
      remoteStatus: () => unsupported("remoteStatus"),
      invalidateLocalStatus: () => Effect.void,
      invalidateRemoteStatus: () => Effect.void,
      invalidateStatus: () => Effect.void,
      resolvePullRequest: () => unsupported("resolvePullRequest"),
      preparePullRequestThread: () => unsupported("preparePullRequestThread"),
      runStackedAction: () => unsupported("runStackedAction"),
      createWorktree: (input, options) => git.createWorktree(input, options),
      prepareWorktreeCheckout: git.prepareWorktreeCheckout,
      updateWorktreeSubmodules: (input) => git.updateWorktreeSubmodules(input.worktreePath),
    });
  }),
);
