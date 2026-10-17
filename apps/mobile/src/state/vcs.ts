import { createContext } from "react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  createVcsActionManager,
  createVcsEnvironmentAtoms,
} from "@t3tools/client-runtime/state/vcs";
import { resolveVcsTerminology, type VcsTerminology } from "@t3tools/shared/vcs";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQuerySelector } from "./query";
import { appAtomRegistry } from "./atom-registry";
import { localVcsStatusInput, selectTerminology, selectUnsupportedReason } from "./vcsSelectors";

export const vcsEnvironment = createVcsEnvironmentAtoms(connectionAtomRuntime);
export const vcsActionManager = createVcsActionManager(connectionAtomRuntime);

export const VcsTerminologyContext = createContext(resolveVcsTerminology(null));

export function useVcsTerminology(
  environmentId: EnvironmentId | null,
  cwd: string | null,
  includeRemote = false,
): VcsTerminology {
  return useEnvironmentQuerySelector(
    environmentId === null || cwd === null
      ? null
      : vcsEnvironment.status({
          environmentId,
          input: localVcsStatusInput(cwd, includeRemote),
        }),
    selectTerminology,
  );
}

export function readVcsUnsupportedReason(
  environmentId: EnvironmentId,
  cwd: string,
  includeRemote = false,
): string | null {
  const status = appAtomRegistry.get(
    vcsEnvironment.status({
      environmentId,
      input: localVcsStatusInput(cwd, includeRemote),
    }),
  );
  return selectUnsupportedReason(status);
}

export function useVcsActionSupport(
  environmentId: EnvironmentId | null,
  cwd: string | null,
  includeRemote = false,
) {
  const unsupportedReason = useEnvironmentQuerySelector(
    environmentId === null || cwd === null
      ? null
      : vcsEnvironment.status({
          environmentId,
          input: localVcsStatusInput(cwd, includeRemote),
        }),
    selectUnsupportedReason,
  );
  return {
    supported: unsupportedReason === null,
    unsupportedReason,
    canUseVcsActions: () =>
      environmentId === null ||
      cwd === null ||
      readVcsUnsupportedReason(environmentId, cwd, includeRemote) === null,
  };
}
