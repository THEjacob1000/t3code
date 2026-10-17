import { RegistryContext } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { scopeProject, scopeThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { VcsStatusResult } from "@t3tools/contracts/git";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { environmentProjects } from "~/state/projects";
import { environmentThreadShells } from "~/state/threads";
import { vcsEnvironment } from "~/state/vcs";
import { act, render } from "../../test/render";
import { BranchToolbarBranchSelector } from "./BranchToolbarBranchSelector";

const ENVIRONMENT_ID = EnvironmentId.make("environment-branch-panel");
const PROJECT_ID = ProjectId.make("project-branch-panel");
const THREAD_ID = ThreadId.make("thread-branch-panel");
const CODEX = ProviderInstanceId.make("codex");
const AT = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");

const PROJECT = scopeProject(ENVIRONMENT_ID, {
  id: PROJECT_ID,
  title: "branch-panel",
  workspaceRoot: "/repo",
  repositoryIdentity: null,
  defaultModelSelection: null,
  projectIcon: { kind: "monogram", text: "B", color: "blue" },
  scripts: [],
  createdAt: "2026-03-17T19:12:28.000Z",
  updatedAt: "2026-03-17T19:12:28.000Z",
});
const THREAD = scopeThreadShell(ENVIRONMENT_ID, {
  id: THREAD_ID,
  projectId: PROJECT_ID,
  title: "Branch panel",
  providerInstanceId: CODEX,
  modelSelection: { instanceId: CODEX, model: "gpt-5.4" },
  runtimeMode: "full-access",
  interactionMode: "default",
  branch: "main",
  worktreePath: null,
  activeProviderThreadId: null,
  lineage: { rootThreadId: THREAD_ID, parentThreadId: null, relationshipToParent: null },
  forkedFrom: null,
  createdBy: "user",
  creationSource: "web",
  latestRunId: RunId.make("branch-panel-run"),
  activeRunId: null,
  status: "completed",
  pendingRuntimeRequest: null,
  latestVisibleMessage: null,
  latestUserMessageAt: AT,
  hasActionableProposedPlan: false,
  itemCount: 0,
  visibleItemCount: 0,
  createdAt: AT,
  updatedAt: AT,
  archivedAt: null,
  settledOverride: null,
  settledAt: null,
  lastVisitedAt: AT,
  deletedAt: null,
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
const status = vcsEnvironment.status({ environmentId: ENVIRONMENT_ID, input: { cwd: "/repo" } });

/** The thread, its project, status and first ref page, with no environment to connect to. */
function seededRegistry() {
  const registry = AtomRegistry.make({
    initialValues: [
      Atom.initialValue(
        environmentThreadShells.quietThreadShellAtom(scopeThreadRef(ENVIRONMENT_ID, THREAD_ID)),
        THREAD,
      ),
      Atom.initialValue(
        environmentProjects.projectAtom(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID)),
        PROJECT,
      ),
      Atom.initialValue(status, AsyncResult.success(gitStatus), { skipInitialRun: true }),
      Atom.initialValue(
        vcsEnvironment.listRefs({
          environmentId: ENVIRONMENT_ID,
          input: { cwd: "/repo", limit: 100 },
        }),
        AsyncResult.success({
          refs: ["main", "feature"].map((name) => ({
            name,
            current: name === "main",
            isDefault: name === "main",
            worktreePath: null,
          })),
          isRepo: true,
          hasPrimaryRemote: false,
          nextCursor: null,
          totalCount: 2,
        }),
        { skipInitialRun: true },
      ),
    ],
  });
  return registry;
}

/** Delivers a status event the way the checkout's stream does. */
function pushStatus(registry: AtomRegistry.AtomRegistry, next: VcsStatusResult) {
  let target = status;
  while (target.initialValueTarget) target = target.initialValueTarget;
  const node = registry.getNodes().get(target);
  if (!node) throw new Error("The status stream is not mounted.");
  return act(() => node.setInitialValue(AsyncResult.success(next)));
}

it("closes an open ref picker and refuses its actions once the repository is unsupported", async () => {
  const registry = seededRegistry();
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  await using _screen = await render(
    <RegistryContext.Provider value={registry}>
      <BranchToolbarBranchSelector
        displayMode="panel"
        environmentId={ENVIRONMENT_ID}
        threadId={THREAD_ID}
        envLocked={false}
        startFromOrigin={false}
        onStartFromOriginChange={() => {}}
      />
    </RegistryContext.Provider>,
    { router: false },
  );
  const picker = page.getByRole("combobox", { name: "Branch: main" });
  await userEvent.click(picker);
  await expect.element(page.getByRole("option", { name: "feature" })).toBeVisible();
  await userEvent.keyboard("{ArrowDown}");

  await pushStatus(registry, {
    ...gitStatus,
    vcs: { kind: "jj", unsupportedReason: "Unsupported" },
  });
  const bookmarkPicker = page.getByRole("combobox", { name: "Bookmark: main" });
  await expect.element(bookmarkPicker).toBeDisabled();
  await expect.element(page.getByRole("option")).not.toBeInTheDocument();
  await userEvent.click(bookmarkPicker, { force: true });
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("option")).not.toBeInTheDocument();
  await expect.element(bookmarkPicker).toBeDisabled();
});
