import type { VcsStatusLocalResult } from "@t3tools/contracts/git";
import { resolveVcsTerminology, resolveVcsUnsupportedReason } from "@t3tools/shared/vcs";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";

type VcsStatusRead = AsyncResult.AsyncResult<VcsStatusLocalResult, unknown>;

const statusOf = (result: VcsStatusRead) => Option.getOrNull(AsyncResult.value(result));

/** Passive readers skip remote refresh, so a terminology or support check never keeps polling alive. */
export const localVcsStatusInput = (cwd: string, includeRemote = false) =>
  includeRemote ? { cwd } : { cwd, includeRemote: false };

// Selectors return shared constants or primitives, so status churn does not rerender readers.
export const selectTerminology = (result: VcsStatusRead) => resolveVcsTerminology(statusOf(result));
export const selectUnsupportedReason = (result: VcsStatusRead) =>
  resolveVcsUnsupportedReason(statusOf(result));
export const selectKind = (result: VcsStatusRead) => statusOf(result)?.vcs?.kind ?? null;
export const selectNotice = (result: VcsStatusRead) => {
  const vcs = statusOf(result)?.vcs;
  return vcs?.kind === "git" ? (vcs.notice ?? null) : null;
};
