// When the plans of a garden's beds call for fertiliser in the coming weeks.
import { t } from '../i18n';
import { fertiliserHint, Plan, stageAt, weeksSince } from './plans';

// The phone learns about changes only while connected, so a garden nobody
// connects to any more falls silent after this time. It also keeps several
// gardens below the 64 scheduled notifications iOS allows per app.
export const WEEKS_AHEAD = 8;
const REMINDER_HOUR = 10;

// startedAt in milliseconds, so that this survives JSON.
export type FertiliserBed = { number: number; startedAt: number; plan: Plan };

export type FertiliserGarden = {
  id: string;
  name: string;
  // The app works the amount out from the nutrient sensor, which takes a connection.
  measured: boolean;
  beds: FertiliserBed[];
};

export type FertiliserReminder = { at: Date; title: string; body: string };

// The first morning in the given week of the bed.
function morningOfWeek(startedAt: number, week: number): Date {
  const weekStart = new Date(startedAt);
  weekStart.setDate(weekStart.getDate() + week * 7);
  const morning = new Date(weekStart);
  morning.setHours(REMINDER_HOUR, 0, 0, 0);
  if (morning < weekStart) {
    morning.setDate(morning.getDate() + 1);
  }
  return morning;
}

export function fertiliserReminders(garden: FertiliserGarden, now: Date): FertiliserReminder[] {
  // Beds due on the same morning share one reminder.
  const lines = new Map<number, string[]>();
  for (const bed of garden.beds) {
    const currentWeek = weeksSince(new Date(bed.startedAt), now);
    for (let week = currentWeek; week <= currentWeek + WEEKS_AHEAD; week += 1) {
      const stage = stageAt(bed.plan, week);
      const at = morningOfWeek(bed.startedAt, week);
      if (at <= now || (stage.spoonsPerWeek === 0 && stage.spoonsPerLitreRefill === 0)) {
        continue;
      }
      const line = `${t('bed', { number: bed.number })}: ${fertiliserHint(stage)}`;
      lines.set(at.getTime(), [...(lines.get(at.getTime()) ?? []), line]);
    }
  }
  return [...lines]
    .sort(([a], [b]) => a - b)
    .map(([at, bedLines]) => ({
      at: new Date(at),
      title: t('fertiliser_reminder_title', { name: garden.name }),
      body: garden.measured ? t('fertiliser_reminder_measured') : bedLines.join('\n'),
    }));
}
