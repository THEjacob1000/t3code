export interface VcsFallbackNoticeTarget {
  readonly environmentId: string;
  readonly repository: string;
  readonly notice: string;
  readonly reason: string | null;
}

type DismissedVcsNotices = Readonly<Record<string, string>> | undefined;

// A dismissal holds for one repository until its notice or unsupported reason changes.
const dismissalKey = (target: VcsFallbackNoticeTarget) =>
  JSON.stringify([target.environmentId, target.repository]);
const dismissalFingerprint = (target: VcsFallbackNoticeTarget) =>
  JSON.stringify([target.notice, target.reason]);

export const isVcsNoticeDismissed = (
  dismissed: DismissedVcsNotices,
  target: VcsFallbackNoticeTarget,
) => dismissed?.[dismissalKey(target)] === dismissalFingerprint(target);

export const dismissVcsNotice = (
  dismissed: DismissedVcsNotices,
  target: VcsFallbackNoticeTarget,
): Readonly<Record<string, string>> => ({
  ...dismissed,
  [dismissalKey(target)]: dismissalFingerprint(target),
});
