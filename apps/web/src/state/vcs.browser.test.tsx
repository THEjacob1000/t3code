import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { VcsStatusResult } from "@t3tools/contracts/git";
import { GIT_VCS_TERMINOLOGY, JJ_VCS_TERMINOLOGY } from "@t3tools/shared/vcs";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useLayoutEffect } from "react";
import { expect, it } from "vite-plus/test";

import { act, render } from "../../test/render";
import { useEnvironmentQuerySelector } from "./query";
import { selectVcsActionsSupported, useVcsTerminology, vcsEnvironment } from "./vcs";

const environmentId = EnvironmentId.make("environment");
const gitStatus: VcsStatusResult = {
  isRepo: true,
  hasPrimaryRemote: false,
  isDefaultRef: false,
  refName: null,
  hasWorkingTreeChanges: false,
  hasUpstream: false,
  aheadCount: 0,
  behindCount: 0,
  workingTree: { files: [], insertions: 0, deletions: 0 },
  pr: null,
};
const localStatus = vcsEnvironment.status({
  environmentId,
  input: { cwd: "/repo", includeRemote: false },
});
const unsupported = {
  ...gitStatus,
  vcs: { kind: "jj" as const, unsupportedReason: "Unsupported" },
};

/** A registry whose checkout stream holds `gitStatus`, with no environment to connect to. */
function seededRegistry() {
  return AtomRegistry.make({
    initialValues: [
      Atom.initialValue(localStatus, AsyncResult.success(gitStatus), { skipInitialRun: true }),
    ],
  });
}

/** Delivers a status event the way the checkout's stream does. */
function pushStatus(
  registry: AtomRegistry.AtomRegistry,
  status: AsyncResult.AsyncResult<VcsStatusResult>,
) {
  let target = localStatus;
  while (target.initialValueTarget) target = target.initialValueTarget;
  const node = registry.getNodes().get(target);
  if (!node) throw new Error("The status stream is not mounted.");
  return act(() => node.setInitialValue(status));
}

it("renders a terminology reader only when the local status changes its terms", async () => {
  const registry = seededRegistry();
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  const seen: (typeof GIT_VCS_TERMINOLOGY)[] = [];
  function Probe() {
    const terminology = useVcsTerminology(environmentId, "/repo");
    useLayoutEffect(() => {
      seen.push(terminology);
    });
    return null;
  }
  await using _screen = await render(
    <RegistryContext.Provider value={registry}>
      <Probe />
    </RegistryContext.Provider>,
    { router: false },
  );
  expect(seen).toEqual([GIT_VCS_TERMINOLOGY]);

  await pushStatus(
    registry,
    AsyncResult.success({ ...gitStatus, aheadCount: 3, hasWorkingTreeChanges: true }),
  );
  await pushStatus(registry, AsyncResult.waiting(AsyncResult.success(gitStatus)));
  expect(seen).toEqual([GIT_VCS_TERMINOLOGY]);

  await pushStatus(registry, AsyncResult.success({ ...gitStatus, vcs: { kind: "jj" } }));
  await pushStatus(registry, AsyncResult.success(unsupported));
  await pushStatus(registry, AsyncResult.success(gitStatus));
  expect(seen).toEqual([GIT_VCS_TERMINOLOGY, JJ_VCS_TERMINOLOGY, GIT_VCS_TERMINOLOGY]);
});

it("renders a support reader only when the local status changes support", async () => {
  const registry = seededRegistry();
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  const seen: boolean[] = [];
  function Probe() {
    const supported = useEnvironmentQuerySelector(localStatus, selectVcsActionsSupported);
    useLayoutEffect(() => {
      seen.push(supported);
    });
    return null;
  }
  await using _screen = await render(
    <RegistryContext.Provider value={registry}>
      <Probe />
    </RegistryContext.Provider>,
    { router: false },
  );

  await pushStatus(registry, AsyncResult.success({ ...gitStatus, aheadCount: 3 }));
  await pushStatus(registry, AsyncResult.success({ ...gitStatus, vcs: { kind: "jj" } }));
  await pushStatus(registry, AsyncResult.waiting(AsyncResult.success(unsupported)));
  await pushStatus(registry, AsyncResult.success(unsupported));
  await pushStatus(registry, AsyncResult.success(gitStatus));
  expect(seen).toEqual([true, false, true]);
});
