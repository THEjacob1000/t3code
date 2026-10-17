import { RegistryContext } from "@effect/atom-react";
import type { VcsStatusLocalResult } from "@t3tools/contracts/git";
import { GIT_VCS_TERMINOLOGY, JJ_VCS_TERMINOLOGY } from "@t3tools/shared/vcs";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vite-plus/test";

import { useVcsStatusPresentation } from "./vcsStatusPresentation";

const gitStatus: VcsStatusLocalResult = {
  isRepo: true,
  hasPrimaryRemote: false,
  isDefaultRef: false,
  refName: null,
  hasWorkingTreeChanges: false,
  workingTree: { files: [], insertions: 0, deletions: 0 },
};
const jjStatus: VcsStatusLocalResult = { ...gitStatus, vcs: { kind: "jj" } };

function renderPresentation() {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  const registry = AtomRegistry.make();
  const status = Atom.make<AsyncResult.AsyncResult<VcsStatusLocalResult>>(
    AsyncResult.success(gitStatus),
  );
  const root = createRoot(document.createElement("div"));
  let renders = 0;
  let latest: ReturnType<typeof useVcsStatusPresentation> | null = null;
  function Screen() {
    renders += 1;
    latest = useVcsStatusPresentation(status);
    return null;
  }
  act(() =>
    root.render(
      <RegistryContext.Provider value={registry}>
        <Screen />
      </RegistryContext.Provider>,
    ),
  );
  return {
    get current() {
      return latest!;
    },
    /** Publishes a status and returns how many times the screen rendered for it. */
    publish(result: AsyncResult.AsyncResult<VcsStatusLocalResult>) {
      const before = renders;
      act(() => registry.set(status, result));
      return renders - before;
    },
    [Symbol.dispose]() {
      act(() => root.unmount());
      registry.dispose();
      Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    },
  };
}

it("rerenders a screen only when its VCS presentation changes", () => {
  using screen = renderPresentation();
  expect(screen.current).toEqual({
    kind: null,
    terminology: GIT_VCS_TERMINOLOGY,
    unsupportedReason: null,
    notice: null,
  });
  const dirtyGit = { ...gitStatus, hasWorkingTreeChanges: true };
  expect(screen.publish(AsyncResult.success(dirtyGit))).toBe(0);
  expect(screen.publish(AsyncResult.waiting(AsyncResult.success(dirtyGit)))).toBe(0);

  expect(screen.publish(AsyncResult.success(jjStatus))).toBe(1);
  expect(screen.current.terminology).toBe(JJ_VCS_TERMINOLOGY);
  expect(screen.publish(AsyncResult.success({ ...jjStatus, hasWorkingTreeChanges: true }))).toBe(0);
  expect(screen.publish(AsyncResult.waiting(AsyncResult.success(jjStatus)))).toBe(0);

  const unsupported: VcsStatusLocalResult = {
    ...jjStatus,
    vcs: { kind: "jj", unsupportedReason: "Unsupported workspace" },
  };
  expect(screen.publish(AsyncResult.success(unsupported))).toBe(1);
  expect(screen.current.unsupportedReason).toBe("Unsupported workspace");
  expect(screen.publish(AsyncResult.waiting(AsyncResult.success(unsupported)))).toBe(0);
  expect(screen.publish(AsyncResult.success(jjStatus))).toBe(1);
  expect(screen.current.unsupportedReason).toBeNull();

  const notice = "Jujutsu could not run: Config error: invalid configuration";
  expect(screen.publish(AsyncResult.success({ ...gitStatus, vcs: { kind: "git", notice } }))).toBe(
    1,
  );
  expect(screen.current).toMatchObject({ kind: "git", terminology: GIT_VCS_TERMINOLOGY, notice });
  expect(screen.publish(AsyncResult.success(gitStatus))).toBe(1);
  expect(screen.current.notice).toBeNull();
});
