import { describe, expect, it } from "vite-plus/test";

import { dismissVcsNotice, isVcsNoticeDismissed } from "./VcsFallbackNotice.logic";

describe("VCS fallback notice dismissal", () => {
  const target = {
    environmentId: "mobile",
    repository: "/fallback-test",
    notice: "Using Git because Jujutsu is unavailable",
    reason: null,
  };

  it("hides a dismissed notice for that repository only", () => {
    const dismissed = dismissVcsNotice(undefined, target);
    expect(isVcsNoticeDismissed(undefined, target)).toBe(false);
    expect(isVcsNoticeDismissed(dismissed, target)).toBe(true);
    expect(isVcsNoticeDismissed(dismissed, { ...target, repository: "/other" })).toBe(false);
    expect(isVcsNoticeDismissed(dismissed, { ...target, environmentId: "desktop" })).toBe(false);
  });

  it("resurfaces when the notice or unsupported reason changes", () => {
    const dismissed = dismissVcsNotice(undefined, target);
    expect(
      isVcsNoticeDismissed(dismissed, { ...target, notice: "Jujutsu configuration changed" }),
    ).toBe(false);
    expect(isVcsNoticeDismissed(dismissed, { ...target, reason: "Unsupported workspace" })).toBe(
      false,
    );
  });

  it("keeps other repositories' dismissals", () => {
    const other = { ...target, repository: "/other" };
    const dismissed = dismissVcsNotice(dismissVcsNotice(undefined, other), target);
    expect(isVcsNoticeDismissed(dismissed, other)).toBe(true);
    expect(isVcsNoticeDismissed(dismissed, target)).toBe(true);
  });
});
