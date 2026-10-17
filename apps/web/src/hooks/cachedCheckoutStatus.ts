import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { VcsStatusResult } from "@t3tools/contracts/git";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { vcsEnvironment } from "../state/vcs";

export function readCachedCheckoutStatus(environmentId: EnvironmentId, cwd: string) {
  const nodes = appAtomRegistry.getNodes();
  for (const includeRemote of [false, true]) {
    const atom = vcsEnvironment.status({ environmentId, input: { cwd, includeRemote } });
    const status = Option.flatMap(nodes.get(atom)?.valueOption() ?? Option.none(), (result) =>
      AsyncResult.value(result as AsyncResult.AsyncResult<VcsStatusResult, unknown>),
    );
    if (Option.isSome(status)) return status.value;
  }
  return null;
}
