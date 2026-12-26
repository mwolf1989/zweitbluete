import assert from 'node:assert/strict';
import { test } from 'node:test';

import { setLanguage } from '../i18n';
import { builtInKey, builtInPlans, newCustomPlan } from './plans';
import {
  GardenPods,
  hasSecondBed,
  Pod,
  podCount,
  podDraft,
  podKey,
  podNumber,
  podsInBed,
  viewPod,
  withCount,
  withoutBed,
  withPod,
} from './pods';

setLanguage('de');

const DAY = 24 * 60 * 60 * 1000;
const plans = builtInPlans('E');
const tomatoes = plans.find((plan) => plan.key === builtInKey(5))!;
const now = new Date(2026, 11, 22);
const bed = { plan: tomatoes, startedAt: new Date(now.getTime() - 15 * DAY) };
const parsley: Pod = {
  kind: 'plant',
  plant: { name: 'Petersilie', programId: 2, plantedAt: now.getTime() - 8 * DAY, note: 'Glatte Sorte' },
};

test('the S has one bed of three, the others start with two', () => {
  assert.deepEqual((['S', 'E', 'standard'] as const).map(hasSecondBed), [false, true, true]);
  assert.deepEqual((['S', 'E', 'standard'] as const).map((series) => podCount(series, undefined)), [3, 6, 6]);
  assert.deepEqual([podCount('S', 5), podCount('E', 5)], [3, 5]);
  assert.deepEqual([podsInBed(3, 0), podsInBed(3, 1)], [3, 0]);
});

test('pods fill the first bed first and are numbered through', () => {
  for (const count of [3, 4, 5, 6]) {
    const numbers = [0, 1].flatMap((bedIndex) =>
      Array.from({ length: podsInBed(count, bedIndex) }, (_, slot) => podNumber(count, bedIndex, slot)),
    );
    assert.deepEqual(numbers, Array.from({ length: count }, (_, index) => index + 1));
  }
});

test('a pod without an entry follows its bed', () => {
  assert.deepEqual(viewPod(undefined, bed, plans, now), {
    kind: 'bed',
    name: 'Tomaten',
    week: 2,
    image: 'progress-1',
    hasNote: false,
  });
});

test('a planted pod has its own name, week and note', () => {
  const view = viewPod(parsley, bed, plans, now);
  assert.ok(view.kind === 'plant');
  assert.deepEqual([view.name, view.week, view.hasNote], ['Petersilie', 1, true]);
});

test('a pod without a name goes by its plant type', () => {
  const view = viewPod({ kind: 'plant', plant: { ...parsley.plant, name: '', note: '' } }, bed, plans, now);
  assert.ok(view.kind === 'plant');
  assert.deepEqual([view.name, view.hasNote], ['Kräuter', false]);
});

test('an empty pod stays empty', () => {
  assert.deepEqual(viewPod({ kind: 'empty' }, bed, plans, now), { kind: 'empty' });
});

test('the form starts with the stored plant or with the bed', () => {
  assert.equal(podDraft(parsley, bed), parsley.plant);
  const fromBed = { name: '', programId: 5, plantedAt: bed.startedAt.getTime(), note: '' };
  assert.deepEqual(podDraft(undefined, bed), fromBed);
  assert.deepEqual(podDraft({ kind: 'empty' }, bed), fromBed);
  assert.equal(podDraft(undefined, { ...bed, plan: newCustomPlan('x', 'standard') }).programId, 255);
});

test('pods can be set, reset and cleared per bed', () => {
  let garden: GardenPods = { pods: {} };
  garden = withPod(garden, podKey(0, 0), parsley);
  garden = withPod(garden, podKey(0, 1), { kind: 'empty' });
  garden = withPod(garden, podKey(1, 0), parsley);
  assert.deepEqual(Object.keys(withPod(garden, podKey(0, 0), null).pods), ['0/1', '1/0']);
  assert.deepEqual(withoutBed(garden, 0).pods, { '1/0': parsley });
});

test('the count stays between three and six and keeps hidden pods', () => {
  const garden = withPod({ pods: {} }, podKey(0, 2), parsley);
  assert.equal(withCount(garden, 2).count, 3);
  assert.equal(withCount(garden, 7).count, 6);
  assert.deepEqual(withCount(garden, 3).pods, garden.pods);
});
