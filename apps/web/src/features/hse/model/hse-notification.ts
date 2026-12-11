/**
 * The notice of an accident (docs/36 §8, §7.1): « Accident déclaré sur
 * <chantier> », nothing else — no victim, no description, no severity. It
 * takes the worksite's name alone, so that nothing more can slip into it.
 * Words only for now: the web's notifications have no API yet.
 */
export const HSE_NOTIFICATION_KEY = 'hse.notification';

export function hseNotification(worksite: { name: string }): { key: typeof HSE_NOTIFICATION_KEY; values: { worksite: string } } {
  return { key: HSE_NOTIFICATION_KEY, values: { worksite: worksite.name } };
}
