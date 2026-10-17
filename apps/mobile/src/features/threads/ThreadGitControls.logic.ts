import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import {
  linkedPullRequestMenuIcon as resolveLinkedPullRequestMenuIcon,
  MAX_LINKED_PR_SUBTITLE_LENGTH,
  truncateEnd,
} from "@t3tools/client-runtime/thread-pull-requests";
import type { ThreadPullRequestLink, VcsStatusResult } from "@t3tools/contracts";
import { splitsSurrogatePair } from "@t3tools/shared/assistantCitations";
import { resolveVcsTerminology, resolveVcsUnsupportedReason } from "@t3tools/shared/vcs";
import type { GitQuickAction } from "@t3tools/client-runtime/state/vcs";
import { mSource, msg, part, plural } from "gt-react-native";

import type { AppSymbolName, SFSymbol } from "../../components/ui/AppSymbol";
import type { MessageResolver } from "../../i18n/messages";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";

const REGIONAL_INDICATOR = /^\p{RI}$/u;
const EMOJI_SEQUENCE =
  /\p{Extended_Pictographic}[\p{Grapheme_Extend}\p{Emoji_Modifier}]*(?:\u200d\p{Extended_Pictographic}[\p{Grapheme_Extend}\p{Emoji_Modifier}]*)*/gu;

// Regional indicators pair into flags from the start of their run, so an odd
// count before the offset means it falls inside a flag.
function splitsFlag(value: string, offset: number): boolean {
  let before = 0;
  while (REGIONAL_INDICATOR.test(value.slice(offset - 2 * before - 2, offset - 2 * before))) {
    before += 1;
  }
  return before % 2 === 1 && REGIONAL_INDICATOR.test(value.slice(offset, offset + 2));
}

function truncateMiddle(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }

  const headLength = Math.ceil((maxLength - 1) / 2);
  const tailStart = value.length - Math.floor((maxLength - 1) / 2);
  let headEnd = splitsSurrogatePair(value, headLength) ? headLength - 1 : headLength;
  let tailFrom = splitsSurrogatePair(value, tailStart) ? tailStart + 1 : tailStart;
  for (const match of value.matchAll(EMOJI_SEQUENCE)) {
    const start = match.index;
    if (start >= tailStart) break;
    const end = start + match[0].length;
    if (start < headLength && headLength < end) headEnd = start;
    if (tailStart < end) tailFrom = end;
  }
  // Drop a letter whose marks cross the head cut, so the head never grows.
  if (/^\p{M}/u.test(value.slice(headEnd))) {
    headEnd = value.slice(0, headEnd).search(/\P{M}?\p{M}*$/u);
  }
  if (splitsFlag(value, headEnd)) headEnd -= 2;
  if (splitsFlag(value, tailFrom)) tailFrom += 2;
  const marks = /\p{M}*/uy;
  marks.lastIndex = tailFrom;
  marks.test(value);
  tailFrom = marks.lastIndex;
  return `${value.slice(0, headEnd)}…${value.slice(tailFrom)}`;
}

export function compactMenuBranchLabel(branch: string): string {
  return truncateMiddle(branch, 18);
}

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
