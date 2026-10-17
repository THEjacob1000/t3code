import type { VcsStatusLocalResult } from "@t3tools/contracts/git";
import { getVcsTerminology } from "@t3tools/shared/vcs";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";

import { useEnvironmentQuerySelector } from "./query";
import { selectKind, selectNotice, selectUnsupportedReason } from "./vcsSelectors";

/**
 * A screen's VCS view of one status read. Each field is selected on its own, so working-tree
 * churn and waiting refreshes do not rerender the screen.
 */
export function useVcsStatusPresentation(
  status: Atom.Atom<AsyncResult.AsyncResult<VcsStatusLocalResult, unknown>> | null,
) {
  const kind = useEnvironmentQuerySelector(status, selectKind);
  return {
    kind,
    terminology: getVcsTerminology(kind),
    unsupportedReason: useEnvironmentQuerySelector(status, selectUnsupportedReason),
    notice: useEnvironmentQuerySelector(status, selectNotice),
  };
}
