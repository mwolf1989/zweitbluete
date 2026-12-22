import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  connectToGarden,
  FoundGarden,
  GardenConnection,
  requestBluetoothPermission,
  scanForGardens,
  watchBluetoothState,
} from './ble';
import { connectToDemoGarden, DEMO_GARDEN_ID } from './demo';
import {
  Bed,
  BED_START_EC,
  CALIBRATION_READY,
  CHARACTERISTIC,
  decodeFirmwareVersion,
  decodeGardenInfo,
  decodeLight,
  decodeSensorConfig,
  decodeSeries,
  decodeStatus,
  encodeDeviceTime,
  encodeGardenInfo,
  encodeLight,
  encodeNutrientCalibration,
  supportsUserNutrientCalibration,
  encodeSensorBar,
  FILL_CALIBRATION_RUNNING,
  FILL_CALIBRATION_START,
  GardenStatus,
  LightSchedule,
  REFERENCE_SOLUTION_EC,
  SensorBar,
  SensorConfig,
  Series,
  USER_NUTRIENT_RESET,
} from './protocol';
import { scheduleReminder } from './reminder';

const LAST_DEVICE_KEY = 'zweitbluete.lastDevice';
const SCAN_HINT_AFTER_MS = 15000;
const CALIBRATION_TIMEOUT_MS = 60000;

export type Calibration = 'idle' | 'running' | 'done' | 'failed';

export type Garden = {
  id: string;
  name: string;
  firmware: string;
  beds: [Bed, Bed];
  sensorConfig: SensorConfig;
  series: Series;
  light: LightSchedule;
  status: GardenStatus | null;
};

export type GardenState =
  | { phase: 'scanning'; found: FoundGarden[] }
  | { phase: 'connecting'; name: string }
  | { phase: 'connected'; garden: Garden };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useGarden() {
  const [bluetoothOn, setBluetoothOn] = useState(false);
  const [permitted, setPermitted] = useState<boolean | null>(null);
  const [state, setState] = useState<GardenState>({ phase: 'scanning', found: [] });
  const [error, setError] = useState<string | null>(null);
  const connection = useRef<GardenConnection | null>(null);
  const lastDeviceId = useRef<string | null>(null);
  const [nothingFound, setNothingFound] = useState(false);
  const [calibration, setCalibration] = useState<Calibration>('idle');
  const [nutrientCalibration, setNutrientCalibration] = useState<Calibration>('idle');
  const nutrientCalibrating = useRef(false);

  useEffect(() => {
    AsyncStorage.getItem(LAST_DEVICE_KEY).then((id) => {
      lastDeviceId.current = id;
    });
  }, []);

  useEffect(() => watchBluetoothState(setBluetoothOn), []);

  useEffect(() => {
    requestBluetoothPermission().then(setPermitted, () => setPermitted(false));
  }, []);

  const scanning = state.phase === 'scanning';
  useEffect(() => {
    if (!scanning || !bluetoothOn || !permitted) {
      return;
    }
    return scanForGardens(
      (garden) =>
        setState((current) =>
          current.phase === 'scanning'
            ? {
                phase: 'scanning',
                found: [...current.found.filter((other) => other.id !== garden.id), garden],
              }
            : current,
        ),
      (scanError) => setError(messageOf(scanError)),
    );
  }, [scanning, bluetoothOn, permitted]);

  const connect = useCallback(async (found: FoundGarden) => {
    setError(null);
    setCalibration('idle');
    setNutrientCalibration('idle');
    nutrientCalibrating.current = false;
    setState({ phase: 'connecting', name: found.name });
    try {
      const link =
        found.id === DEMO_GARDEN_ID ? await connectToDemoGarden() : await connectToGarden(found.id);
      connection.current = link;
      link.onDisconnected(() => {
        connection.current = null;
        setState({ phase: 'scanning', found: [] });
      });

      // The device clock drifts or resets and cannot be read back, so it is
      // set on every connection before anything depends on the schedule.
      await link.write(CHARACTERISTIC.time, encodeDeviceTime(new Date()));

      const garden: Garden = {
        id: found.id,
        name: found.name,
        firmware: decodeFirmwareVersion(await link.read(CHARACTERISTIC.firmware)),
        beds: decodeGardenInfo(await link.read(CHARACTERISTIC.gardenInfo)),
        sensorConfig: decodeSensorConfig(await link.read(CHARACTERISTIC.sensorConfig)),
        series: decodeSeries(await link.read(CHARACTERISTIC.series)),
        light: decodeLight(await link.read(CHARACTERISTIC.light)),
        status: decodeStatus(await link.read(CHARACTERISTIC.status)),
      };
      setState({ phase: 'connected', garden });

      if (found.id !== DEMO_GARDEN_ID) {
        lastDeviceId.current = found.id;
        AsyncStorage.setItem(LAST_DEVICE_KEY, found.id);
        scheduleReminder().catch((reminderError) =>
          console.warn('Could not schedule the reminder', reminderError),
        );
      }

      link.monitor(CHARACTERISTIC.status, (value) => {
        const status = decodeStatus(value);
        setState((current) =>
          current.phase === 'connected'
            ? { phase: 'connected', garden: { ...current.garden, status } }
            : current,
        );
      });
      link.monitor(CHARACTERISTIC.fillCalibration, (value) => {
        if (value[0] !== FILL_CALIBRATION_RUNNING) {
          setCalibration((current) => (current === 'running' ? 'done' : current));
        }
      });
      link.monitor(CHARACTERISTIC.nutrientCalibration, (value) => {
        if (value[0] !== CALIBRATION_READY || !nutrientCalibrating.current) {
          return;
        }
        nutrientCalibrating.current = false;
        // A new factory calibration makes an older user calibration
        // meaningless. Firmware before 1.6 has no user calibration to reset.
        if (!supportsUserNutrientCalibration(garden.firmware)) {
          setNutrientCalibration('done');
          return;
        }
        link.write(CHARACTERISTIC.userNutrientCalibration, USER_NUTRIENT_RESET).then(
          () => setNutrientCalibration('done'),
          (resetError) => {
            setNutrientCalibration('failed');
            setError(messageOf(resetError));
          },
        );
      });
    } catch (connectError) {
      const link = connection.current;
      connection.current = null;
      link?.disconnect().catch(() => {});
      setError(messageOf(connectError));
      setState({ phase: 'scanning', found: [] });
    }
  }, []);

  const disconnect = useCallback(async () => {
    const link = connection.current;
    connection.current = null;
    // Disconnecting on purpose should not reconnect straight away.
    lastDeviceId.current = null;
    AsyncStorage.removeItem(LAST_DEVICE_KEY);
    setState({ phase: 'scanning', found: [] });
    await link?.disconnect().catch(() => {});
  }, []);

  const saveLight = useCallback(async (light: LightSchedule) => {
    const link = connection.current;
    if (!link) {
      return;
    }
    setError(null);
    try {
      await link.write(CHARACTERISTIC.light, encodeLight(light));
      const stored = decodeLight(await link.read(CHARACTERISTIC.light));
      setState((current) =>
        current.phase === 'connected'
          ? { phase: 'connected', garden: { ...current.garden, light: stored } }
          : current,
      );
    } catch (writeError) {
      setError(messageOf(writeError));
    }
  }, []);

  // Returns whether the device took the new setting; it applies after a restart.
  const saveSensorBar = useCallback(async (bar: SensorBar): Promise<boolean> => {
    const link = connection.current;
    if (!link) {
      return false;
    }
    setError(null);
    try {
      await link.write(CHARACTERISTIC.sensorConfig, encodeSensorBar(bar));
      const stored = decodeSensorConfig(await link.read(CHARACTERISTIC.sensorConfig));
      setState((current) =>
        current.phase === 'connected'
          ? { phase: 'connected', garden: { ...current.garden, sensorConfig: stored } }
          : current,
      );
      return true;
    } catch (writeError) {
      setError(messageOf(writeError));
      return false;
    }
  }, []);

  const calibrateFillLevel = useCallback(async () => {
    const link = connection.current;
    if (!link) {
      return;
    }
    setError(null);
    setCalibration('running');
    try {
      await link.write(CHARACTERISTIC.fillCalibration, FILL_CALIBRATION_START);
    } catch (writeError) {
      setCalibration('failed');
      setError(messageOf(writeError));
    }
  }, []);

  useEffect(() => {
    if (calibration !== 'running') {
      return;
    }
    const timer = setTimeout(() => setCalibration('failed'), CALIBRATION_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [calibration]);

  const calibrateNutrientSensor = useCallback(async () => {
    const link = connection.current;
    if (!link) {
      return;
    }
    setError(null);
    setNutrientCalibration('running');
    nutrientCalibrating.current = true;
    try {
      await link.write(
        CHARACTERISTIC.nutrientCalibration,
        encodeNutrientCalibration(REFERENCE_SOLUTION_EC),
      );
    } catch (writeError) {
      nutrientCalibrating.current = false;
      setNutrientCalibration('failed');
      setError(messageOf(writeError));
    }
  }, []);

  useEffect(() => {
    if (nutrientCalibration !== 'running') {
      return;
    }
    const timer = setTimeout(() => {
      nutrientCalibrating.current = false;
      setNutrientCalibration('failed');
    }, CALIBRATION_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [nutrientCalibration]);

  // At bed start the original app declares the water at hand to be the
  // starting value; emptying a bed undoes that.
  const setUserNutrientBaseline = useCallback(async (active: boolean) => {
    const link = connection.current;
    if (!link) {
      return;
    }
    try {
      await link.write(
        CHARACTERISTIC.userNutrientCalibration,
        active ? encodeNutrientCalibration(BED_START_EC) : USER_NUTRIENT_RESET,
      );
    } catch (writeError) {
      setError(messageOf(writeError));
    }
  }, []);

  // Returns whether the device took the new beds.
  const saveBeds = useCallback(async (beds: [Bed, Bed]) => {
    const link = connection.current;
    if (!link) {
      return false;
    }
    setError(null);
    try {
      await link.write(CHARACTERISTIC.gardenInfo, encodeGardenInfo(beds));
      const stored = decodeGardenInfo(await link.read(CHARACTERISTIC.gardenInfo));
      setState((current) =>
        current.phase === 'connected'
          ? { phase: 'connected', garden: { ...current.garden, beds: stored } }
          : current,
      );
      return true;
    } catch (writeError) {
      setError(messageOf(writeError));
      return false;
    }
  }, []);

  // Reconnect to the garden used last time as soon as it shows up.
  const found = state.phase === 'scanning' ? state.found : null;
  useEffect(() => {
    const known = found?.find((garden) => garden.id === lastDeviceId.current);
    if (known) {
      connect(known);
    }
  }, [found, connect]);

  const searching = scanning && bluetoothOn && permitted === true && found?.length === 0;
  useEffect(() => {
    if (!searching) {
      return;
    }
    const timer = setTimeout(() => setNothingFound(true), SCAN_HINT_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setNothingFound(false);
    };
  }, [searching]);

  return {
    bluetoothOn,
    permitted,
    state,
    error,
    nothingFound,
    calibration,
    nutrientCalibration,
    connect,
    disconnect,
    saveLight,
    saveBeds,
    saveSensorBar,
    calibrateFillLevel,
    calibrateNutrientSensor,
    setUserNutrientBaseline,
  };
}
