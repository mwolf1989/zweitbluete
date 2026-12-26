import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import {
  BluetoothState,
  connectToGarden,
  FoundGarden,
  GardenConnection,
  hasBluetoothPermission,
  requestBluetoothPermission,
  scanForGardens,
  watchBluetoothState,
} from './ble';
import { connectToDemoGarden, DEMO_GARDEN_ID } from './demo';
import { t } from './i18n';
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
  firmwareOutdated,
  GardenStatus,
  isSnoozedAt,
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
// Android refuses more than five scan starts within 30 seconds.
const SCAN_RETRY_AFTER_MS = 10000;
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
  status: GardenStatus;
};

export type GardenState =
  | { phase: 'scanning'; found: FoundGarden[] }
  | { phase: 'connecting'; name: string }
  | { phase: 'connected'; garden: Garden };

function describe(error: unknown): string {
  return t('error', { message: error instanceof Error ? error.message : String(error) });
}

// The last garden only serves to reconnect; losing it is not worth a message.
function warnStorage(error: unknown) {
  console.warn('Could not access the last garden', error);
}

export function useGarden() {
  const [bluetooth, setBluetooth] = useState<BluetoothState>('off');
  const [permission, setPermission] = useState<boolean | null>(null);
  const bluetoothOn = bluetooth === 'on';
  const permitted = bluetooth === 'unauthorized' ? false : permission;
  const [state, setState] = useState<GardenState>({ phase: 'scanning', found: [] });
  const [error, setError] = useState<string | null>(null);
  const connection = useRef<GardenConnection | null>(null);
  const mounted = useRef(true);
  const lastDeviceId = useRef<string | null>(null);
  const [nothingFound, setNothingFound] = useState(false);
  const [calibration, setCalibration] = useState<Calibration>('idle');
  const [nutrientCalibration, setNutrientCalibration] = useState<Calibration>('idle');
  const nutrientCalibrating = useRef(false);

  useEffect(() => {
    AsyncStorage.getItem(LAST_DEVICE_KEY).then((id) => {
      lastDeviceId.current = id;
    }, warnStorage);
  }, []);

  // Android can close the screen and keep the process, and with it the
  // connection. A garden that stays connected cannot be found again.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const link = connection.current;
      connection.current = null;
      link?.disconnect().catch(() => {});
    };
  }, []);

  useEffect(() => watchBluetoothState(setBluetooth), []);

  useEffect(() => {
    requestBluetoothPermission().then(setPermission, () => setPermission(false));
  }, []);

  // The hint sends people to the settings; notice when they come back.
  useEffect(() => {
    if (permission !== false) {
      return;
    }
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        hasBluetoothPermission().then(setPermission, () => {});
      }
    });
    return () => subscription.remove();
  }, [permission]);

  const scanning = state.phase === 'scanning';
  useEffect(() => {
    if (!scanning || !bluetoothOn || !permitted) {
      return;
    }
    const onFound = (garden: FoundGarden) =>
      setState((current) => {
        if (current.phase !== 'scanning') {
          return current;
        }
        // Gardens report again and again; each keeps its place in the list.
        const known = current.found.some((other) => other.id === garden.id);
        return {
          phase: 'scanning',
          found: known
            ? current.found.map((other) => (other.id === garden.id ? garden : other))
            : [...current.found, garden],
        };
      });
    // An error ends the scan, for example while location is switched off.
    let retry: ReturnType<typeof setTimeout> | undefined;
    const scan = () =>
      scanForGardens(onFound, (scanError) => {
        setError(describe(scanError));
        clearTimeout(retry);
        retry = setTimeout(() => {
          setError(null);
          stop = scan();
        }, SCAN_RETRY_AFTER_MS);
      });
    let stop = scan();
    return () => {
      clearTimeout(retry);
      stop();
    };
  }, [scanning, bluetoothOn, permitted]);

  const connect = useCallback(async (found: FoundGarden) => {
    setError(null);
    setCalibration('idle');
    setNutrientCalibration('idle');
    nutrientCalibrating.current = false;
    setState({ phase: 'connecting', name: found.name });
    let firmware = '';
    try {
      const link =
        found.id === DEMO_GARDEN_ID ? await connectToDemoGarden() : await connectToGarden(found.id);
      if (!mounted.current) {
        await link.disconnect().catch(() => {});
        return;
      }
      connection.current = link;
      link.onDisconnected(() => {
        // The event can arrive after another garden has been connected.
        if (connection.current !== link) {
          return;
        }
        connection.current = null;
        setState({ phase: 'scanning', found: [] });
      });

      // The device clock drifts or resets and cannot be read back, so it is
      // set on every connection before anything depends on the schedule.
      await link.write(CHARACTERISTIC.time, encodeDeviceTime(new Date()));

      firmware = decodeFirmwareVersion(await link.read(CHARACTERISTIC.firmware));
      const garden: Garden = {
        id: found.id,
        name: found.name,
        firmware,
        beds: decodeGardenInfo(await link.read(CHARACTERISTIC.gardenInfo)),
        sensorConfig: decodeSensorConfig(await link.read(CHARACTERISTIC.sensorConfig)),
        series: decodeSeries(await link.read(CHARACTERISTIC.series)),
        light: decodeLight(await link.read(CHARACTERISTIC.light)),
        status: decodeStatus(await link.read(CHARACTERISTIC.status)),
      };
      // The device keeps a pause that is over. If its clock ever fell back, the
      // lamp would stay dark until that old time comes round again.
      if (garden.light.snoozeUntil > 0 && !isSnoozedAt(garden.light, new Date())) {
        garden.light = { ...garden.light, snoozeUntil: 0 };
        await link.write(CHARACTERISTIC.light, encodeLight(garden.light));
      }
      setState({ phase: 'connected', garden });

      if (found.id !== DEMO_GARDEN_ID) {
        lastDeviceId.current = found.id;
        AsyncStorage.setItem(LAST_DEVICE_KEY, found.id).catch(warnStorage);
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
            setError(describe(resetError));
          },
        );
      });
    } catch (connectError) {
      const link = connection.current;
      connection.current = null;
      link?.disconnect().catch(() => {});
      // Nobody knows how firmware before 1.10 answers; say so if it fails here.
      setError(
        firmwareOutdated(firmware)
          ? `${t('firmware_outdated_connect', { version: firmware })} ${describe(connectError)}`
          : describe(connectError),
      );
      setState({ phase: 'scanning', found: [] });
    }
  }, []);

  const connectedId = state.phase === 'connected' ? state.garden.id : null;
  const disconnect = async () => {
    const link = connection.current;
    connection.current = null;
    // Disconnecting on purpose should not reconnect straight away. Leaving the
    // demo says nothing about the real garden.
    if (connectedId !== DEMO_GARDEN_ID) {
      lastDeviceId.current = null;
      AsyncStorage.removeItem(LAST_DEVICE_KEY).catch(warnStorage);
    }
    setState({ phase: 'scanning', found: [] });
    await link?.disconnect().catch(() => {});
  };

  // Writes a value and keeps what the device then reports. Returns whether the
  // device took it.
  const store = async (
    characteristic: string,
    encode: () => Uint8Array,
    decode: (bytes: Uint8Array) => Partial<Garden>,
  ): Promise<boolean> => {
    const link = connection.current;
    if (!link) {
      return false;
    }
    setError(null);
    try {
      await link.write(characteristic, encode());
      const stored = decode(await link.read(characteristic));
      setState((current) =>
        current.phase === 'connected'
          ? { phase: 'connected', garden: { ...current.garden, ...stored } }
          : current,
      );
      return true;
    } catch (writeError) {
      setError(describe(writeError));
      return false;
    }
  };

  const saveLight = (light: LightSchedule) =>
    store(CHARACTERISTIC.light, () => encodeLight(light), (bytes) => ({ light: decodeLight(bytes) }));

  // The new setting applies after a restart of the device.
  const saveSensorBar = (bar: SensorBar) =>
    store(CHARACTERISTIC.sensorConfig, () => encodeSensorBar(bar), (bytes) => ({
      sensorConfig: decodeSensorConfig(bytes),
    }));

  const saveBeds = (beds: [Bed, Bed]) =>
    store(CHARACTERISTIC.gardenInfo, () => encodeGardenInfo(beds), (bytes) => ({
      beds: decodeGardenInfo(bytes),
    }));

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
      setError(describe(writeError));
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
      setError(describe(writeError));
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
  // starting value; emptying the last bed undoes that.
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
      setError(describe(writeError));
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
