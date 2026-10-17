import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { VcsRef } from "@t3tools/contracts/git";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useLayoutEffect } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const mocks = vi.hoisted(() => ({
  resolvedQueries: new Set<string>(),
  refreshLocalStatus: vi.fn(),
  refsError: null as string | null,
  renders: 0,
  statusInputs: [] as unknown[],
  listRefs: vi.fn(),
}));
const statusAtom = Atom.make<AsyncResult.AsyncResult<unknown, never>>(
  AsyncResult.initial(true),
).pipe(Atom.keepAlive);

vi.mock("../state/vcs", async (original) => {
  const actual = await original<typeof import("../state/vcs")>();
  return {
    ...actual,
    vcsEnvironment: {
      ...actual.vcsEnvironment,
      status: ({ input }: { input: unknown }) => {
        mocks.statusInputs.push(input);
        return statusAtom;
      },
      listRefs: mocks.listRefs,
    },
  };
});

vi.mock(import("../state/use-atom-command"), () => ({
  useAtomCommand: () => mocks.refreshLocalStatus,
}));

const REFS: VcsRef[] = ["develop", "main", "origin/main", "origin/feature/main-nav"].map(
  (name) => ({ name, current: false, isDefault: false, worktreePath: null }),
);

// Like the real hook, a pending query keeps showing the last answered query's refs.
vi.mock(import("../state/queries"), async (original) => ({
  ...(await original()),
  usePaginatedBranches: (target) => {
    // Counts commits of the picker, not speculative renders.
    useLayoutEffect(() => {
      mocks.renders += 1;
    });
    const query = target.query ?? "";
    const resolved = mocks.resolvedQueries.has(query);
    const shownQuery = resolved ? query : [...mocks.resolvedQueries].at(-1);
    const refs =
      shownQuery === undefined ? [] : REFS.filter((ref) => ref.name.includes(shownQuery));
    return {
      data:
        shownQuery === undefined
          ? null
          : {
              refs,
              isRepo: true,
              hasPrimaryRemote: true,
              nextCursor: null,
              totalCount: refs.length,
            },
      refs,
      error: mocks.refsError,
      isPending: !resolved,
      isLoadingFirstPage: !resolved,
      isFetchingNextPage: false,
      refresh: () => {},
      loadNext: () => {},
    };
  },
}));

import "~/index.css";
import { act, render } from "../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { WorktreeBaseBranchPicker } from "./WorktreeBaseBranchPicker";

function setup() {
  mocks.resolvedQueries = new Set([""]);
  mocks.refreshLocalStatus.mockReset();
  mocks.refsError = null;
  mocks.renders = 0;
  mocks.statusInputs = [];
  mocks.listRefs.mockReset().mockReturnValue(
    Atom.make(
      AsyncResult.success({
        refs: [],
        isRepo: true,
        hasPrimaryRemote: true,
        nextCursor: null,
        totalCount: 0,
      }),
    ),
  );
  appAtomRegistry.set(statusAtom, AsyncResult.initial(true));
}

const gitStatus = { isRepo: true, hasWorkingTreeChanges: false, aheadCount: 0 };

function renderPicker(props: { value?: string; startFromOrigin?: boolean } = {}) {
  return render(
    <AppAtomRegistryProvider>
      <WorktreeBaseBranchPicker
        environmentId={EnvironmentId.make("primary")}
        cwd="/repo"
        value={props.value ?? "main"}
        onValueChange={() => {}}
        startFromOrigin={props.startFromOrigin ?? false}
        onStartFromOriginChange={() => {}}
      />
    </AppAtomRegistryProvider>,
  );
}

describe("WorktreeBaseBranchPicker", () => {
  it("reads local status and renders only when its terms or support change", async () => {
    setup();
    await act(() => appAtomRegistry.set(statusAtom, AsyncResult.success(gitStatus)));
    await using screen = await renderPicker();
    await expect.element(screen.getByRole("combobox")).toBeEnabled();
    expect(mocks.statusInputs).toContainEqual({ cwd: "/repo", includeRemote: false });
    expect(mocks.statusInputs).not.toContainEqual({ cwd: "/repo" });
    const initial = mocks.renders;

    await act(() =>
      appAtomRegistry.set(
        statusAtom,
        AsyncResult.success({ ...gitStatus, hasWorkingTreeChanges: true, aheadCount: 2 }),
      ),
    );
    await act(() =>
      appAtomRegistry.set(statusAtom, AsyncResult.waiting(AsyncResult.success(gitStatus))),
    );
    expect(mocks.renders).toBe(initial);

    await act(() =>
      appAtomRegistry.set(statusAtom, AsyncResult.success({ ...gitStatus, vcs: { kind: "jj" } })),
    );
    expect(mocks.renders).toBe(initial + 1);
    await act(() =>
      appAtomRegistry.set(
        statusAtom,
        AsyncResult.success({
          ...gitStatus,
          vcs: { kind: "jj", unsupportedReason: "Unsupported workspace" },
        }),
      ),
    );
    expect(mocks.renders).toBe(initial + 2);
    await act(() => appAtomRegistry.set(statusAtom, AsyncResult.success(gitStatus)));
    expect(mocks.renders).toBe(initial + 3);
  });

  it.each(["Temporary refs failure", "This Jujutsu repository cannot be read."])(
    "keeps the picker usable and looks up the selected ref on a refs error: %s",
    async (error) => {
      setup();
      mocks.refsError = error;
      await act(() => appAtomRegistry.set(statusAtom, AsyncResult.success(gitStatus)));
      await using screen = await renderPicker({ value: "release", startFromOrigin: true });
      const picker = screen.getByRole("combobox");
      await expect.element(picker).toBeEnabled();
      await picker.click();
      await expect.element(page.getByText(error)).toBeVisible();
      expect(mocks.listRefs).toHaveBeenCalledWith({
        environmentId: EnvironmentId.make("primary"),
        input: { cwd: "/repo", query: "release", limit: 10 },
      });
    },
  );

  it("closes the bookmark picker when the repository becomes unsupported", async () => {
    setup();
    const onValueChange = vi.fn();
    await act(() => appAtomRegistry.set(statusAtom, AsyncResult.success({ vcs: { kind: "jj" } })));
    await using screen = await render(
      <AppAtomRegistryProvider>
        <WorktreeBaseBranchPicker
          environmentId={EnvironmentId.make("primary")}
          cwd="/repo"
          value=""
          onValueChange={onValueChange}
          startFromOrigin={false}
          onStartFromOriginChange={() => {}}
        />
      </AppAtomRegistryProvider>,
    );
    const picker = screen.getByRole("combobox");
    await picker.click();
    await expect.element(page.getByPlaceholder("Search bookmarks...")).toBeVisible();

    await act(() =>
      appAtomRegistry.set(
        statusAtom,
        AsyncResult.success({ vcs: { kind: "jj", unsupportedReason: "Colocation is required." } }),
      ),
    );
    await expect.element(picker).toBeDisabled();
    await expect.element(page.getByRole("option", { name: "main" })).not.toBeInTheDocument();
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("does not offer a non-matching retained ref while a search is pending", async () => {
    setup();
    const onValueChange = vi.fn();
    const picker = () => (
      <WorktreeBaseBranchPicker
        environmentId={EnvironmentId.make("primary")}
        cwd="/repo"
        value=""
        onValueChange={onValueChange}
        startFromOrigin={false}
        onStartFromOriginChange={() => {}}
      />
    );
    await using screen = await render(picker());
    await userEvent.click(screen.getByRole("combobox"));
    await expect.element(page.getByRole("option", { name: "develop" })).toBeInTheDocument();

    await userEvent.type(page.getByPlaceholder("Search refs..."), "main");
    await screen.rerender(picker());

    await expect.element(page.getByRole("option", { name: "develop" })).not.toBeInTheDocument();
    await expect
      .element(page.getByRole("option", { name: "main", exact: true }))
      .toHaveAttribute("data-highlighted");
    await userEvent.keyboard("{Enter}");
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith("main");
  });
});
