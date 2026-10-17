import type { EnvironmentId, VcsStatusResult } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";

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
