import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';

import { DEMO_GARDEN_ID, demoPods } from '../demo';
import { Series } from '../protocol';
import { defaultPodCount, GardenPods, Pod, podKey, withCount, withoutBed, withPod } from './pods';

const STORAGE_KEY = 'zweitbluete.pods.v1';

// Keyed by device id.
type Stored = Record<string, GardenPods>;

const NO_PODS: GardenPods = { pods: {} };

function podsOf(stored: Stored, deviceId: string): GardenPods {
  return stored[deviceId] ?? (deviceId === DEMO_GARDEN_ID ? demoPods() : NO_PODS);
}

export function usePods(device: { id: string; series: Series } | null) {
  const [stored, setStored] = useState<Stored>({});

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY).then((text) => {
      if (text) {
        setStored(JSON.parse(text));
      }
    });
  }, []);

  const deviceId = device?.id ?? '';
  const garden = podsOf(stored, deviceId);

  const update = useCallback(
    (change: (current: GardenPods) => GardenPods) =>
      setStored((current) => {
        const next = { ...current, [deviceId]: change(podsOf(current, deviceId)) };
        AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        return next;
      }),
    [deviceId],
  );

  return {
    count: garden.count ?? defaultPodCount(device?.series ?? 'standard'),
    podAt: (bedIndex: number, slot: number): Pod | undefined => garden.pods[podKey(bedIndex, slot)],
    // null lets the pod follow its bed again.
    setPod: (bedIndex: number, slot: number, pod: Pod | null) =>
      update((current) => withPod(current, podKey(bedIndex, slot), pod)),
    clearBed: (bedIndex: number) => update((current) => withoutBed(current, bedIndex)),
    setCount: (count: number) => update((current) => withCount(current, count)),
  };
}

export type Pods = ReturnType<typeof usePods>;
