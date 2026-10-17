import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import {
  linkedPullRequestMenuIcon as resolveLinkedPullRequestMenuIcon,
  MAX_LINKED_PR_SUBTITLE_LENGTH,
  truncateEnd,
} from "@t3tools/client-runtime/thread-pull-requests";
import type { VcsStatusResult } from "@t3tools/contracts/git";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import { resolveVcsTerminology, resolveVcsUnsupportedReason } from "@t3tools/shared/vcs";
import type { GitQuickAction } from "@t3tools/client-runtime/state/vcs";
import { mSource, msg, part, plural } from "gt-react-native";

import type { AppSymbolName, SFSymbol } from "../../components/ui/AppSymbol";
import type { MessageResolver } from "../../i18n/messages";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";

export function linkedPullRequestMenuIcon(
  link: ThreadPullRequestLink,
): Extract<AppSymbolName, SFSymbol> {
  return resolveLinkedPullRequestMenuIcon(link);
}

export function linkedPullRequestMenuSubtitle(
  link: ThreadPullRequestLink,
  resolve: MessageResolver = mSource,
): string {
  if (link.snapshot === null) {
    return resolve(msg("Waiting for host state"));
  }
  return truncateEnd(
    `${pullRequestStatus(link.snapshot, resolve).label} · ${link.snapshot.title}`,
    MAX_LINKED_PR_SUBTITLE_LENGTH,
  );
}

export function compactMenuStatus(
  gitStatus: VcsStatusResult | null,
  resolve: MessageResolver = mSource,
): string {
  if (!gitStatus) {
    return resolve(msg("Checking status"));
  }
  if (!gitStatus.isRepo) {
    return resolve(msg("Not a repo"));
  }

  const parts: string[] = [];
  if (gitStatus.hasWorkingTreeChanges) {
    const fileCount = gitStatus.workingTree.fileCount ?? gitStatus.workingTree.files.length;
    parts.push(
      resolve(
        msg`${plural(
          { count: fileCount },
          {
            one: part`${{ count: fileCount }} changed`,
            other: part`${{ count: fileCount }} changed`,
          },
        )}`,
      ),
    );
  } else if (gitStatus.aheadCount === 0 && gitStatus.behindCount === 0) {
    parts.push(resolve(msg({ context: "git working tree has no changes" })`Clean`));
  }
  if (gitStatus.aheadCount > 0) {
    parts.push(
      resolve(
        msg`${plural(
          { count: gitStatus.aheadCount },
          {
            one: part`${{ count: gitStatus.aheadCount }} ahead`,
            other: part`${{ count: gitStatus.aheadCount }} ahead`,
          },
        )}`,
      ),
    );
  }
  if (gitStatus.behindCount > 0) {
    parts.push(
      resolve(
        msg`${plural(
          { count: gitStatus.behindCount },
          {
            one: part`${{ count: gitStatus.behindCount }} behind`,
            other: part`${{ count: gitStatus.behindCount }} behind`,
          },
        )}`,
      ),
    );
  }
  if (gitStatus.pr?.state === "open") {
    const { shortLabel } = sourceControlClients.get(
      gitStatus.sourceControlProvider?.kind,
    ).changeRequest;
    parts.push(`${shortLabel} #${gitStatus.pr.number}`);
  }

  return parts.join(" · ");
}

/**
 * The git menu's VCS nouns and gating. An unsupported repository disables every action and
 * shows its reason in place of the status line.
 */
export function resolveThreadGitVcsMenu(
  gitStatus: VcsStatusResult | null,
  context: {
    readonly hasThread: boolean;
    readonly isRepo: boolean;
    readonly repositoriesOnly: boolean;
    readonly tracksRepositories: boolean;
  },
  resolve: MessageResolver = mSource,
) {
  const usesBookmarks = resolveVcsTerminology(gitStatus).refNoun === "bookmark";
  const unsupportedReason = resolveVcsUnsupportedReason(gitStatus);
  const actionsSupported = unsupportedReason === null;
  const afterFirstMessage = resolve(msg("Available after the first message"));
  const unavailableQuickAction: GitQuickAction | null =
    unsupportedReason === null
      ? null
      : {
          label: usesBookmarks
            ? resolve(msg("Jujutsu unavailable"))
            : resolve(msg("Git unavailable")),
          disabled: true,
          kind: "show_hint",
          hint: unsupportedReason,
        };
  return {
    usesBookmarks,
    unsupportedReason,
    actionsSupported,
    unavailableQuickAction,
    title: usesBookmarks ? resolve(msg("Jujutsu controls")) : resolve(msg("Git controls")),
    review: {
      disabled:
        !actionsSupported || !(context.isRepo || context.repositoriesOnly) || !context.hasThread,
      subtitle: !context.hasThread
        ? afterFirstMessage
        : context.repositoriesOnly
          ? resolve(msg("Turn diffs"))
          : usesBookmarks
            ? resolve(msg("Turn diffs and workspace changes"))
            : resolve(msg("Turn diffs and worktree changes")),
    },
    more: {
      disabled: !actionsSupported || !context.hasThread,
      subtitle: !context.hasThread
        ? afterFirstMessage
        : context.repositoriesOnly
          ? resolve(msg("Repositories"))
          : context.tracksRepositories
            ? usesBookmarks
              ? resolve(msg("Commit, bookmarks, repositories"))
              : resolve(msg("Commit, branches, repositories"))
            : usesBookmarks
              ? resolve(msg("Commit, files, bookmarks"))
              : resolve(msg("Commit, files, branches")),
    },
  };
}
