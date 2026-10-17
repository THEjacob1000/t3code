import type { VcsStatusLocalResult } from "@t3tools/contracts/git";
import { GIT_VCS_TERMINOLOGY, JJ_VCS_TERMINOLOGY } from "@t3tools/shared/vcs";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it } from "vite-plus/test";

import {
  localVcsStatusInput,
  selectKind,
  selectNotice,
  selectTerminology,
  selectUnsupportedReason,
} from "./vcsSelectors";

const gitStatus: VcsStatusLocalResult = {
  isRepo: true,
  hasPrimaryRemote: false,
  isDefaultRef: false,
  refName: null,
  hasWorkingTreeChanges: false,
  workingTree: { files: [], insertions: 0, deletions: 0 },
};
const jjStatus: VcsStatusLocalResult = { ...gitStatus, vcs: { kind: "jj" } };

describe("VCS status selectors", () => {
  it("keeps passive reads local unless remote status is requested", () => {
    expect(localVcsStatusInput("/repo")).toEqual({ cwd: "/repo", includeRemote: false });
    expect(localVcsStatusInput("/repo", true)).toEqual({ cwd: "/repo" });
  });

  it("returns shared terminology across fresh, waiting and loading status", () => {
    expect(selectTerminology(AsyncResult.success(jjStatus))).toBe(JJ_VCS_TERMINOLOGY);
    expect(
      selectTerminology(
        AsyncResult.waiting(AsyncResult.success({ ...jjStatus, hasWorkingTreeChanges: true })),
      ),
    ).toBe(JJ_VCS_TERMINOLOGY);
    expect(selectTerminology(AsyncResult.success(gitStatus))).toBe(GIT_VCS_TERMINOLOGY);
    expect(selectTerminology(AsyncResult.initial())).toBe(GIT_VCS_TERMINOLOGY);
  });

  it("reads kind, unsupported reason and Git fallback notice", () => {
    expect(selectKind(AsyncResult.success(jjStatus))).toBe("jj");
    expect(selectKind(AsyncResult.initial())).toBeNull();
    expect(selectUnsupportedReason(AsyncResult.success(jjStatus))).toBeNull();
    expect(
      selectUnsupportedReason(
        AsyncResult.success({
          ...jjStatus,
          vcs: { kind: "jj", unsupportedReason: "Unsupported workspace" },
        }),
      ),
    ).toBe("Unsupported workspace");
    const notice = "Jujutsu could not run: Config error";
    expect(selectNotice(AsyncResult.success({ ...gitStatus, vcs: { kind: "git", notice } }))).toBe(
      notice,
    );
    expect(selectNotice(AsyncResult.success(jjStatus))).toBeNull();
  });
});
