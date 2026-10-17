import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { useGT } from "gt-react-native";
import { useAtomCommand } from "../../state/use-atom-command";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import {
  dismissVcsNotice,
  isVcsNoticeDismissed,
  type VcsFallbackNoticeTarget,
} from "./VcsFallbackNotice.logic";

export function VcsFallbackNotice(props: VcsFallbackNoticeTarget) {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const updatePreferences = useAtomCommand(saveMobilePreferences);
  const gt = useGT();
  if (
    AsyncResult.isSuccess(preferences) &&
    isVcsNoticeDismissed(preferences.value.dismissedVcsNotices, props)
  )
    return null;
  return (
    <View className="gap-2 border-b border-border bg-card px-4 py-3">
      <Text className="text-sm text-foreground-muted">{props.notice}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Dismiss repository fallback notice`}
        onPress={() =>
          void updatePreferences({
            transform: (current) => ({
              dismissedVcsNotices: dismissVcsNotice(current.dismissedVcsNotices, props),
            }),
          })
        }
      >
        <Text className="text-sm text-primary">{gt`Dismiss`}</Text>
      </Pressable>
    </View>
  );
}
