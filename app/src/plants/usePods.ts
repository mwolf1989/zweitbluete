import { DEMO_GARDEN_ID, demoPods } from '../demo';
import { Series } from '../protocol';
import { GardenPods, Pod, podCount, podKey, withCount, withoutBed, withPod } from './pods';
import { useStored } from './useStored';

const STORAGE_KEY = 'zweitbluete.pods.v1';

// Keyed by device id.
type Stored = Record<string, GardenPods>;

const EMPTY: Stored = {};

const NO_PODS: GardenPods = { pods: {} };

function podsOf(stored: Stored, deviceId: string): GardenPods {
  return stored[deviceId] ?? (deviceId === DEMO_GARDEN_ID ? demoPods() : NO_PODS);
}

export function usePods(device: { id: string; series: Series } | null) {
  const [stored, updateStored] = useStored(STORAGE_KEY, EMPTY);

  const deviceId = device?.id ?? '';
  const garden = podsOf(stored, deviceId);

  const update = (change: (current: GardenPods) => GardenPods) =>
    updateStored((current) => ({ ...current, [deviceId]: change(podsOf(current, deviceId)) }));

  return {
    count: podCount(device?.series ?? 'standard', garden.count),
    podAt: (bedIndex: number, slot: number): Pod | undefined => garden.pods[podKey(bedIndex, slot)],
    // null lets the pod follow its bed again.
    setPod: (bedIndex: number, slot: number, pod: Pod | null) =>
      update((current) => withPod(current, podKey(bedIndex, slot), pod)),
    clearBed: (bedIndex: number) => update((current) => withoutBed(current, bedIndex)),
    setCount: (count: number) => update((current) => withCount(current, count)),
  };
}

export type Pods = ReturnType<typeof usePods>;
