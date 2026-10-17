import * as Arr from "effect/Array";
import { type ProjectId, type ThreadId, trimAsciiWhitespace } from "@t3tools/contracts/baseSchemas";
import {
  GitManagerError,
  type GitCommandError,
  type GitActionProgressEvent,
  type GitRunStackedActionResult,
  type GitStackedAction,
  type GitManagerServiceError,
  type TextGenerationError,
} from "@t3tools/contracts/git";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { SourceControlWritingStyleSettings } from "@t3tools/contracts/settings";
import type { ChangeRequest } from "@t3tools/contracts/sourceControl";
import {
  historicalMessage,
  limitCommandOutput,
  renderHistory,
  selectHistory,
} from "@t3tools/provider-core/server/handoffBudget";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as ByteSize from "effect/ByteSize";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import {
  hasProjectSettingsOverrides,
  resolveProjectSettings,
} from "@t3tools/shared/projectSettings";
import {
  formatGeneratedBranchName,
  sanitizeBranchFragment,
  sanitizeFeatureBranchName,
} from "@t3tools/shared/git";
import type { ChangeRequestTerminology } from "@t3tools/source-control-core/shared/definition";
import { sourceControlDefinitions } from "./sourceControlDefinitions.ts";
import * as SourceControlProvider from "@t3tools/source-control-core/server/SourceControlProvider";
import * as SourceControlProviderRegistry from "./SourceControlProviderRegistry.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import {
  conventionalCommitsTextGenerationPolicy,
  customTextGenerationPolicy,
  repositoryConventionsTextGenerationPolicy,
} from "../textGeneration/TextGenerationPresets.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import type * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { graphemePrefix } from "@t3tools/shared/graphemes";
import { extractBranchNameFromRemoteRef } from "../git/remoteRefs.ts";

const SHORT_SHA_LENGTH = 7;
const TOAST_DESCRIPTION_MAX = 72;
const PR_THREAD_CONTEXT_BYTES = 16_000;
const NO_THREAD_CONTEXT = { history: undefined, producedBy: undefined };

export interface SourceControlTextGenerationSettings {
  readonly modelSelection: ModelSelection;
  readonly projectId: ProjectId | null;
  readonly style: SourceControlWritingStyleSettings;
}
type StripProgressContext<T> = T extends unknown ? Omit<T, "actionId" | "cwd" | "action"> : never;
export type GitActionProgressPayload = StripProgressContext<GitActionProgressEvent>;
type GitActionProgressEmitter = (event: GitActionProgressPayload) => Effect.Effect<void, never>;
interface OpenPrInfo {
  number: number;
  title: string;
  url: string;
  baseRefName: string;
  headRefName: string;
}

export interface PullRequestInfo extends OpenPrInfo, PullRequestHeadRemoteInfo {
  state: "open" | "closed" | "merged";
  isDraft?: boolean;
  closedAt?: string | null;
  mergedAt?: string | null;
  updatedAt: Option.Option<DateTime.Utc>;
  headSha?: string | undefined;
}

export interface ResolvedPullRequest {
  number: number;
  title: string;
  url: string;
  baseBranch: string;
  headBranch: string;
  state: "open" | "closed" | "merged";
}

export interface PullRequestHeadRemoteInfo {
  isCrossRepository?: boolean | undefined;
  headRepositoryNameWithOwner?: string | null | undefined;
  headRepositoryOwnerLogin?: string | null | undefined;
}

export interface BranchHeadContext {
  localBranch: string;
  headBranch: string;
  headSelectors: ReadonlyArray<string>;
  preferredHeadSelector: string;
  remoteName: string | null;
  headRemoteUrlKey: string | null;
  targetRemoteUrlKey: string | null;
  headRepositoryNameWithOwner: string | null;
  headRepositoryOwnerLogin: string | null;
  isCrossRepository: boolean;
}

export function pullRequestRepositoryKey(value: string): string | null {
  const link = sourceControlDefinitions.parseChangeRequestUrl(value)?.link;
  return link === undefined ? null : `${link.host}/${link.repository}`;
}

export function normalizePullRequestReference(reference: string): string {
  const url = reference.trim();
  // Git forbids ":" in branch names, so only a URL can match and lose its Unicode padding.
  if (/^https?:\/\//i.test(url)) return url;
  const trimmed = trimAsciiWhitespace(reference);
  const hashNumber = /^#(\d+)$/.exec(trimmed);
  return hashNumber?.[1] ?? trimmed;
}

export function toResolvedPullRequest(pr: {
  number: number;
  title: string;
  url: string;
  baseRefName: string;
  headRefName: string;
  state?: "open" | "closed" | "merged";
}): ResolvedPullRequest {
  return {
    number: pr.number,
    title: pr.title,
    url: pr.url,
    baseBranch: pr.baseRefName,
    headBranch: pr.headRefName,
    state: pr.state ?? "open",
  };
}

// Both names `resolvePullRequestWorktreeLocalBranchName` gives a fork pull request's branch.
export function isPullRequestWorktreeLocalBranchName(branch: string): boolean {
  return /^t3code[/-]pr-\d+[/-]/u.test(branch);
}

// Cleaning first also turns look-alikes such as the full-width slash into a plain one.
export const featureBranchNameFromSubject = (subject: string) =>
  sanitizeFeatureBranchName(formatGeneratedBranchName(subject).replaceAll("/", "-"));

export function resolvePullRequestWorktreeLocalBranchName(
  pullRequest: ResolvedPullRequest & PullRequestHeadRemoteInfo,
  localBranches: ReadonlySet<string>,
): string {
  if (!pullRequest.isCrossRepository) {
    return pullRequest.headBranch;
  }

  const sanitizedHeadBranch = sanitizeBranchFragment(pullRequest.headBranch).trim();
  const suffix = sanitizedHeadBranch.length > 0 ? sanitizedHeadBranch : "head";
  // Git cannot create a ref whose path is a parent or child of an existing one (`t3code` blocks `t3code/...`).
  const isCreatable = (name: string) =>
    !name
      .split("/")
      .slice(0, -1)
      .some((_, index, segments) => localBranches.has(segments.slice(0, index + 1).join("/"))) &&
    ![...localBranches].some((branch) => branch.startsWith(`${name}/`));
  const preferred = `t3code/pr-${pullRequest.number}/${suffix}`;
  if (isCreatable(preferred)) {
    return preferred;
  }
  const flat = `t3code-pr-${pullRequest.number}-${suffix.replaceAll("/", "-")}`;
  for (let attempt = 1; ; attempt++) {
    const candidate = attempt === 1 ? flat : `${flat}-${attempt}`;
    if (isCreatable(candidate)) {
      return candidate;
    }
  }
}

function parseRepositoryNameWithOwnerFromRemoteUrl(
  url: string | null,
  provider?: Pick<
    SourceControlProvider.SourceControlProvider["Service"],
    "repositoryNameFromRemoteUrl"
  >,
): string | null {
  const trimmed = url?.trim() ?? "";
  if (trimmed.length === 0) return null;
  return (
    provider?.repositoryNameFromRemoteUrl?.(trimmed) ??
    SourceControlProvider.repositoryPathFromRemoteUrl(trimmed)
  );
}

function parseRepositoryOwnerLogin(nameWithOwner: string | null): string | null {
  const trimmed = nameWithOwner?.trim() ?? "";
  if (trimmed.length === 0) {
    return null;
  }
  // The first segment only: a nested path's owner is its top-level group. The full path
  // distinguishes subgroups.
  const [ownerLogin] = trimmed.split("/");
  const normalizedOwnerLogin = ownerLogin?.trim() ?? "";
  return normalizedOwnerLogin.length > 0 ? normalizedOwnerLogin : null;
}

function normalizeOptionalString(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeOptionalRepositoryNameWithOwner(value: string | null | undefined): string | null {
  const normalized = normalizeOptionalString(value);
  return normalized ? normalized.toLowerCase() : null;
}

function normalizeOptionalOwnerLogin(value: string | null | undefined): string | null {
  const normalized = normalizeOptionalString(value);
  return normalized ? normalized.toLowerCase() : null;
}

/** Null when the host did not name the repository the head lives in. */
export function resolveHeadRepositoryNameWithOwner(
  pullRequest: PullRequestHeadRemoteInfo,
): string | null {
  return normalizeOptionalString(pullRequest.headRepositoryNameWithOwner);
}

interface PullRequestHeadIdentity {
  readonly repositoryNameWithOwner: string | null;
  readonly ownerLogin: string | null;
}

function resolveExpectedHeadIdentity(
  headContext: Pick<BranchHeadContext, "headRepositoryNameWithOwner" | "headRepositoryOwnerLogin">,
): PullRequestHeadIdentity {
  const repositoryNameWithOwner = normalizeOptionalRepositoryNameWithOwner(
    headContext.headRepositoryNameWithOwner,
  );
  return {
    repositoryNameWithOwner,
    ownerLogin:
      normalizeOptionalOwnerLogin(headContext.headRepositoryOwnerLogin) ??
      parseRepositoryOwnerLogin(repositoryNameWithOwner),
  };
}

function resolvePullRequestHeadIdentity(pr: PullRequestInfo): PullRequestHeadIdentity {
  const repositoryNameWithOwner = normalizeOptionalRepositoryNameWithOwner(
    resolveHeadRepositoryNameWithOwner(pr),
  );
  return {
    repositoryNameWithOwner,
    ownerLogin:
      normalizeOptionalOwnerLogin(pr.headRepositoryOwnerLogin) ??
      parseRepositoryOwnerLogin(repositoryNameWithOwner),
  };
}

export function matchesBranchHeadContext(
  pr: PullRequestInfo,
  headContext: Pick<
    BranchHeadContext,
    "headBranch" | "headRepositoryNameWithOwner" | "headRepositoryOwnerLogin" | "isCrossRepository"
  >,
): boolean {
  if (pr.headRefName !== headContext.headBranch) {
    return false;
  }

  const expectedHead = resolveExpectedHeadIdentity(headContext);
  const pullRequestHead = resolvePullRequestHeadIdentity(pr);
  // A same-repo PR's head is the repository the host listed it from; the remote URL may
  // still carry that repository's name from before a rename.
  const isSameRepository = !headContext.isCrossRepository && pr.isCrossRepository === false;

  if (expectedHead.repositoryNameWithOwner) {
    if (pullRequestHead.repositoryNameWithOwner && !isSameRepository) {
      if (expectedHead.repositoryNameWithOwner !== pullRequestHead.repositoryNameWithOwner) {
        return false;
      }
    }
    if (expectedHead.ownerLogin && pullRequestHead.ownerLogin) {
      if (expectedHead.ownerLogin !== pullRequestHead.ownerLogin) {
        return false;
      }
    }
  }

  if (expectedHead.ownerLogin && pullRequestHead.ownerLogin) {
    if (expectedHead.ownerLogin !== pullRequestHead.ownerLogin) {
      return false;
    }
  }

  if (headContext.isCrossRepository) {
    if (pr.isCrossRepository === false) {
      return false;
    }
    if (
      (expectedHead.repositoryNameWithOwner || expectedHead.ownerLogin) &&
      !pullRequestHead.repositoryNameWithOwner &&
      !pullRequestHead.ownerLogin
    ) {
      return false;
    }
    return true;
  }

  if (pr.isCrossRepository === true) {
    if (
      (!expectedHead.repositoryNameWithOwner && !expectedHead.ownerLogin) ||
      (!pullRequestHead.repositoryNameWithOwner && !pullRequestHead.ownerLogin)
    ) {
      return false;
    }
  }

  return true;
}

export function toPullRequestInfo(summary: ChangeRequest): PullRequestInfo {
  return {
    number: summary.number,
    title: summary.title,
    url: summary.url,
    baseRefName: summary.baseRefName,
    headRefName: summary.headRefName,
    ...(summary.headSha !== undefined ? { headSha: summary.headSha } : {}),
    state: summary.state ?? "open",
    ...(summary.isDraft !== undefined ? { isDraft: summary.isDraft } : {}),
    closedAt: summary.closedAt ?? null,
    mergedAt: summary.mergedAt ?? null,
    updatedAt: summary.updatedAt,
    ...(summary.isCrossRepository !== undefined
      ? { isCrossRepository: summary.isCrossRepository }
      : {}),
    ...(summary.headRepositoryNameWithOwner !== undefined
      ? { headRepositoryNameWithOwner: summary.headRepositoryNameWithOwner }
      : {}),
    ...(summary.headRepositoryOwnerLogin !== undefined
      ? { headRepositoryOwnerLogin: summary.headRepositoryOwnerLogin }
      : {}),
  };
}
function limitContext(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars)}\n\n[truncated]`;
}

function shortenSha(sha: string | undefined): string | null {
  if (!sha) return null;
  return sha.slice(0, SHORT_SHA_LENGTH);
}

function truncateText(
  value: string | undefined,
  maxLength = TOAST_DESCRIPTION_MAX,
): string | undefined {
  if (!value) return undefined;
  if (value.length <= maxLength) return value;
  if (maxLength <= 3) return "...".slice(0, maxLength);
  return `${graphemePrefix(value, maxLength - 3).trimEnd()}...`;
}

function withDescription(title: string, description: string | undefined) {
  return description ? { title, description } : { title };
}

export function summarizeGitActionResult(
  result: Pick<GitRunStackedActionResult, "commit" | "push" | "pr">,
  terms: ChangeRequestTerminology,
): {
  title: string;
  description?: string;
} {
  if (result.pr.status === "created" || result.pr.status === "opened_existing") {
    const prNumber = result.pr.number ? ` #${result.pr.number}` : "";
    const title = `${result.pr.status === "created" ? "Created" : "Opened"} ${terms.shortLabel}${prNumber}`;
    return withDescription(title, truncateText(result.pr.title));
  }

  if (result.push.status === "pushed") {
    const shortSha = shortenSha(result.commit.commitSha);
    const branch = result.push.upstreamBranch ?? result.push.branch;
    const pushedCommitPart = shortSha ? ` ${shortSha}` : "";
    const branchPart = branch ? ` to ${branch}` : "";
    return withDescription(
      `Pushed${pushedCommitPart}${branchPart}`,
      truncateText(result.commit.subject),
    );
  }

  if (result.commit.status === "created") {
    const shortSha = shortenSha(result.commit.commitSha);
    const title = shortSha ? `Committed ${shortSha}` : "Committed changes";
    return withDescription(title, truncateText(result.commit.subject));
  }

  return { title: "Done" };
}

// A backstop for models that ignore the preset's lowercase instruction; acronyms and names like GitHub are left alone.
const CONVENTIONAL_CAPITALIZED_DESCRIPTION =
  /^([a-z]+(?:\([^)\n]*\))?!?: )([A-Z][a-z]*)(?![A-Za-z0-9])/;

function sanitizeCommitMessage(
  generated: {
    subject: string;
    body: string;
    branch?: string | undefined;
  },
  conventionalCommits: boolean,
): {
  subject: string;
  body: string;
  branch?: string | undefined;
} {
  const rawSubject = generated.subject.trim().split(/\r?\n/g)[0]?.trim() ?? "";
  const trimmedSubject = rawSubject.replace(/[.]+$/g, "").trim();
  const subject = conventionalCommits
    ? trimmedSubject.replace(
        CONVENTIONAL_CAPITALIZED_DESCRIPTION,
        (_, prefix: string, word: string) => prefix + word.toLowerCase(),
      )
    : trimmedSubject;
  const safeSubject =
    subject
      .slice(0, 72)
      .replace(/[\uD800-\uDBFF]$/u, "")
      .trimEnd() || "Update project files";
  return {
    subject: safeSubject,
    body: generated.body.trim(),
    ...(generated.branch !== undefined ? { branch: generated.branch } : {}),
  };
}

export interface CommitAndBranchSuggestion {
  subject: string;
  body: string;
  branch?: string | undefined;
  commitMessage: string;
}

export function isCommitAction(
  action: GitStackedAction,
): action is "commit" | "commit_push" | "commit_push_pr" {
  return action === "commit" || action === "commit_push" || action === "commit_push_pr";
}

export function formatCommitMessage(subject: string, body: string): string {
  const trimmedBody = body.trim();
  if (trimmedBody.length === 0) {
    return subject;
  }
  return `${subject}\n\n${trimmedBody}`;
}

export function parseCustomCommitMessage(raw: string): { subject: string; body: string } | null {
  const normalized = raw.replace(/\r\n/g, "\n").trim();
  if (normalized.length === 0) {
    return null;
  }

  const [firstLine, ...rest] = normalized.split("\n");
  const subject = firstLine?.trim() ?? "";
  if (subject.length === 0) {
    return null;
  }

  return {
    subject,
    // Drop blank lines around the body, but keep its first line's indentation (indented code).
    body: rest
      .join("\n")
      .replace(/^(?:[ \t]*\n)+/, "")
      .trimEnd(),
  };
}

export function headBranchProbe(
  provider: SourceControlProvider.SourceControlProvider["Service"],
  headSelectors: ReadonlyArray<string>,
  state: "open" | "all",
  ownerHeadSelector?: string,
) {
  return (
    provider.headBranchProbe?.({ headSelectors, state, ownerHeadSelector }) ?? {
      headSelectors,
      limit: state === "open" ? 1 : 20,
    }
  );
}

// A branch remote of "." tracks another local branch, which no change request can have as its head.
export function publishedRemoteName(branchRemote: string | null): string | null {
  return branchRemote === "." ? null : branchRemote;
}

function appendUnique(values: string[], next: string | null | undefined): void {
  const trimmed = trimAsciiWhitespace(next ?? "");
  if (trimmed.length === 0 || values.includes(trimmed)) {
    return;
  }
  values.push(trimmed);
}

/** Every service the shared step needs; the caller discharges them from its own context. */
export type ChangeRequestStepServices =
  | SecureRandom.SecureRandom
  | ServerSettings.ServerSettingsService
  | FileSystem.FileSystem
  | Path.Path
  | ProviderRegistry.ProviderRegistry
  | SourceControlProviderRegistry.SourceControlProviderRegistry
  | TextGeneration.TextGeneration
  | ProjectionStore.ProjectionStoreV2;

type ExecuteGit = GitVcsDriver.GitVcsDriver["Service"]["execute"];

/** A git config read that reports a missing key and a failed read alike as `null`. */
type ReadConfigValue = (cwd: string, key: string) => Effect.Effect<string | null, never>;

const readRepositoryInstructions = Effect.fn("GitManager.readRepositoryInstructions")(
  function* (cwd: string, fileName: string) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fileSystem.realPath(cwd);
    const instructionPath = yield* fileSystem.realPath(path.join(root, fileName));
    const relative = path.relative(root, instructionPath);
    if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
      return "";
    }
    const info = yield* fileSystem.stat(instructionPath);
    if (info.type !== "File" || info.size > ByteSize.bytes(20_000)) {
      return "";
    }
    return (yield* fileSystem.readFileString(instructionPath)).trim();
  },
  Effect.orElseSucceed(() => ""),
);

const readRecentCommitSubjects = (
  executeGit: ExecuteGit,
  cwd: string,
): Effect.Effect<ReadonlyArray<string>> =>
  executeGit({
    operation: "GitManager.readRecentCommitSubjects",
    cwd,
    args: [
      "log",
      "-n",
      "20",
      "--no-merges",
      "--no-show-signature",
      "--encoding=UTF-8",
      "--pretty=format:%s",
    ],
  }).pipe(
    Effect.map((result) =>
      result.stdout
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0),
    ),
    Effect.orElseSucceed(() => []),
  );

const resolveStylePolicy = Effect.fn("GitManager.resolveStylePolicy")(function* (
  executeGit: ExecuteGit,
  cwd: string,
  settings: SourceControlTextGenerationSettings,
) {
  switch (settings.style.mode) {
    case "conventional_commits":
      return conventionalCommitsTextGenerationPolicy;
    case "custom":
      return customTextGenerationPolicy(
        settings.style.customInstructions
          ? {
              commitInstructions: settings.style.customInstructions,
              changeRequestInstructions: settings.style.customInstructions,
            }
          : {},
      );
    case "repo_conventions": {
      const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
      const subjects = yield* readRecentCommitSubjects(executeGit, cwd);
      const agentInstructions = yield* readRepositoryInstructions(cwd, "AGENTS.md");
      const isClaudeWriter =
        settings.modelSelection.instanceId === "claudeAgent" ||
        (yield* providerRegistry.getProviders).some(
          (provider) =>
            provider.instanceId === settings.modelSelection.instanceId &&
            provider.driver === "claudeAgent",
        );
      const claudeInstructions = isClaudeWriter
        ? yield* readRepositoryInstructions(cwd, "CLAUDE.md")
        : "";
      const examples = [
        ...(agentInstructions ? [`Local AGENTS.md:\n${agentInstructions}`] : []),
        // CLAUDE.md is often a symlink or copy of AGENTS.md; skip the duplicate.
        ...(claudeInstructions && claudeInstructions !== agentInstructions
          ? [`Local CLAUDE.md:\n${claudeInstructions}`]
          : []),
        ...(subjects.length > 0
          ? [["Recent commit subjects from this repository:", ...subjects].join("\n")]
          : []),
      ].join("\n\n");
      if (!examples) {
        return repositoryConventionsTextGenerationPolicy;
      }
      return {
        ...repositoryConventionsTextGenerationPolicy,
        commitInstructions: `${repositoryConventionsTextGenerationPolicy.commitInstructions}\n\n${examples}`,
        changeRequestInstructions: `${repositoryConventionsTextGenerationPolicy.changeRequestInstructions}\n\n${examples}`,
      };
    }
  }
});

/** The reads a branch's head context needs; each reports a missing value and a failed read alike as `null`. */
export interface BranchHeadReads {
  readonly readConfigValue: ReadConfigValue;
  readonly readRemoteUrl: (cwd: string, remoteName: string) => Effect.Effect<string | null>;
  readonly readRemoteNames: (cwd: string) => Effect.Effect<ReadonlyArray<string>, GitCommandError>;
}

const resolveRemoteRepositoryContext = Effect.fn("resolveRemoteRepositoryContext")(function* (
  reads: BranchHeadReads,
  cwd: string,
  remoteName: string | null,
) {
  if (!remoteName) {
    return {
      remoteUrl: null,
      remoteUrlKey: null,
      repositoryNameWithOwner: null,
      ownerLogin: null,
    };
  }

  const remoteUrl = yield* reads.readRemoteUrl(cwd, remoteName);
  let repositoryNameWithOwner = parseRepositoryNameWithOwnerFromRemoteUrl(remoteUrl);
  const knownKind =
    remoteUrl === null ? undefined : sourceControlDefinitions.recognizeRemote(remoteUrl)?.kind;
  // A URL path the generic parser can't settle (a mount, percent escapes, or a known host's own
  // spelling such as TanStack Source's `@owner`) is the host's to read.
  if (
    remoteUrl !== null &&
    /^https?:\/\//iu.test(remoteUrl) &&
    ((repositoryNameWithOwner?.split("/").length ?? 0) > 2 ||
      repositoryNameWithOwner?.includes("%") ||
      (knownKind !== undefined && knownKind !== "unknown"))
  ) {
    const providers = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
    const provider =
      knownKind === undefined
        ? undefined
        : yield* (
            knownKind === "unknown" ? providers.resolve({ cwd }) : providers.get(knownKind)
          ).pipe(Effect.orElseSucceed(() => undefined));
    repositoryNameWithOwner = parseRepositoryNameWithOwnerFromRemoteUrl(remoteUrl, provider);
  }
  return {
    remoteUrl,
    remoteUrlKey: remoteUrl ? sourceControlDefinitions.repositoryKeyFromRemote(remoteUrl) : null,
    repositoryNameWithOwner,
    ownerLogin: parseRepositoryOwnerLogin(repositoryNameWithOwner),
  };
});

const resolveHeadAndOriginContexts = (
  reads: BranchHeadReads,
  cwd: string,
  remoteName: string | null,
) =>
  remoteName === "origin"
    ? resolveRemoteRepositoryContext(reads, cwd, "origin").pipe(
        Effect.map((origin) => [origin, origin] as const),
      )
    : Effect.all(
        [
          resolveRemoteRepositoryContext(reads, cwd, remoteName),
          resolveRemoteRepositoryContext(reads, cwd, "origin"),
        ],
        { concurrency: "unbounded" },
      );

// Whether the remote's host creates change requests in this remote's repository. A host's tools
// can let configuration, such as gh's default repository, name another one.
const targetsRemote = Effect.fn("targetsRemote")(function* (
  cwd: string,
  remoteName: string,
  remote: { readonly remoteUrl: string | null; readonly repositoryNameWithOwner: string | null },
) {
  const providers = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
  const provider =
    remote.remoteUrl === null ? null : sourceControlDefinitions.recognizeRemote(remote.remoteUrl);
  if (remote.remoteUrl === null || provider === null) return true;
  const context = { provider, remoteName, remoteUrl: remote.remoteUrl };
  const handle = yield* providers
    .resolveHandle({ cwd, context })
    .pipe(Effect.orElseSucceed(() => null));
  const createsChangeRequestsIn = handle?.provider.createsChangeRequestsIn;
  if (createsChangeRequestsIn === undefined) return true;
  return yield* createsChangeRequestsIn({
    cwd,
    context: handle?.context ?? context,
    repository: remote.repositoryNameWithOwner,
  });
});

// A short tracking ref that still starts with "refs/remotes/" does not show where the remote's
// name ends, so the branch's own configuration names the remote branch.
const readUpstreamBranchName = Effect.fn("readUpstreamBranchName")(function* (
  readConfigValue: ReadConfigValue,
  cwd: string,
  branch: string,
  upstreamRef: string,
  remoteName: string | null,
) {
  const mergeRef = upstreamRef.startsWith("refs/remotes/")
    ? yield* readConfigValue(cwd, `branch.${branch}.merge`)
    : null;
  return mergeRef?.startsWith("refs/heads/")
    ? mergeRef.slice("refs/heads/".length)
    : extractBranchNameFromRemoteRef(upstreamRef, { remoteName });
});

// An explicit `remoteName` comes with an `upstreamRef` built as `${remoteName}/${branchName}`.
export const resolveBranchHeadContext = Effect.fn("resolveBranchHeadContext")(function* (
  reads: BranchHeadReads,
  cwd: string,
  details: { branch: string; upstreamRef: string | null; remoteName?: string },
) {
  const branchRemote =
    details.remoteName ?? (yield* reads.readConfigValue(cwd, `branch.${details.branch}.remote`));
  const remoteName = publishedRemoteName(branchRemote);
  const headBranchFromUpstream =
    details.upstreamRef && branchRemote !== "."
      ? details.remoteName
        ? details.upstreamRef.slice(details.remoteName.length + 1)
        : yield* readUpstreamBranchName(
            reads.readConfigValue,
            cwd,
            details.branch,
            details.upstreamRef,
            remoteName,
          )
      : "";
  const headBranch = headBranchFromUpstream.length > 0 ? headBranchFromUpstream : details.branch;
  const shouldProbeLocalBranchSelector =
    headBranchFromUpstream.length === 0 || headBranch === details.branch;

  const [remoteRepository, originRepository] = yield* resolveHeadAndOriginContexts(
    reads,
    cwd,
    remoteName,
  );

  // With no origin to compare against, the only remote is the repository change requests
  // are created in unless the host's own configuration names another, so a branch on it is
  // not a fork. With several remotes, or with that other target, it may still be a fork.
  const isOnlyRemote =
    remoteName !== null &&
    remoteName !== "origin" &&
    originRepository.remoteUrlKey === null &&
    (yield* reads.readRemoteNames(cwd).pipe(
      Effect.map((remotes) => remotes.length),
      Effect.orElseSucceed(() => 0),
    )) === 1 &&
    (yield* targetsRemote(cwd, remoteName, remoteRepository));
  const isForeignRemote = remoteName !== null && remoteName !== "origin" && !isOnlyRemote;

  const isCrossRepository =
    (remoteRepository.repositoryNameWithOwner !== null &&
    originRepository.repositoryNameWithOwner !== null
      ? remoteRepository.repositoryNameWithOwner.toLowerCase() !==
        originRepository.repositoryNameWithOwner.toLowerCase()
      : isForeignRemote && remoteRepository.repositoryNameWithOwner !== null) ||
    // A fork as origin, with the host targeting another remote such as upstream.
    (remoteName !== null &&
      !isOnlyRemote &&
      remoteRepository.repositoryNameWithOwner !== null &&
      !(yield* targetsRemote(cwd, remoteName, remoteRepository)));

  const ownerHeadSelector =
    remoteRepository.ownerLogin && headBranch.length > 0
      ? `${remoteRepository.ownerLogin}:${headBranch}`
      : null;
  const remoteAliasHeadSelector =
    remoteName && headBranch.length > 0 ? `${remoteName}:${headBranch}` : null;
  const shouldProbeRemoteOwnedSelectors = isCrossRepository || isForeignRemote;

  const headSelectors: string[] = [];
  if (isCrossRepository && shouldProbeRemoteOwnedSelectors) {
    appendUnique(headSelectors, ownerHeadSelector);
    appendUnique(
      headSelectors,
      remoteAliasHeadSelector !== ownerHeadSelector ? remoteAliasHeadSelector : null,
    );
  }
  if (shouldProbeLocalBranchSelector) {
    appendUnique(headSelectors, details.branch);
  }
  appendUnique(headSelectors, headBranch !== details.branch ? headBranch : null);
  if (!isCrossRepository && shouldProbeRemoteOwnedSelectors) {
    appendUnique(headSelectors, ownerHeadSelector);
    appendUnique(
      headSelectors,
      remoteAliasHeadSelector !== ownerHeadSelector ? remoteAliasHeadSelector : null,
    );
  }

  return {
    localBranch: details.branch,
    headBranch,
    headSelectors,
    preferredHeadSelector: ownerHeadSelector && isCrossRepository ? ownerHeadSelector : headBranch,
    remoteName,
    headRemoteUrlKey:
      remoteRepository.remoteUrlKey ?? (remoteName === null ? originRepository.remoteUrlKey : null),
    targetRemoteUrlKey: originRepository.remoteUrlKey,
    headRepositoryNameWithOwner: remoteRepository.repositoryNameWithOwner,
    headRepositoryOwnerLogin: remoteRepository.ownerLogin,
    isCrossRepository,
  } satisfies BranchHeadContext;
});

// A branch whose upstream is on another forge than the checkout's remotes name (a TanStack
// Source companion in a GitHub checkout) has its pull request on that forge.
export const branchChangeRequestProvider = Effect.fn("branchChangeRequestProvider")(
  function* (input: {
    readonly cwd: string;
    readonly remoteName: string | null;
    readonly provider: SourceControlProvider.SourceControlProvider["Service"];
    readonly readRemoteUrl: (remoteName: string) => Effect.Effect<string | null>;
  }) {
    const { cwd, remoteName, provider } = input;
    if (remoteName === null) return provider;
    const remoteUrl = yield* input.readRemoteUrl(remoteName);
    const remoteProvider =
      remoteUrl === null ? null : sourceControlDefinitions.recognizeRemote(remoteUrl);
    if (
      remoteUrl === null ||
      remoteProvider === null ||
      remoteProvider.kind === "unknown" ||
      remoteProvider.kind === provider.kind
    )
      return provider;
    const providers = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
    return (yield* providers.resolveHandle({
      cwd,
      context: { provider: remoteProvider, remoteName, remoteUrl },
    })).provider;
  },
);

export const findOpenChangeRequest = Effect.fn("findOpenChangeRequest")(function* (
  provider: SourceControlProvider.SourceControlProvider["Service"],
  cwd: string,
  headContext: Pick<
    BranchHeadContext,
    | "headBranch"
    | "headSelectors"
    | "headRepositoryNameWithOwner"
    | "headRepositoryOwnerLogin"
    | "isCrossRepository"
  >,
  ownerHeadSelector?: string,
  baseBranch?: string,
) {
  const probe = headBranchProbe(provider, headContext.headSelectors, "open", ownerHeadSelector);
  for (const headSelector of probe.headSelectors) {
    const pullRequests = yield* provider.listChangeRequests({
      cwd,
      headSelector,
      state: "open",
      // Filtering by base happens after the host's limit, so one result can hide the match.
      limit: baseBranch === undefined ? probe.limit : Math.max(probe.limit, 20),
    });
    const firstPullRequest = pullRequests
      .map(toPullRequestInfo)
      .find(
        (pullRequest) =>
          matchesBranchHeadContext(pullRequest, headContext) &&
          (baseBranch === undefined || pullRequest.baseRefName === baseBranch),
      );
    if (firstPullRequest) {
      return {
        ...firstPullRequest,
        state: "open",
        updatedAt: Option.none(),
      } satisfies PullRequestInfo;
    }
  }

  return null;
});

export interface ChangeRequestVcsReads {
  /** Current ref/bookmark name; null means "no named line of work". */
  readonly refName: string | null;
  readonly hasUpstream: boolean;
  readonly upstreamRef: string | null;
  readonly readRangeContext: (
    cwd: string,
    baseRef: string,
  ) => Effect.Effect<GitVcsDriver.GitRangeContext, GitCommandError>;
  /** Raw execution against the repository's Git store, for PR-template detection. */
  readonly executeGit: ExecuteGit;
  /** Directory the hosting provider CLI runs in, the main workspace root under jj. */
  readonly providerCwd: string;
  /** Returns `null` only for an unset key; execution failures must propagate. */
  readonly readConfigValue: (
    cwd: string,
    key: string,
  ) => Effect.Effect<string | null, GitCommandError>;
  readonly resolvePrimaryRemoteName: (cwd: string) => Effect.Effect<string, GitCommandError>;
  /** Returns the host's bare branch name (e.g. origin/main or refs/heads/main → main), or null. */
  readonly resolveRefName: (
    cwd: string,
    refName: string,
  ) => Effect.Effect<string | null, GitCommandError>;
  readonly resolveDefaultRefName: (
    cwd: string,
    remoteName: string,
  ) => Effect.Effect<string | null, GitCommandError>;
  readonly resolveRemoteTrackingCommit: (input: {
    readonly cwd: string;
    readonly refName: string;
    readonly fallbackRemoteName: string;
  }) => Effect.Effect<{ readonly commitSha: string }, GitCommandError>;
}

export const resolvePrBase = Effect.fn("resolvePrBase")(function* (
  reads: Pick<
    ChangeRequestVcsReads,
    | "providerCwd"
    | "readConfigValue"
    | "resolveRefName"
    | "resolvePrimaryRemoteName"
    | "resolveDefaultRefName"
  >,
  cwd: string,
  branch: string,
  upstreamRef: string | null,
  headContext: Pick<BranchHeadContext, "isCrossRepository" | "remoteName">,
) {
  const providers = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
  const configuredRef = yield* reads.readConfigValue(cwd, `branch.${branch}.t3-merge-base-ref`);
  if (configuredRef?.startsWith("refs/heads/") || configuredRef?.startsWith("refs/remotes/")) {
    const configuredBranch = yield* reads.resolveRefName(cwd, configuredRef);
    if (configuredBranch) return { baseBranch: configuredBranch, baseRef: configuredRef };
  }

  const configured =
    (yield* reads.readConfigValue(cwd, `branch.${branch}.t3-merge-base`)) ??
    (yield* reads.readConfigValue(cwd, `branch.${branch}.gh-merge-base`));
  if (configured) {
    const localRef = configured.startsWith("refs/") ? configured : `refs/heads/${configured}`;
    const localBranch = yield* reads.resolveRefName(cwd, localRef);
    if (localBranch) {
      const shadowsRemote =
        configured.includes("/") &&
        !configured.startsWith("refs/") &&
        (yield* reads.resolveRefName(cwd, `refs/remotes/${configured}`)) !== null;
      return {
        baseBranch: localBranch,
        baseRef: configured.startsWith("refs/") || shadowsRemote ? localRef : localBranch,
      };
    }
    if (configured.includes("/") && !configured.startsWith("refs/")) {
      const remoteRef = `refs/remotes/${configured}`;
      const remoteBranch = yield* reads.resolveRefName(cwd, remoteRef);
      if (remoteBranch) return { baseBranch: remoteBranch, baseRef: remoteRef };
    }
    const configuredBranch = yield* reads.resolveRefName(cwd, configured);
    if (configuredBranch) return { baseBranch: configuredBranch, baseRef: configuredBranch };
  }

  if (upstreamRef && !headContext.isCrossRepository) {
    const upstreamBranch = yield* readUpstreamBranchName(
      (configCwd, key) =>
        reads.readConfigValue(configCwd, key).pipe(Effect.orElseSucceed(() => null)),
      cwd,
      branch,
      upstreamRef,
      headContext.remoteName,
    );
    if (upstreamBranch.length > 0 && upstreamBranch !== branch) {
      return { baseBranch: upstreamBranch, baseRef: upstreamBranch };
    }
  }

  const defaultFromProvider = yield* providers.resolve({ cwd: reads.providerCwd }).pipe(
    Effect.flatMap((provider) => provider.getDefaultBranch({ cwd: reads.providerCwd })),
    Effect.orElseSucceed(() => null),
  );
  if (defaultFromProvider) {
    return { baseBranch: defaultFromProvider, baseRef: defaultFromProvider };
  }

  const defaultFromRemote = yield* reads.resolvePrimaryRemoteName(cwd).pipe(
    Effect.flatMap((remoteName) => reads.resolveDefaultRefName(cwd, remoteName)),
    Effect.orElseSucceed(() => null),
  );
  if (defaultFromRemote) {
    return { baseBranch: defaultFromRemote, baseRef: defaultFromRemote };
  }

  return { baseBranch: "main", baseRef: "main" };
});

const resolveBaseRangeRef = Effect.fn("resolveBaseRangeRef")(function* (
  reads: Pick<
    ChangeRequestVcsReads,
    "executeGit" | "resolvePrimaryRemoteName" | "resolveRemoteTrackingCommit"
  >,
  cwd: string,
  baseBranch: string,
) {
  if (baseBranch.startsWith("refs/")) return baseBranch;
  const remoteName = yield* reads
    .resolvePrimaryRemoteName(cwd)
    .pipe(Effect.orElseSucceed(() => null));
  if (remoteName) {
    const remote = yield* reads
      .resolveRemoteTrackingCommit({ cwd, refName: baseBranch, fallbackRemoteName: remoteName })
      .pipe(Effect.orElseSucceed(() => null));
    if (remote) return remote.commitSha;
  }
  // Without a tracking ref, Git resolves a short name to a tag before a local branch.
  return yield* reads
    .executeGit({
      operation: "ChangeRequestStep.resolveBaseRangeRef",
      cwd,
      args: ["rev-parse", "--verify", `refs/heads/${baseBranch}^{commit}`],
    })
    .pipe(
      Effect.map((result) => result.stdout.trim()),
      Effect.orElseSucceed(() => baseBranch),
    );
});

/**
 * The commit message (and, for a feature-branch action, the branch name) a stacked action commits
 * with. Only the working-copy context read is VCS-specific, so it is the one thing passed in.
 */
export const resolveCommitAndBranchSuggestion = Effect.fn("resolveCommitAndBranchSuggestion")(
  function* (input: {
    readonly cwd: string;
    readonly branch: string | null;
    readonly commitMessage?: string;
    /** When true, also produce a semantic feature branch name. */
    readonly includeBranch?: boolean;
    readonly filePaths?: readonly string[];
    readonly settings: SourceControlTextGenerationSettings;
    readonly executeGit: ExecuteGit;
    readonly prepareCommitContext: (
      cwd: string,
      filePaths?: readonly string[],
      options?: { readonly includePatch?: boolean },
    ) => Effect.Effect<GitVcsDriver.GitPreparedCommitContext | null, GitCommandError>;
  }): Effect.fn.Return<
    CommitAndBranchSuggestion | null,
    GitCommandError | TextGenerationError,
    | TextGeneration.TextGeneration
    | ProviderRegistry.ProviderRegistry
    | FileSystem.FileSystem
    | Path.Path
  > {
    const textGeneration = yield* TextGeneration.TextGeneration;
    const customCommit = parseCustomCommitMessage(input.commitMessage ?? "");
    const context = yield* input.prepareCommitContext(input.cwd, input.filePaths, {
      includePatch: customCommit === null,
    });
    if (!context) {
      return null;
    }

    if (customCommit) {
      return {
        subject: customCommit.subject,
        body: customCommit.body,
        ...(input.includeBranch
          ? { branch: featureBranchNameFromSubject(customCommit.subject) }
          : {}),
        commitMessage: formatCommitMessage(customCommit.subject, customCommit.body),
      };
    }

    const policy = yield* resolveStylePolicy(input.executeGit, input.cwd, input.settings);

    const generated = yield* textGeneration
      .generateCommitMessage({
        cwd: input.cwd,
        branch: input.branch,
        stagedSummary: limitContext(context.stagedSummary, 8_000),
        stagedPatch: limitContext(context.stagedPatch, 50_000),
        ...(input.includeBranch ? { includeBranch: true } : {}),
        ...(policy ? { policy } : {}),
        modelSelection: input.settings.modelSelection,
        projectId: input.settings.projectId,
      })
      .pipe(
        Effect.map((result) =>
          sanitizeCommitMessage(result, policy?.kind === "conventional_commits"),
        ),
      );

    return {
      subject: generated.subject,
      body: generated.body,
      ...(generated.branch !== undefined ? { branch: generated.branch } : {}),
      commitMessage: formatCommitMessage(generated.subject, generated.body),
    };
  },
);

const readThreadContext = Effect.fnUntraced(
  function* (threadId: ThreadId | undefined) {
    if (threadId === undefined) return NO_THREAD_CONTEXT;
    const threads = yield* ProjectionStore.ProjectionStoreV2;
    const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
    const { thread, runs, visibleItems, history, unreadItems } =
      yield* threads.getPullRequestThreadContext(threadId);
    const selected = selectHistory({
      messages: history.flatMap((item) => historicalMessage(limitCommandOutput(item)) ?? []),
      coverage: "Digest of the thread that made this change, oldest first.",
      omittedItems: unreadItems,
      budget: PR_THREAD_CONTEXT_BYTES,
    });
    // A thread can switch models mid-way, and a fork inherits its ancestors' history; credit
    // every model behind a turn still visible here. Ancestor runs are best-effort.
    const visibleRunIds = new Set(visibleItems.flatMap((item) => item.runId ?? []));
    const ancestorRuns = yield* Effect.forEach(
      new Set(visibleItems.flatMap((item) => (item.threadId === threadId ? [] : item.threadId))),
      (ancestorId) =>
        threads.getThreadRecords(ancestorId, ["runs"]).pipe(
          Effect.map((records) => records.runs),
          Effect.orElseSucceed(() => []),
        ),
    );
    // Visibility already hides local rollbacks; an ancestor's later rollback leaves the fork's
    // inherited work in place. A queued run shows its message before it starts.
    const runSelections = [...runs, ...ancestorRuns.flat()]
      .filter((run) => visibleRunIds.has(run.id) && run.startedAt !== null)
      .map((run) => run.modelSelection);
    const providers = yield* providerRegistry.getProviders;
    const producedBy = Arr.dedupeWith(
      (runSelections.length > 0 ? runSelections : [thread.modelSelection]).map(
        ({ instanceId, model }) => {
          // The instance's displayName is a user label (often an account), not the harness.
          // Default instances are named after their driver; a removed custom one names nothing.
          const harness =
            PROVIDER_DISPLAY_NAMES[
              providers.find((provider) => provider.instanceId === instanceId)?.driver ??
                ProviderDriverKind.make(instanceId)
            ];
          return harness === undefined ? { model } : { model, harness };
        },
      ),
      (left, right) => left.model === right.model && left.harness === right.harness,
    );
    return {
      producedBy,
      history:
        selected.messages.length === 0
          ? undefined
          : renderHistory(selected.messages, selected.context),
    };
  },
  (effect, threadId) =>
    effect.pipe(
      Effect.catch((error) =>
        Effect.logWarning("GitManager.readThreadContext failed", {
          threadId,
          errorTag: error._tag,
        }).pipe(Effect.as(NO_THREAD_CONTEXT)),
      ),
    ),
);

type ChangeRequestProvider = SourceControlProvider.SourceControlProvider["Service"];

export const generateChangeRequestContent = Effect.fn("generateChangeRequestContent")(
  function* (input: {
    readonly settings: SourceControlTextGenerationSettings;
    readonly cwd: string;
    readonly threadId?: ThreadId | undefined;
    readonly emit: GitActionProgressEmitter;
    readonly reads: Pick<
      ChangeRequestVcsReads,
      | "providerCwd"
      | "executeGit"
      | "readRangeContext"
      | "resolvePrimaryRemoteName"
      | "resolveRemoteTrackingCommit"
    >;
    readonly provider: ChangeRequestProvider;
    readonly baseBranch: string;
    readonly baseRef: string;
    readonly headBranch: string;
  }) {
    const { cwd, reads, settings, provider } = input;
    const textGeneration = yield* TextGeneration.TextGeneration;
    const terms = sourceControlDefinitions.get(provider.kind).changeRequest;
    yield* input.emit({
      kind: "phase_started",
      phase: "pr",
      label: `Generating ${terms.shortLabel} content...`,
    });
    const baseRangeRef = yield* resolveBaseRangeRef(reads, cwd, input.baseRef);
    const { rangeContext, policy, changeRequestTemplate, thread } = yield* Effect.all(
      {
        rangeContext: reads.readRangeContext(cwd, baseRangeRef),
        policy: resolveStylePolicy(reads.executeGit, cwd, settings),
        changeRequestTemplate:
          settings.style.followChangeRequestTemplates && provider.readChangeRequestTemplate
            ? provider
                .readChangeRequestTemplate({ cwd: reads.providerCwd, treeish: baseRangeRef })
                .pipe(Effect.map(Option.getOrUndefined))
            : Effect.undefined,
        thread: readThreadContext(input.threadId),
      },
      { concurrency: "unbounded" },
    );
    const { history: threadContext, producedBy } = thread;

    return yield* textGeneration.generatePrContent({
      cwd,
      baseBranch: input.baseBranch,
      headBranch: input.headBranch,
      commitSummary: limitContext(rangeContext.commitSummary, 20_000),
      diffSummary: limitContext(rangeContext.diffSummary, 20_000),
      diffPatch: limitContext(rangeContext.diffPatch, 60_000),
      ...(changeRequestTemplate ? { changeRequestTemplate } : {}),
      ...(threadContext ? { threadContext } : {}),
      producedBy,
      ...(policy ? { policy } : {}),
      modelSelection: settings.modelSelection,
      projectId: settings.projectId,
    });
  },
);

export const openChangeRequest = Effect.fn("openChangeRequest")(function* <
  E extends { readonly _tag: string },
>(input: {
  readonly cwd: string;
  readonly providerCwd: string;
  readonly tempDir: string;
  readonly emit: GitActionProgressEmitter;
  readonly provider: ChangeRequestProvider;
  readonly headContext: Pick<
    BranchHeadContext,
    "headBranch" | "preferredHeadSelector" | "isCrossRepository" | "headRepositoryNameWithOwner"
  >;
  readonly baseBranch: string;
  readonly content: { readonly title: string; readonly body: string };
  readonly draft: boolean;
  /** Reads the new change request back when the host's reply did not describe it. */
  readonly findCreated: Effect.Effect<PullRequestInfo | null, E>;
}) {
  const { cwd, provider, headContext, baseBranch, content } = input;
  const random = yield* SecureRandom.SecureRandom;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const terms = sourceControlDefinitions.get(provider.kind).changeRequest;
  const uuid = yield* random.uuidV4().pipe(
    Effect.mapError(
      (cause) =>
        new GitManagerError({
          operation: "randomUUIDv4",
          cwd,
          detail: "Failed to generate Git operation identifier.",
          cause,
        }),
    ),
  );
  const bodyFile = path.join(input.tempDir, `t3code-pr-body-${process.pid}-${uuid}.md`);
  yield* fileSystem.writeFileString(bodyFile, content.body).pipe(
    Effect.mapError(
      (cause) =>
        new GitManagerError({
          operation: "runPrStep",
          cwd,
          reason: "body-not-written",
          detail: "Failed to write pull request body temp file.",
          cause,
        }),
    ),
  );
  yield* input.emit({
    kind: "phase_started",
    phase: "pr",
    label: `Creating ${terms.singular}...`,
  });
  const answered = yield* provider
    .createChangeRequest({
      cwd: input.providerCwd,
      baseRefName: baseBranch,
      headSelector: headContext.preferredHeadSelector,
      ...(provider.kind === "gitlab" &&
      headContext.isCrossRepository &&
      headContext.headRepositoryNameWithOwner
        ? {
            source: {
              repository: headContext.headRepositoryNameWithOwner,
              refName: headContext.headBranch,
            },
          }
        : {}),
      title: content.title,
      bodyFile,
      ...(input.draft ? { draft: true } : {}),
    })
    .pipe(Effect.ensuring(fileSystem.remove(bodyFile).pipe(Effect.ignore)));

  // The PR already exists at this point, so a failed lookup only loses its metadata.
  const created =
    answered === undefined
      ? yield* input.findCreated.pipe(
          Effect.catch((error) =>
            Effect.logWarning("GitManager.runPrStep lookup after create failed", {
              provider: provider.kind,
              errorTag: error._tag,
            }).pipe(Effect.as(null)),
          ),
        )
      : answered;
  if (!created) {
    return {
      status: "created" as const,
      baseBranch,
      headBranch: headContext.headBranch,
      title: content.title,
    };
  }

  return {
    status: "created" as const,
    url: created.url,
    number: created.number,
    baseBranch: created.baseRefName,
    headBranch: created.headRefName,
    title: created.title,
    ...(created.isDraft === undefined ? {} : { isDraft: created.isDraft }),
    ...(answered?.intoDefaultBranch === undefined
      ? {}
      : { intoDefaultBranch: answered.intoDefaultBranch }),
  };
});

/** The shared head reads over a change request step's colocated Git store. */
const changeRequestHeadReads = (reads: ChangeRequestVcsReads): BranchHeadReads => {
  const readConfigValue: ReadConfigValue = (cwd, key) =>
    reads.readConfigValue(cwd, key).pipe(Effect.orElseSucceed(() => null));
  return {
    readConfigValue,
    readRemoteUrl: (cwd, remoteName) => readConfigValue(cwd, `remote.${remoteName}.url`),
    readRemoteNames: (cwd) =>
      reads
        .executeGit({
          operation: "ChangeRequestStep.readRemoteNames",
          cwd,
          args: ["remote"],
          timeoutMs: 5_000,
        })
        .pipe(
          Effect.map((result) =>
            result.stdout
              .split("\n")
              .map((name) => name.trim())
              .filter((name) => name.length > 0),
          ),
        ),
  };
};

export const runChangeRequestStep = Effect.fn("runChangeRequestStep")(function* (input: {
  readonly settings: SourceControlTextGenerationSettings;
  readonly cwd: string;
  /** Used when `reads.refName` is null. */
  readonly fallbackRefName: string | null;
  readonly threadId?: ThreadId | undefined;
  readonly tempDir: string;
  readonly emit: GitActionProgressEmitter;
  readonly reads: ChangeRequestVcsReads;
}): Effect.fn.Return<
  GitRunStackedActionResult["pr"],
  GitManagerServiceError,
  | SourceControlProviderRegistry.SourceControlProviderRegistry
  | TextGeneration.TextGeneration
  | ProviderRegistry.ProviderRegistry
  | FileSystem.FileSystem
  | Path.Path
  | SecureRandom.SecureRandom
  | ProjectionStore.ProjectionStoreV2
> {
  const { cwd, reads } = input;
  const providers = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
  const checkoutProvider = yield* providers.resolve({ cwd: reads.providerCwd });
  const branch = reads.refName ?? input.fallbackRefName;
  if (!branch) {
    return yield* new GitManagerError({
      operation: "runPrStep",
      cwd,
      reason: "detached-head",
      detail: "Cannot create a pull request from detached HEAD.",
    });
  }
  if (!reads.hasUpstream) {
    return yield* new GitManagerError({
      operation: "runPrStep",
      cwd,
      reason: "not-pushed",
      detail: "Current branch has not been pushed. Push before creating a PR.",
    });
  }

  const headReads = changeRequestHeadReads(reads);
  const headContext = yield* resolveBranchHeadContext(headReads, cwd, {
    branch,
    upstreamRef: reads.upstreamRef,
  });
  const provider = yield* branchChangeRequestProvider({
    cwd: reads.providerCwd,
    remoteName: headContext.remoteName,
    provider: checkoutProvider,
    readRemoteUrl: (remoteName) => headReads.readRemoteUrl(cwd, remoteName),
  });

  const existing = yield* findOpenChangeRequest(provider, reads.providerCwd, headContext);
  if (existing) {
    return {
      status: "opened_existing" as const,
      url: existing.url,
      number: existing.number,
      baseBranch: existing.baseRefName,
      headBranch: existing.headRefName,
      title: existing.title,
    };
  }

  const { baseBranch, baseRef } = yield* resolvePrBase(
    reads,
    cwd,
    branch,
    reads.upstreamRef,
    headContext,
  );
  if (baseBranch === headContext.headBranch && !headContext.isCrossRepository) {
    return yield* new GitManagerError({
      operation: "runPrStep",
      cwd,
      reason: "head-is-base",
      detail: "The head and base of the pull request are the same bookmark.",
    });
  }
  const content = yield* generateChangeRequestContent({
    settings: input.settings,
    cwd,
    threadId: input.threadId,
    emit: input.emit,
    reads,
    provider,
    baseBranch,
    baseRef,
    headBranch: headContext.headBranch,
  });
  return yield* openChangeRequest({
    cwd,
    providerCwd: reads.providerCwd,
    tempDir: input.tempDir,
    emit: input.emit,
    provider,
    headContext,
    baseBranch,
    content,
    draft: false,
    findCreated: findOpenChangeRequest(
      provider,
      reads.providerCwd,
      headContext,
      undefined,
      baseBranch,
    ),
  });
});

export const readProjectSettings = Effect.fnUntraced(function* (input: {
  readonly cwd: string;
  readonly threadId?: ThreadId | undefined;
  readonly projectId?: ProjectId | undefined;
}) {
  const serverSettingsService = yield* ServerSettings.ServerSettingsService;
  const settings = yield* serverSettingsService.getSettings;
  if (!hasProjectSettingsOverrides(settings)) {
    return { settings, projectId: null };
  }
  // Source-control helpers also run without orchestration in the CLI and focused tests.
  const threads = yield* Effect.serviceOption(ProjectionStore.ProjectionStoreV2);
  const projects = yield* Effect.serviceOption(ProjectStore.ProjectStoreV2);
  const threadProjectId =
    input.threadId !== undefined && Option.isSome(threads)
      ? yield* threads.value.getThreadShell(input.threadId).pipe(
          Effect.map((thread) => thread?.projectId ?? null),
          Effect.orElseSucceed(() => null),
        )
      : null;
  const projectId =
    threadProjectId ??
    input.projectId ??
    (Option.isSome(projects)
      ? yield* projects.value.findActiveByWorkspaceRoot(input.cwd).pipe(
          Effect.map((project) => Option.getOrNull(project)?.projectId ?? null),
          Effect.orElseSucceed(() => null),
        )
      : null);
  return { settings: resolveProjectSettings(settings, projectId).settings, projectId };
});

/**
 * Environment settings with the acting project's overrides applied, resolved to the writer model
 * and style both the commit and the change-request phases generate with.
 */
export const resolveTextGenerationSettings = Effect.fn("resolveTextGenerationSettings")(
  function* (input: {
    readonly operation: string;
    readonly cwd: string;
    readonly threadId?: ThreadId | undefined;
    readonly projectId?: ProjectId | undefined;
  }): Effect.fn.Return<
    SourceControlTextGenerationSettings,
    GitManagerError,
    ServerSettings.ServerSettingsService | ProviderRegistry.ProviderRegistry
  > {
    const providerRegistry = yield* ProviderRegistry.ProviderRegistry;

    return yield* Effect.gen(function* () {
      const { settings: projectSettings, projectId } = yield* readProjectSettings(input);

      if (projectSettings.sourceControlWriterModelSelection === null) {
        return {
          modelSelection: projectSettings.textGenerationModelSelection,
          projectId,
          style: projectSettings.sourceControlWritingStyle,
        };
      }
      const providers = yield* providerRegistry.getProviders;
      return {
        modelSelection: ServerSettings.resolveSourceControlWriterModelSelection(
          projectSettings,
          providers,
          projectId,
        ),
        projectId,
        style: projectSettings.sourceControlWritingStyle,
      };
    }).pipe(
      Effect.mapError(
        (cause) =>
          new GitManagerError({
            operation: input.operation,
            cwd: input.cwd,
            detail: "Failed to get server settings.",
            cause,
          }),
      ),
    );
  },
);
