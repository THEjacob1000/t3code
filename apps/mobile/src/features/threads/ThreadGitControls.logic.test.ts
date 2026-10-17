import type { VcsStatusResult } from "@t3tools/contracts/git";
import { describe, expect, it } from "vite-plus/test";

import { resolveThreadGitVcsMenu } from "./ThreadGitControls.logic";

const gitStatus = {
  isRepo: true,
  hasPrimaryRemote: true,
  isDefaultRef: false,
  refName: "main",
  hasWorkingTreeChanges: false,
  workingTree: { files: [], insertions: 0, deletions: 0 },
  hasUpstream: true,
  aheadCount: 0,
  behindCount: 0,
  pr: null,
} satisfies VcsStatusResult;
const thread = {
  hasThread: true,
  isRepo: true,
  repositoriesOnly: false,
  tracksRepositories: false,
};

describe("thread git menu VCS copy", () => {
  it("keeps Git nouns and enabled actions for a supported Git repository", () => {
    const menu = resolveThreadGitVcsMenu(gitStatus, thread);
    expect(menu).toMatchObject({
      title: "Git controls",
      unsupportedReason: null,
      unavailableQuickAction: null,
      review: { disabled: false, subtitle: "Turn diffs and worktree changes" },
      more: { disabled: false, subtitle: "Commit, files, branches" },
    });
    expect(
      resolveThreadGitVcsMenu(gitStatus, { ...thread, tracksRepositories: true }).more.subtitle,
    ).toBe("Commit, branches, repositories");
  });

  it("uses jj nouns for a supported Jujutsu repository", () => {
    const status = { ...gitStatus, vcs: { kind: "jj" } } satisfies VcsStatusResult;
    const menu = resolveThreadGitVcsMenu(status, thread);
    expect(menu).toMatchObject({
      title: "Jujutsu controls",
      unavailableQuickAction: null,
      review: { disabled: false, subtitle: "Turn diffs and workspace changes" },
      more: { disabled: false, subtitle: "Commit, files, bookmarks" },
    });
    expect(
      resolveThreadGitVcsMenu(status, { ...thread, tracksRepositories: true }).more.subtitle,
    ).toBe("Commit, bookmarks, repositories");
  });

  it("disables every action and shows the reason for an unsupported repository", () => {
    const reason = "Workspace unsupported";
    const menu = resolveThreadGitVcsMenu(
      { ...gitStatus, vcs: { kind: "jj", unsupportedReason: reason } },
      thread,
    );
    expect(menu).toMatchObject({
      title: "Jujutsu controls",
      unsupportedReason: reason,
      actionsSupported: false,
      unavailableQuickAction: {
        label: "Jujutsu unavailable",
        disabled: true,
        kind: "show_hint",
        hint: reason,
      },
      review: { disabled: true },
      more: { disabled: true },
    });
  });

  it("waits for the first message before review and more actions", () => {
    const menu = resolveThreadGitVcsMenu(gitStatus, { ...thread, hasThread: false });
    expect(menu.review).toEqual({ disabled: true, subtitle: "Available after the first message" });
    expect(menu.more).toEqual({ disabled: true, subtitle: "Available after the first message" });
  });
});
