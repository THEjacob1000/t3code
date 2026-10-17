import { RegistryContext } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { scopeProject } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { VcsStatusResult } from "@t3tools/contracts/git";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { environmentProjects } from "~/state/projects";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { vcsEnvironment } from "~/state/vcs";
import { act, render } from "../../test/render";
import { BranchToolbar } from "./BranchToolbar";

const ENVIRONMENT_ID = EnvironmentId.make("environment-toolbar");
const PROJECT_ID = ProjectId.make("project-toolbar");
const PROJECT = scopeProject(ENVIRONMENT_ID, {
  id: PROJECT_ID,
  title: "toolbar",
  workspaceRoot: "/repo",
  repositoryIdentity: null,
  defaultModelSelection: null,
  projectIcon: { kind: "monogram", text: "T", color: "blue" },
  scripts: [],
  createdAt: "2026-03-17T19:12:28.000Z",
  updatedAt: "2026-03-17T19:12:28.000Z",
});
const gitStatus: VcsStatusResult = {
  isRepo: true,
  hasPrimaryRemote: false,
  isDefaultRef: false,
  refName: "main",
  hasWorkingTreeChanges: false,
  hasUpstream: false,
  aheadCount: 0,
  behindCount: 0,
  workingTree: { files: [], insertions: 0, deletions: 0 },
  pr: null,
};
const fullStatus = vcsEnvironment.status({
  environmentId: ENVIRONMENT_ID,
  input: { cwd: "/repo" },
});

/** A registry holding the project and this status, with no environment to connect to. */
function seededRegistry(status: VcsStatusResult) {
  const registry = AtomRegistry.make({
    initialValues: [
      Atom.initialValue(primaryServerKeybindingsAtom, DEFAULT_RESOLVED_KEYBINDINGS),
      Atom.initialValue(
        environmentProjects.projectAtom(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID)),
        PROJECT,
      ),
      Atom.initialValue(fullStatus, AsyncResult.success(status), { skipInitialRun: true }),
    ],
  });
  return registry;
}

/** Status subscriptions the toolbar holds, by their reader labels. */
const statusReaders = (registry: AtomRegistry.AtomRegistry) =>
  [...registry.getNodes().values()]
    .map((node) => String(node.atom.label?.[0] ?? ""))
    .filter((label) => label.startsWith("environment-data:vcs:status-reader:"));

function toolbar(
  registry: AtomRegistry.AtomRegistry,
  props: Partial<ComponentProps<typeof BranchToolbar>> = {},
) {
  return (
    <RegistryContext.Provider value={registry}>
      <BranchToolbar
        layout="panel"
        panelSection="workspace"
        environmentId={ENVIRONMENT_ID}
        threadId={ThreadId.make("thread-toolbar")}
        projectId={PROJECT_ID}
        worktreePath={null}
        isServerThread
        showGitControls
        showBranchControls={false}
        envMode="local"
        envLocked={false}
        startFromOrigin={false}
        onStartFromOriginChange={() => {}}
        onEnvModeChange={() => {}}
        {...props}
      />
    </RegistryContext.Provider>
  );
}

/** Delivers a status event the way the checkout's stream does. */
function pushStatus(
  registry: AtomRegistry.AtomRegistry,
  status: AsyncResult.AsyncResult<VcsStatusResult>,
) {
  let target = fullStatus;
  while (target.initialValueTarget) target = target.initialValueTarget;
  const node = registry.getNodes().get(target);
  if (!node) throw new Error("The status stream is not mounted.");
  return act(() => node.setInitialValue(status));
}

const fullStatusReader = `environment-data:vcs:status-reader:${JSON.stringify([
  { environmentId: ENVIRONMENT_ID, cwd: "/repo" },
])}`;

// Render counts on status events are covered where the selectors live, in state/vcs.
it.each([true, false])(
  "holds only the full-status reader and follows its terms and support (server thread: %s)",
  async (isServerThread) => {
    const registry = seededRegistry(gitStatus);
    using _registry = { [Symbol.dispose]: () => registry.dispose() };
    await using _screen = await render(toolbar(registry, { isServerThread }), { router: false });
    await expect.element(page.getByText("Current checkout").first()).toBeInTheDocument();
    expect(statusReaders(registry)).toEqual([fullStatusReader]);

    await pushStatus(registry, AsyncResult.success({ ...gitStatus, vcs: { kind: "jj" } }));
    await expect.element(page.getByText("Current working copy").first()).toBeInTheDocument();
    await pushStatus(
      registry,
      AsyncResult.success({
        ...gitStatus,
        vcs: { kind: "jj", unsupportedReason: "Unsupported workspace" },
      }),
    );
    await expect.element(page.getByText("Current working copy").first()).toBeInTheDocument();
    await pushStatus(registry, AsyncResult.success(gitStatus));
    await expect.element(page.getByText("Current checkout").first()).toBeInTheDocument();
    expect(statusReaders(registry)).toEqual([fullStatusReader]);
  },
);

it("reads status only with Git controls, and the open workspace menu follows support", async () => {
  const registry = seededRegistry(gitStatus);
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  const onEnvModeChange = vi.fn();
  await using screen = await render(
    toolbar(registry, { showGitControls: false, isServerThread: false, onEnvModeChange }),
    { router: false },
  );
  expect(statusReaders(registry)).toEqual([]);

  await screen.rerender(toolbar(registry, { isServerThread: false, onEnvModeChange }));
  expect(statusReaders(registry)).toEqual([fullStatusReader]);
  await userEvent.click(page.getByRole("button", { name: /^Run context:/ }));
  await expect.element(page.getByRole("menuitemradio", { name: "New worktree" })).toBeEnabled();

  await pushStatus(
    registry,
    AsyncResult.success({
      ...gitStatus,
      vcs: { kind: "jj", unsupportedReason: "Unsupported workspace" },
    }),
  );
  const newWorkspace = page.getByRole("menuitemradio", { name: "New workspace" });
  await expect.element(newWorkspace).toBeDisabled();
  await userEvent.click(newWorkspace, { force: true });
  expect(onEnvModeChange).not.toHaveBeenCalled();
});
