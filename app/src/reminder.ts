import * as Notifications from 'expo-notifications';

import { t } from './i18n';
import { FertiliserGarden, fertiliserReminders } from './plants/fertiliserReminders';

const REMINDER_SECONDS = 7 * 24 * 60 * 60;
const FERTILISER_PREFIX = 'fertiliser/';

// One change at a time: two overlapping ones would leave duplicates behind.
let queue: Promise<void> = Promise.resolve();

function enqueue(change: () => Promise<void>): Promise<void> {
  const result = queue.then(change);
  queue = result.catch(() => {});
  return result;
}

async function cancelWhere(matches: (identifier: string) => boolean): Promise<void> {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  for (const { identifier } of scheduled) {
    if (matches(identifier)) {
      await Notifications.cancelScheduledNotificationAsync(identifier);
    }
  }
}

// The app only learns the garden's state while connected, so the reminder is
// simply "you have not looked for a week", restarted on every connection.
export function scheduleReminder(): Promise<void> {
  return enqueue(async () => {
    let permission = await Notifications.getPermissionsAsync();
    if (!permission.granted && permission.canAskAgain) {
      permission = await Notifications.requestPermissionsAsync();
    }
    if (!permission.granted) {
      return;
    }
    await cancelWhere((identifier) => !identifier.startsWith(FERTILISER_PREFIX));
    await Notifications.scheduleNotificationAsync({
      content: {
        title: t('reminder_title'),
        body: t('reminder_body'),
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
        seconds: REMINDER_SECONDS,
      },
    });
  });
}

// Replaces the fertiliser reminders of this garden and leaves those of other
// gardens alone. scheduleReminder asks for the permission on connecting; this
// does not ask a second time.
export function scheduleFertiliserReminders(garden: FertiliserGarden): Promise<void> {
  return enqueue(async () => {
    const prefix = `${FERTILISER_PREFIX}${garden.id}/`;
    await cancelWhere((identifier) => identifier.startsWith(prefix));
    if (!(await Notifications.getPermissionsAsync()).granted) {
      return;
    }
    for (const { at, title, body } of fertiliserReminders(garden, new Date())) {
      await Notifications.scheduleNotificationAsync({
        identifier: `${prefix}${at.getTime()}`,
        content: { title, body },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at },
      });
    }
  });
}
