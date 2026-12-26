import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

// State that is loaded from the phone once and saved on every change.
export function useStored<T extends object>(key: string, empty: T) {
  const [stored, setStored] = useState(empty);

  useEffect(() => {
    AsyncStorage.getItem(key).then((text) => {
      if (text) {
        setStored({ ...empty, ...JSON.parse(text) });
      }
    });
  }, [key, empty]);

  const update = (change: (current: T) => T) =>
    setStored((current) => {
      const next = change(current);
      AsyncStorage.setItem(key, JSON.stringify(next));
      return next;
    });

  return [stored, update] as const;
}
