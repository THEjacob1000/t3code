import type {
  GitRunStackedActionInput,
  GitStackedAction,
  VcsStatusResult,
} from "@t3tools/contracts/git";
import { resolveVcsUnsupportedReason, type VcsTerminology } from "@t3tools/shared/vcs";
import { type ChangeRequestTerminology, sourceControlClients } from "../sourceControlClients.ts";
import { mSource, msg, select, part } from "gt-i18n";
import type { M } from "gt-i18n";

export type GitActionSurface = "web" | "mobile";

export type GitActionIconName = "commit" | "push" | "pr";

export type GitDialogAction = "commit" | "push" | "create_pr";

export interface GitActionMenuItem {
  id: "commit" | "push" | "pr";
  label: string;
  disabled: boolean;
  icon: GitActionIconName;
  kind: "open_dialog" | "open_pr";
  dialogAction?: GitDialogAction;
}

export interface GitQuickAction {
  label: string;
  disabled: boolean;
  kind: "run_action" | "run_pull" | "open_pr" | "open_publish" | "show_hint";
  action?: GitStackedAction;
  hint?: string;
}

export interface DefaultBranchActionDialogCopy {
  title: string;
  description: string;
  continueLabel: string;
}

export type DefaultBranchConfirmableAction =
  | "push"
  | "create_pr"
  | "commit_push"
  | "commit_push_pr";

export type GitActionRequestInput = Pick<
  GitRunStackedActionInput,
  "action" | "commitMessage" | "featureBranch" | "expectedBranch" | "filePaths"
>;

export function changeRequestTerminologyFor(
  gitStatus: VcsStatusResult | null,
): ChangeRequestTerminology {
  return sourceControlClients.get(gitStatus?.sourceControlProvider?.kind).changeRequest;
}

export function buildMenuItems(
  gitStatus: VcsStatusResult | null,
  isBusy: boolean,
  hasOriginRemote = true,
  resolve: M = mSource,
  surface: GitActionSurface = "mobile",
): GitActionMenuItem[] {
  if (!gitStatus) return [];
  const blocked = isBusy || resolveVcsUnsupportedReason(gitStatus) !== null;
  const terminology = changeRequestTerminologyFor(gitStatus);

  const hasBranch = gitStatus.refName !== null;
  const hasChanges = gitStatus.hasWorkingTreeChanges;
  const hasOpenPr = gitStatus.pr?.state === "open";
  const isBehind = gitStatus.behindCount > 0;
  const canPush =
    !blocked &&
    hasBranch &&
    (surface === "web" || !hasChanges) &&
    !isBehind &&
    gitStatus.aheadCount > 0 &&
    hasOriginRemote;
  const canCreatePr =
    !blocked &&
    hasBranch &&
    !hasOpenPr &&
    !(surface === "mobile" && gitStatus.vcs?.kind === "jj" && hasChanges) &&
    (gitStatus.aheadOfDefaultCount ?? gitStatus.aheadCount) > 0 &&
    !isBehind &&
    hasOriginRemote;
  const items: GitActionMenuItem[] = [
    {
      id: "commit",
      label: resolve(msg({ context: "verb, git action" })`Commit`),
      disabled: blocked || !hasChanges,
      icon: "commit",
      kind: "open_dialog",
      dialogAction: "commit",
    },
  ];
  if (surface === "web" && !hasOriginRemote) return items;
  items.push({
    id: "push",
    label: resolve(msg({ context: "verb, git action" })`Push`),
    disabled: !canPush,
    icon: "push",
    kind: "open_dialog",
    dialogAction: "push",
  });
  if (surface === "web" && hasOpenPr) return items;
  items.push(
    hasOpenPr
      ? {
          id: "pr",
          label: resolve(
            msg`View ${select(
              { kind: changeRequestKind(terminology) },
              {
                pr: "PR",
                mr: "MR",
                generic: "change request",
                other: part`${{ shortLabel: terminology.shortLabel }}`,
              },
            )}`,
          ),
          disabled: blocked,
          icon: "pr",
          kind: "open_pr",
        }
      : {
          id: "pr",
          label: resolve(
            msg`Create ${select(
              { kind: changeRequestKind(terminology) },
              {
                pr: "PR",
                mr: "MR",
                generic: "change request",
                other: part`${{ shortLabel: terminology.shortLabel }}`,
              },
            )}`,
          ),
          disabled: !canCreatePr,
          icon: "pr",
          kind: "open_dialog",
          dialogAction: "create_pr",
        },
  );
  return items;
}

export function resolveQuickAction(
  gitStatus: VcsStatusResult | null,
  isBusy: boolean,
  isDefaultBranch = false,
  hasOriginRemote = true,
  resolve: M = mSource,
  surface: GitActionSurface = "mobile",
): GitQuickAction {
  const isJujutsu = gitStatus?.vcs?.kind === "jj";
  if (isBusy) {
    return {
      label: resolve(msg({ context: "verb, git action" })`Commit`),
      disabled: true,
      kind: "show_hint",
      hint: resolve(
        isJujutsu ? msg("Jujutsu action in progress.") : msg("Git action in progress."),
      ),
    };
  }

  if (!gitStatus) {
    return {
      label: resolve(msg({ context: "verb, git action" })`Commit`),
      disabled: true,
      kind: "show_hint",
      hint: resolve(msg("Git status is unavailable.")),
    };
  }

  const unsupportedReason = resolveVcsUnsupportedReason(gitStatus);
  if (unsupportedReason !== null) {
    return {
      label: resolve(msg({ context: "verb, git action" })`Commit`),
      disabled: true,
      kind: "show_hint",
      hint: unsupportedReason,
    };
  }

  const hasBranch = gitStatus.refName !== null;
  const hasChanges = gitStatus.hasWorkingTreeChanges;
  const hasOpenPr = gitStatus.pr?.state === "open";
  const isAhead = gitStatus.aheadCount > 0;
  const hasDefaultBranchDelta = (gitStatus.aheadOfDefaultCount ?? gitStatus.aheadCount) > 0;
  const isBehind = gitStatus.behindCount > 0;
  const isDiverged = isAhead && isBehind;
  const terminology = changeRequestTerminologyFor(gitStatus);

  const resting = (): GitQuickAction => ({
    label: resolve(msg({ context: "verb, git action" })`Commit`),
    disabled: true,
    kind: "show_hint",
    hint: resolve(
      isJujutsu
        ? msg("Bookmark is up to date. No action needed.")
        : msg("Branch is up to date. No action needed."),
    ),
  });

  const openPrOrRest = (): GitQuickAction => {
    if (surface === "web") return resting();
    return {
      label: resolve(
        msg`View ${select(
          { kind: changeRequestKind(terminology) },
          {
            pr: "PR",
            mr: "MR",
            generic: "change request",
            other: part`${{ shortLabel: terminology.shortLabel }}`,
          },
        )}`,
      ),
      disabled: false,
      kind: "open_pr",
    };
  };

  if (!hasBranch) {
    const kind = changeRequestKind(terminology);
    const changeRequest = terminology.shortLabelWithArticle;
    return {
      label: resolve(msg({ context: "verb, git action" })`Commit`),
      disabled: true,
      kind: "show_hint",
      hint: resolve(
        surface === "web"
          ? isJujutsu
            ? msg`No bookmark here: create one before pushing or opening a ${select(
                { kind },
                {
                  pr: "pull request",
                  mr: "merge request",
                  generic: "change request",
                  other: part`${{ request: terminology.singular }}`,
                },
              )}.`
            : msg`Create and checkout a ref before pushing or opening a ${select(
                { kind },
                {
                  pr: "pull request",
                  mr: "merge request",
                  generic: "change request",
                  other: part`${{ request: terminology.singular }}`,
                },
              )}.`
          : isJujutsu
            ? msg`${select(
                { kind },
                {
                  pr: "No bookmark here: create one before pushing or opening a PR.",
                  mr: "No bookmark here: create one before pushing or opening an MR.",
                  generic:
                    "No bookmark here: create one before pushing or opening a change request.",
                  other: part`No bookmark here: create one before pushing or opening ${{ changeRequest }}.`,
                },
              )}`
            : msg`${select(
                { kind },
                {
                  pr: "Create and checkout a branch before pushing or opening a PR.",
                  mr: "Create and checkout a branch before pushing or opening an MR.",
                  generic:
                    "Create and checkout a branch before pushing or opening a change request.",
                  other: part`Create and checkout a branch before pushing or opening ${{ changeRequest }}.`,
                },
              )}`,
      ),
    };
  }

  if (hasChanges) {
    if (isBehind || !hasOriginRemote) {
      return {
        label: resolve(msg({ context: "verb, git action" })`Commit`),
        disabled: false,
        kind: "run_action",
        action: "commit",
      };
    }
    if (hasOpenPr || isDefaultBranch) {
      return {
        label: resolve(msg("Commit & push")),
        disabled: false,
        kind: "run_action",
        action: "commit_push",
      };
    }
    return {
      label: resolve(
        msg`Commit, push & ${select(
          { kind: changeRequestKind(terminology) },
          {
            pr: "PR",
            mr: "MR",
            generic: "change request",
            other: part`${{ shortLabel: terminology.shortLabel }}`,
          },
        )}`,
      ),
      disabled: false,
      kind: "run_action",
      action: "commit_push_pr",
    };
  }

  const noRemoteAction = (): GitQuickAction => {
    if (surface === "web") {
      return {
        label: resolve(msg("Publish repository")),
        disabled: false,
        kind: "open_publish",
      };
    }
    return {
      label: resolve(msg({ context: "verb, git action" })`Push`),
      disabled: true,
      kind: "show_hint",
      hint: resolve(
        msg`${select(
          { kind: changeRequestKind(terminology) },
          {
            pr: 'Add an "origin" remote before pushing or creating a PR.',
            mr: 'Add an "origin" remote before pushing or creating an MR.',
            generic: 'Add an "origin" remote before pushing or creating a change request.',
            other: part`Add an "origin" remote before pushing or creating ${{ changeRequest: terminology.shortLabelWithArticle }}.`,
          },
        )}`,
      ),
    };
  };

  if (!gitStatus.hasUpstream) {
    if (!hasOriginRemote) {
      if (surface === "mobile" && hasOpenPr && !isAhead) return openPrOrRest();
      return noRemoteAction();
    }
    if (!isAhead) {
      if (hasOpenPr) return openPrOrRest();
      return {
        label: resolve(msg({ context: "verb, git action" })`Push`),
        disabled: true,
        kind: "show_hint",
        hint: resolve(
          isJujutsu ? msg("No local changes to push.") : msg("No local commits to push."),
        ),
      };
    }
  }

  if (gitStatus.hasUpstream && isDiverged) {
    return {
      label: resolve(
        isJujutsu ? msg("Sync bookmark") : surface === "web" ? msg("Sync ref") : msg("Sync branch"),
      ),
      disabled: true,
      kind: "show_hint",
      hint: resolve(
        isJujutsu
          ? msg("Bookmark has diverged from upstream. Rebase/merge first.")
          : msg("Branch has diverged from upstream. Rebase/merge first."),
      ),
    };
  }

  if (gitStatus.hasUpstream && isBehind) {
    return {
      label: resolve(msg({ context: "verb, git action" })`Pull`),
      disabled: false,
      kind: "run_pull",
    };
  }

  if (isAhead) {
    if (!hasOriginRemote) {
      return noRemoteAction();
    }
    if (hasOpenPr || isDefaultBranch) {
      return {
        label: resolve(msg({ context: "verb, git action" })`Push`),
        disabled: false,
        kind: "run_action",
        action: "push",
      };
    }
    return {
      label: resolve(
        msg`Push & create ${select(
          { kind: changeRequestKind(terminology) },
          {
            pr: "PR",
            mr: "MR",
            generic: "change request",
            other: part`${{ shortLabel: terminology.shortLabel }}`,
          },
        )}`,
      ),
      disabled: false,
      kind: "run_action",
      action: "create_pr",
    };
  }

  if (hasOpenPr && gitStatus.hasUpstream) return openPrOrRest();

  if (hasDefaultBranchDelta && !isDefaultBranch) {
    if (!hasOriginRemote) {
      return noRemoteAction();
    }
    return {
      label: resolve(
        msg`Create ${select(
          { kind: changeRequestKind(terminology) },
          {
            pr: "PR",
            mr: "MR",
            generic: "change request",
            other: part`${{ shortLabel: terminology.shortLabel }}`,
          },
        )}`,
      ),
      disabled: false,
      kind: "run_action",
      action: "create_pr",
    };
  }

  return resting();
}

export function getGitActionDisabledReason(
  input: {
    item: GitActionMenuItem;
    gitStatus: VcsStatusResult | null;
    isBusy: boolean;
    hasOriginRemote: boolean;
    surface?: GitActionSurface;
  },
  resolve: M = mSource,
): string | null {
  const { item, gitStatus, isBusy, hasOriginRemote, surface = "mobile" } = input;
  const isJujutsu = gitStatus?.vcs?.kind === "jj";
  if (!item.disabled) return null;
  if (isBusy) {
    return resolve(isJujutsu ? msg("Jujutsu action in progress.") : msg("Git action in progress."));
  }
  if (!gitStatus) return resolve(msg("Git status is unavailable."));
  const unsupportedReason = resolveVcsUnsupportedReason(gitStatus);
  if (unsupportedReason !== null) return unsupportedReason;

  const hasBranch = gitStatus.refName !== null;
  const hasChanges = gitStatus.hasWorkingTreeChanges;
  const hasOpenPr = gitStatus.pr?.state === "open";
  const isAhead = gitStatus.aheadCount > 0;
  const isBehind = gitStatus.behindCount > 0;
  const terminology = changeRequestTerminologyFor(gitStatus);

  if (item.id === "commit") {
    if (!hasChanges) {
      return resolve(
        isJujutsu
          ? surface === "web"
            ? msg("The working copy is clean. Make changes before committing.")
            : msg("Workspace is clean. Make changes before committing.")
          : msg("Worktree is clean. Make changes before committing."),
      );
    }
    return resolve(msg("Commit is currently unavailable."));
  }

  if (item.id === "push") {
    if (!hasBranch) {
      return resolve(
        isJujutsu
          ? msg("No bookmark here: create one before pushing.")
          : surface === "web"
            ? msg("Detached HEAD: check out a branch before pushing.")
            : msg("Detached HEAD: checkout a branch before pushing."),
      );
    }
    if (hasChanges && surface === "mobile") {
      return resolve(
        isJujutsu
          ? msg("Commit local changes before pushing.")
          : msg("Commit or stash local changes before pushing."),
      );
    }
    if (isBehind) {
      return resolve(
        isJujutsu
          ? msg("Bookmark is behind upstream. Pull/rebase before pushing.")
          : msg("Branch is behind upstream. Pull/rebase before pushing."),
      );
    }
    if (!hasOriginRemote) {
      return resolve(msg('Add an "origin" remote before pushing.'));
    }
    if (!isAhead) {
      return resolve(
        isJujutsu ? msg("No local changes to push.") : msg("No local commits to push."),
      );
    }
    return resolve(msg("Push is currently unavailable."));
  }

  if (hasOpenPr) {
    return resolve(msg`View ${{ shortLabel: terminology.shortLabel }} is currently unavailable.`);
  }
  const kind = changeRequestKind(terminology);
  if (!hasBranch) {
    return resolve(
      surface === "web"
        ? isJujutsu
          ? msg`No bookmark here: create one before creating a ${select(
              { kind },
              {
                pr: "pull request",
                mr: "merge request",
                generic: "change request",
                other: part`${{ request: terminology.singular }}`,
              },
            )}.`
          : msg`Detached HEAD: check out a branch before creating a ${select(
              { kind },
              {
                pr: "pull request",
                mr: "merge request",
                generic: "change request",
                other: part`${{ request: terminology.singular }}`,
              },
            )}.`
        : isJujutsu
          ? msg`${select(
              { kind },
              {
                pr: "No bookmark here: create one before creating a PR.",
                mr: "No bookmark here: create one before creating an MR.",
                generic: "No bookmark here: create one before creating a change request.",
                other: part`No bookmark here: create one before creating ${{ changeRequest: terminology.shortLabelWithArticle }}.`,
              },
            )}`
          : msg`${select(
              { kind },
              {
                pr: "Detached HEAD: checkout a branch before creating a PR.",
                mr: "Detached HEAD: checkout a branch before creating an MR.",
                generic: "Detached HEAD: checkout a branch before creating a change request.",
                other: part`Detached HEAD: checkout a branch before creating ${{ changeRequest: terminology.shortLabelWithArticle }}.`,
              },
            )}`,
    );
  }
  if (surface === "mobile" && isJujutsu && hasChanges) {
    return resolve(msg("Commit local changes before pushing."));
  }
  if (!hasOriginRemote) {
    return resolve(
      surface === "web"
        ? msg`Add an "origin" remote before creating a ${select(
            { kind },
            {
              pr: "pull request",
              mr: "merge request",
              generic: "change request",
              other: part`${{ request: terminology.singular }}`,
            },
          )}.`
        : msg`${select(
            { kind },
            {
              pr: 'Add an "origin" remote before creating a PR.',
              mr: 'Add an "origin" remote before creating an MR.',
              generic: 'Add an "origin" remote before creating a change request.',
              other: part`Add an "origin" remote before creating ${{ changeRequest: terminology.shortLabelWithArticle }}.`,
            },
          )}`,
    );
  }
  if ((gitStatus.aheadOfDefaultCount ?? gitStatus.aheadCount) <= 0) {
    return resolve(
      surface === "web"
        ? msg`No local ${select({ vcs: isJujutsu ? "jj" : "git" }, { jj: "changes", other: "commits" })} to include in a ${select(
            { kind },
            {
              pr: "pull request",
              mr: "merge request",
              generic: "change request",
              other: part`${{ request: terminology.singular }}`,
            },
          )}.`
        : msg`No local ${select({ vcs: isJujutsu ? "jj" : "git" }, { jj: "changes", other: "commits" })} to include in ${select(
            { kind },
            {
              pr: "a PR",
              mr: "an MR",
              generic: "a change request",
              other: part`${{ changeRequest: terminology.shortLabelWithArticle }}`,
            },
          )}.`,
    );
  }
  if (isBehind) {
    return resolve(
      surface === "web"
        ? msg`${select({ vcs: isJujutsu ? "jj" : "git" }, { jj: "Bookmark", other: "Branch" })} is behind upstream. Pull/rebase before creating a ${select(
            { kind },
            {
              pr: "pull request",
              mr: "merge request",
              generic: "change request",
              other: part`${{ request: terminology.singular }}`,
            },
          )}.`
        : msg`${select({ vcs: isJujutsu ? "jj" : "git" }, { jj: "Bookmark", other: "Branch" })} is behind upstream. Pull/rebase before creating ${select(
            { kind },
            {
              pr: "a PR",
              mr: "an MR",
              generic: "a change request",
              other: part`${{ changeRequest: terminology.shortLabelWithArticle }}`,
            },
          )}.`,
    );
  }
  return resolve(msg`Create ${{ shortLabel: terminology.shortLabel }} is currently unavailable.`);
}

/** Picks the whole sentence for the provider's term; English keeps `shortLabelWithArticle`. */
function changeRequestKind(
  terminology: ChangeRequestTerminology,
): "pr" | "mr" | "generic" | "other" {
  switch (terminology.shortLabelWithArticle) {
    case "a PR":
      return "pr";
    case "an MR":
      return "mr";
    case "a change request":
      return "generic";
    default:
      return "other";
  }
}

export function requiresDefaultBranchConfirmation(
  action: GitStackedAction,
  isDefaultBranch: boolean,
): boolean {
  if (!isDefaultBranch) return false;
  return (
    action === "push" ||
    action === "create_pr" ||
    action === "commit_push" ||
    action === "commit_push_pr"
  );
}

export function resolveDefaultBranchActionDialogCopy(
  input: {
    action: DefaultBranchConfirmableAction;
    branchName: string;
    includesCommit: boolean;
    terminology?: ChangeRequestTerminology;
    vcsTerminology?: VcsTerminology;
    surface?: GitActionSurface;
  },
  resolve: M = mSource,
): DefaultBranchActionDialogCopy {
  const branch = input.branchName;
  const terminology = input.terminology ?? changeRequestTerminologyFor(null);
  const { shortLabel } = terminology;
  const kind = changeRequestKind(terminology);
  const isJujutsu = input.vcsTerminology?.refNoun === "bookmark";
  const web = input.surface === "web";
  const refKind = isJujutsu ? "bookmark" : web ? "ref" : "branch";
  const actionIncludesRequest = input.action === "create_pr" || input.action === "commit_push_pr";
  const title = actionIncludesRequest
    ? input.includesCommit
      ? resolve(
          msg`Commit, push & create ${select({ kind }, { pr: "PR", mr: "MR", generic: "change request", other: part`${{ shortLabel }}` })} from default ${select({ refKind }, { bookmark: "bookmark", ref: "ref", other: "branch" })}?`,
        )
      : resolve(
          msg`Push & create ${select({ kind }, { pr: "PR", mr: "MR", generic: "change request", other: part`${{ shortLabel }}` })} from default ${select({ refKind }, { bookmark: "bookmark", ref: "ref", other: "branch" })}?`,
        )
    : input.includesCommit
      ? resolve(
          msg`Commit & push to default ${select({ refKind }, { bookmark: "bookmark", ref: "ref", other: "branch" })}?`,
        )
      : resolve(
          msg`Push to default ${select({ refKind }, { bookmark: "bookmark", ref: "ref", other: "branch" })}?`,
        );
  const opening = actionIncludesRequest
    ? input.includesCommit
      ? resolve(
          msg`This action will commit, push, and create ${select(
            { request: web ? "long" : "short" },
            {
              long: part`a ${select({ kind }, { pr: "pull request", mr: "merge request", generic: "change request", other: part`${{ requestNoun: terminology.singular }}` })}`,
              other: part`${select({ kind }, { pr: "a PR", mr: "an MR", generic: "a change request", other: part`${{ requestWithArticle: terminology.shortLabelWithArticle }}` })}`,
            },
          )} on "${{ branch }}".`,
        )
      : resolve(
          msg`This action will push local ${select({ vcs: isJujutsu ? "jj" : "git" }, { jj: "changes", other: "commits" })} and create ${select(
            { request: web ? "long" : "short" },
            {
              long: part`a ${select({ kind }, { pr: "pull request", mr: "merge request", generic: "change request", other: part`${{ requestNoun: terminology.singular }}` })}`,
              other: part`${select({ kind }, { pr: "a PR", mr: "an MR", generic: "a change request", other: part`${{ requestWithArticle: terminology.shortLabelWithArticle }}` })}`,
            },
          )} on "${{ branch }}".`,
        )
    : input.includesCommit
      ? resolve(msg`This action will commit and push changes on "${{ branch }}".`)
      : resolve(
          isJujutsu
            ? msg`This action will push local changes on "${{ branch }}".`
            : msg`This action will push local commits on "${{ branch }}".`,
        );
  const next = resolve(
    msg`${select(
      { refKind },
      {
        bookmark:
          "You can continue on this bookmark or create a feature bookmark and run the same action there.",
        ref: "You can continue on this ref or create a feature ref and run the same action there.",
        other:
          "You can continue on this branch or create a feature branch and run the same action there.",
      },
    )}`,
  );
  const continueLabel = actionIncludesRequest
    ? input.includesCommit
      ? resolve(
          msg`Commit, push & create ${select({ kind }, { pr: "PR", mr: "MR", generic: "change request", other: part`${{ shortLabel }}` })}`,
        )
      : resolve(
          msg`Push & create ${select({ kind }, { pr: "PR", mr: "MR", generic: "change request", other: part`${{ shortLabel }}` })}`,
        )
    : input.includesCommit
      ? resolve(msg`Commit & push to ${{ branch }}`)
      : resolve(msg`Push to ${{ branch }}`);
  return { title, description: `${opening} ${next}`, continueLabel };
}

export function resolveFeatureBranchUnavailableReason(
  input: {
    action: DefaultBranchConfirmableAction;
    branchName: string;
    hasWorkingTreeChanges: boolean;
    vcsTerminology?: VcsTerminology;
  },
  resolve: M = mSource,
): string | null {
  const branch = input.branchName;
  const isJujutsu = input.vcsTerminology?.refNoun === "bookmark";
  if (!input.hasWorkingTreeChanges) {
    return resolve(
      isJujutsu
        ? msg`There are no changes to commit, so a feature bookmark can't be named. Create a bookmark yourself or continue on ${{ branch }}.`
        : msg`There are no changes to commit, so a feature branch can't be named. Create a branch yourself or continue on ${{ branch }}.`,
    );
  }
  if (!isJujutsu && (input.action === "push" || input.action === "create_pr")) {
    return resolve(
      msg`This action doesn't commit your changes, so a feature branch can't be named. Create a branch yourself or continue on ${{ branch }}.`,
    );
  }
  return null;
}
