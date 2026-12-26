import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';

import { t } from '../i18n';

// State that is loaded from the phone once and saved on every change.
export function useStored<T extends object>(key: string, empty: T) {
  const [stored, setStored] = useState(empty);
  // Saving before a successful load would replace what is on the phone.
  const loaded = useRef(false);

  useEffect(() => {
    AsyncStorage.getItem(key)
      .then((text) => {
        if (text) {
          setStored({ ...empty, ...JSON.parse(text) });
        }
        loaded.current = true;
      })
      .catch((error) => {
        console.warn(`Could not load ${key}`, error);
        Alert.alert(t('storage_title'), t('storage_read_failed'));
      });
  }, [key, empty]);

  const update = (change: (current: T) => T) =>
    setStored((current) => {
      const next = change(current);
      if (loaded.current) {
        AsyncStorage.setItem(key, JSON.stringify(next)).catch((error) => {
          console.warn(`Could not save ${key}`, error);
          Alert.alert(t('storage_title'), t('storage_write_failed'));
        });
      }
      return next;
    });

  return [stored, update] as const;
}
