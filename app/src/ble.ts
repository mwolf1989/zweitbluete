import { PermissionsAndroid, Platform } from 'react-native';
import { BleErrorCode, BleManager, State } from 'react-native-ble-plx';

import { base64ToBytes, bytesToBase64 } from './base64';
import { SERVICE_UUID } from './protocol';

export const manager = new BleManager();

const ANDROID_MTU = 512;
// iOS keeps trying forever otherwise.
const CONNECT_TIMEOUT_MS = 20000;

// Before Android 12 a Bluetooth scan needs the location permission instead.
export const SCAN_NEEDS_LOCATION = Platform.OS === 'android' && Platform.Version < 31;

export type BluetoothState = 'on' | 'off' | 'unauthorized';

export type FoundGarden = {
  id: string;
  name: string;
};

export type GardenConnection = {
  read(characteristic: string): Promise<Uint8Array>;
  write(characteristic: string, value: Uint8Array): Promise<void>;
  monitor(characteristic: string, onValue: (value: Uint8Array) => void): () => void;
  onDisconnected(listener: () => void): () => void;
  disconnect(): Promise<void>;
};

// iOS asks by itself and reports a refusal as a Bluetooth state.
const ANDROID_PERMISSIONS = SCAN_NEEDS_LOCATION
  ? [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION]
  : [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT];

export async function requestBluetoothPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') {
    return true;
  }
  const result = await PermissionsAndroid.requestMultiple(ANDROID_PERMISSIONS);
  return ANDROID_PERMISSIONS.every(
    (permission) => result[permission] === PermissionsAndroid.RESULTS.GRANTED,
  );
}

// Looks without asking, for a permission granted in the settings meanwhile.
export async function hasBluetoothPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') {
    return true;
  }
  const granted = await Promise.all(
    ANDROID_PERMISSIONS.map((permission) => PermissionsAndroid.check(permission)),
  );
  return granted.every(Boolean);
}

export function watchBluetoothState(listener: (state: BluetoothState) => void): () => void {
  const subscription = manager.onStateChange((state) => {
    if (state === State.Unauthorized) {
      listener('unauthorized');
    } else {
      listener(state === State.PoweredOn ? 'on' : 'off');
    }
  }, true);
  return () => subscription.remove();
}

export function scanForGardens(
  onFound: (garden: FoundGarden) => void,
  onError: (error: Error) => void,
): () => void {
  manager.startDeviceScan([SERVICE_UUID], null, (error, device) => {
    if (error) {
      onError(error);
      return;
    }
    if (device) {
      onFound({
        id: device.id,
        name: device.localName ?? device.name ?? 'smartGarten',
      });
    }
  });
  return () => {
    manager.stopDeviceScan();
  };
}

export async function connectToGarden(id: string): Promise<GardenConnection> {
  // Android keeps the 23-byte default MTU unless asked, which cuts
  // notifications to 20 bytes; the status alone has 24. The original app
  // requests a larger MTU right after connecting, too. iOS negotiates it itself.
  const device = await manager.connectToDevice(id, {
    timeout: CONNECT_TIMEOUT_MS,
    ...(Platform.OS === 'android' ? { requestMTU: ANDROID_MTU } : null),
  });
  try {
    await device.discoverAllServicesAndCharacteristics();
  } catch (error) {
    // A garden that stays connected cannot be found again.
    await device.cancelConnection().catch(() => {});
    throw error;
  }

  return {
    async read(characteristic) {
      const result = await device.readCharacteristicForService(SERVICE_UUID, characteristic);
      return base64ToBytes(result.value ?? '');
    },
    async write(characteristic, value) {
      await device.writeCharacteristicWithResponseForService(
        SERVICE_UUID,
        characteristic,
        bytesToBase64(value),
      );
    },
    monitor(characteristic, onValue) {
      const subscription = device.monitorCharacteristicForService(
        SERVICE_UUID,
        characteristic,
        (error, result) => {
          if (error) {
            // onDisconnected reports a dropped link.
            if (
              error.errorCode !== BleErrorCode.DeviceDisconnected &&
              error.errorCode !== BleErrorCode.OperationCancelled
            ) {
              console.warn(`No more notifications from ${characteristic}`, error);
            }
            return;
          }
          if (!result?.value) {
            return;
          }
          // A throw here would be uncaught and close the app in release
          // builds, so a value that cannot be decoded is dropped instead.
          try {
            onValue(base64ToBytes(result.value));
          } catch (decodeError) {
            console.warn(`Ignoring notification from ${characteristic}`, decodeError);
          }
        },
      );
      return () => subscription.remove();
    },
    onDisconnected(listener) {
      const subscription = device.onDisconnected(() => listener());
      return () => subscription.remove();
    },
    async disconnect() {
      await device.cancelConnection();
    },
  };
}
