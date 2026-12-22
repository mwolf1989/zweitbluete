// What grows in each single plant pod. The device knows only its two beds, so
// this lives on the phone. Light, water and fertiliser keep following the bed.
import { Series } from '../protocol';
import { builtInKey, Plan, programIdOf, progressImage, ImageKey, weeksSince } from './plans';

export type PodPlant = {
  // Free text; empty means the pod goes by the name of its plant type.
  name: string;
  // Built-in program that supplies the picture and the fallback name.
  programId: number;
  // Milliseconds since 1970.
  plantedAt: number;
  note: string;
};

// A pod without an entry follows its bed.
export type Pod = { kind: 'plant'; plant: PodPlant } | { kind: 'empty' };

export type GardenPods = {
  // Set once the user changes it; see podCount.
  count?: number;
  // Keyed by podKey. Pods beyond the current count stay stored.
  pods: Record<string, Pod>;
};

export const POD_COUNT = { min: 3, max: 6 } as const;

export const NAME_LENGTH = 40;
export const NOTE_LENGTH = 300;

const PODS_PER_BED = 3;

// The S has a single bed, although every device stores two.
export function hasSecondBed(series: Series): boolean {
  return series !== 'S';
}

// The device reports its series but not its number of pods. The S always has
// three; the others start with the six the vendor sold the E and X with.
export function podCount(series: Series, chosen: number | undefined): number {
  return hasSecondBed(series) ? (chosen ?? 2 * PODS_PER_BED) : PODS_PER_BED;
}

// The first bed fills up before the second one gets any pods.
export function podsInBed(count: number, bedIndex: number): number {
  return Math.min(PODS_PER_BED, Math.max(0, count - bedIndex * PODS_PER_BED));
}

// Pods are numbered through both beds, starting at 1.
export function podNumber(count: number, bedIndex: number, slot: number): number {
  return (bedIndex === 0 ? 0 : podsInBed(count, 0)) + slot + 1;
}

export function podKey(bedIndex: number, slot: number): string {
  return `${bedIndex}/${slot}`;
}

export function withPod(garden: GardenPods, key: string, pod: Pod | null): GardenPods {
  const pods = { ...garden.pods };
  if (pod) {
    pods[key] = pod;
  } else {
    delete pods[key];
  }
  return { ...garden, pods };
}

export function withoutBed(garden: GardenPods, bedIndex: number): GardenPods {
  return {
    ...garden,
    pods: Object.fromEntries(
      Object.entries(garden.pods).filter(([key]) => !key.startsWith(`${bedIndex}/`)),
    ),
  };
}

export function withCount(garden: GardenPods, count: number): GardenPods {
  return { ...garden, count: Math.min(POD_COUNT.max, Math.max(POD_COUNT.min, count)) };
}

export type GrowingBedInfo = { plan: Plan; startedAt: Date };

export type PodView =
  | { kind: 'empty' }
  | { kind: 'bed' | 'plant'; name: string; week: number; image: ImageKey; hasNote: boolean };

function planOf(plans: Plan[], programId: number): Plan {
  return (
    plans.find((plan) => plan.key === builtInKey(programId)) ??
    plans.find((plan) => plan.key === builtInKey(255))!
  );
}

export function viewPod(pod: Pod | undefined, bed: GrowingBedInfo, plans: Plan[], now: Date): PodView {
  if (!pod) {
    const week = weeksSince(bed.startedAt, now);
    return { kind: 'bed', name: bed.plan.name, week, image: progressImage(bed.plan, week), hasNote: false };
  }
  if (pod.kind === 'empty') {
    return pod;
  }
  const { name, programId, plantedAt, note } = pod.plant;
  const plan = planOf(plans, programId);
  const week = weeksSince(new Date(plantedAt), now);
  return {
    kind: 'plant',
    name: name || plan.name,
    week,
    image: progressImage(plan, week),
    hasNote: note !== '',
  };
}

// What the form starts with: the stored plant, or the values of the bed.
export function podDraft(pod: Pod | undefined, bed: GrowingBedInfo): PodPlant {
  return pod?.kind === 'plant'
    ? pod.plant
    : { name: '', programId: programIdOf(bed.plan), plantedAt: bed.startedAt.getTime(), note: '' };
}
