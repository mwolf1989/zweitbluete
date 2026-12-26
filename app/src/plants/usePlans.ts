import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

import { Series } from '../protocol';
import { builtInPlans, Plan, planOf } from './plans';

const STORAGE_KEY = 'zweitbluete.plans.v1';

type Stored = {
  customPlans: Plan[];
  // Plan chosen per bed, keyed by `${deviceId}/${bedIndex}`. The device only
  // stores a built-in program id, so custom choices live on the phone.
  assignments: Record<string, string>;
};

const EMPTY: Stored = { customPlans: [], assignments: {} };

export type PlanDevice = { id: string; series: Series };

export function usePlans(device: PlanDevice | null) {
  const [stored, setStored] = useState<Stored>(EMPTY);

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY).then((text) => {
      if (text) {
        setStored({ ...EMPTY, ...JSON.parse(text) });
      }
    });
  }, []);

  const update = (change: (current: Stored) => Stored) =>
    setStored((current) => {
      const next = change(current);
      AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    });

  const deviceId = device?.id ?? '';
  const plans = [...builtInPlans(device?.series ?? 'standard'), ...stored.customPlans];

  const planForBed = (bedIndex: number, programId: number): Plan => {
    const assigned = stored.assignments[`${deviceId}/${bedIndex}`];
    return plans.find((plan) => plan.key === assigned) ?? planOf(plans, programId);
  };

  const assign = (bedIndex: number, planKey: string) =>
    update((current) => ({
      ...current,
      assignments: { ...current.assignments, [`${deviceId}/${bedIndex}`]: planKey },
    }));

  const savePlan = (plan: Plan) =>
    update((current) => ({
      ...current,
      customPlans: [...current.customPlans.filter((other) => other.key !== plan.key), plan],
    }));

  const deletePlan = (planKey: string) =>
    update((current) => ({
      ...current,
      customPlans: current.customPlans.filter((plan) => plan.key !== planKey),
      assignments: Object.fromEntries(
        Object.entries(current.assignments).filter(([, key]) => key !== planKey),
      ),
    }));

  return { plans, planForBed, assign, savePlan, deletePlan };
}

export type Plans = ReturnType<typeof usePlans>;
