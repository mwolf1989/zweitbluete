import assert from 'node:assert/strict';
import { test } from 'node:test';

import { setLanguage } from '../i18n';
import { FertiliserGarden, fertiliserReminders, WEEKS_AHEAD } from './fertiliserReminders';
import { builtInKey, builtInPlans } from './plans';

setLanguage('de');

const basil = builtInPlans('E').find((plan) => plan.key === builtInKey(1))!;
// Local time; the bed is started on a Friday evening.
const started = new Date(2027, 2, 5, 18, 30);
const morning = (day: number) => new Date(2027, 2, day, 10, 0);

const garden = (change: Partial<FertiliserGarden> = {}): FertiliserGarden => ({
  id: 'a',
  name: 'smartGarten12AB34',
  measured: false,
  beds: [{ number: 1, startedAt: started.getTime(), plan: basil }],
  ...change,
});

test('reminders name the garden and follow the plan week by week', () => {
  const reminders = fertiliserReminders(garden(), started);
  // Nothing during the two weeks of germination, then the first morning of
  // each week, at the same local hour across the change to summer time.
  assert.deepEqual(
    reminders.slice(0, 3).map(({ at }) => at),
    [morning(20), morning(27), morning(34)],
  );
  assert.equal(reminders.length, WEEKS_AHEAD - 1);
  assert.equal(reminders[0].title, 'smartGarten12AB34: Zeit zum Düngen');
  assert.equal(reminders[0].body, 'Beet 1: Diese Woche 3 Löffel Dünger');
  assert.equal(reminders[1].body, 'Beet 1: Beim Nachgießen 0,75 Löffel Dünger pro Liter');
});

test('a reminder that is already past is left out', () => {
  assert.deepEqual(fertiliserReminders(garden(), morning(20))[0].at, morning(27));
});

test('beds due on the same morning share a reminder, others get their own', () => {
  const second = (startedAt: Date) =>
    garden({
      beds: [...garden().beds, { number: 2, startedAt: startedAt.getTime(), plan: basil }],
    });
  const together = fertiliserReminders(second(new Date(2027, 2, 5, 19, 0)), started);
  assert.equal(
    together[0].body,
    'Beet 1: Diese Woche 3 Löffel Dünger\nBeet 2: Diese Woche 3 Löffel Dünger',
  );
  const apart = fertiliserReminders(second(new Date(2027, 2, 7, 18, 0)), started);
  assert.deepEqual(
    apart.slice(0, 2).map(({ at }) => at),
    [morning(20), morning(22)],
  );
});

test('with a nutrient reading the amount is left to the app', () => {
  assert.equal(
    fertiliserReminders(garden({ measured: true }), started)[0].body,
    'Verbinde dich, dann berechnet die App die Menge aus dem Messwert.',
  );
});

test('a garden without growing beds gets no reminders', () => {
  assert.deepEqual(fertiliserReminders(garden({ beds: [] }), started), []);
});
