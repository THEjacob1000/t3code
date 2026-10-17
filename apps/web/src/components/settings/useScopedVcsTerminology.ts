import { useVcsTerminology } from "../../state/vcs";
import { scopedSettingsTargetMember } from "./scopedSettings";
import { useSettingsScope } from "./SettingsScopeContext";

export function useScopedVcsTerminology(enabled = true) {
  const { scope, target } = useSettingsScope();
  const checkout = !enabled
    ? null
    : scope.kind === "checkout"
      ? scope.checkout
      : scope.kind === "project" && scope.members.length === 1 && target
        ? scopedSettingsTargetMember(scope, target)
        : null;
  return useVcsTerminology(checkout?.environmentId ?? null, checkout?.workspaceRoot ?? null);
}
