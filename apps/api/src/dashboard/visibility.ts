import type { Permission } from '../common/permissions';
import type { PresenceVisibility } from '../settings/settings.defaults';

/**
 * Whose leave / WFH a viewer may see on a date (enforced on the server):
 *
 * | Viewer                               | Own   | Others today | Others past | Others future              |
 * | Employee                             | all   | yes          | no          | employeePresenceVisibility |
 * | HR / Admin (presence.view_history)   | n/a   | yes          | yes         | yes                        |
 *
 * Own entries are always visible; this function answers "other people".
 */
export function canSeeOthersOn(
  date: string,
  today: string,
  viewerPermissions: readonly Permission[],
  setting: PresenceVisibility,
): boolean {
  if (viewerPermissions.includes('presence.view_history')) return true;
  if (date === today) return true;
  if (date > today) return setting === 'TODAY_AND_FUTURE';
  return false;
}

export const HIDDEN_DATE_MESSAGE = "Colleagues' availability is visible for today only.";
export const HIDDEN_PAST_MESSAGE =
  "Colleagues' availability is visible for today and future dates only.";

/** The note shown on a date whose colleagues are hidden from this viewer. */
export function hiddenMessage(setting: PresenceVisibility): string {
  return setting === 'TODAY_AND_FUTURE' ? HIDDEN_PAST_MESSAGE : HIDDEN_DATE_MESSAGE;
}
