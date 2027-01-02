// smartGarten BLE protocol, firmware 1.10.0. See ../../docs/protocol.md for
// how each layout was established and which parts are still unconfirmed.

export const SERVICE_UUID = '71d7fe50-a841-4c27-9a80-5307bee17c2a';

const characteristic = (id: string) => `b954${id}-3156-4921-a5c3-ed399d9b4433`;

export const CHARACTERISTIC = {
  firmware: characteristic('4000'),
  gardenInfo: characteristic('4001'),
  status: characteristic('4002'),
  light: characteristic('4003'),
  time: characteristic('400f'),
  fillCalibration: characteristic('4012'),
  nutrientCalibration: characteristic('4013'),
  userNutrientCalibration: characteristic('4014'),
  series: characteristic('4015'),
  sensorConfig: characteristic('4016'),
} as const;

export const MINUTES_PER_DAY = 24 * 60;
const MIN_LIGHT_MINUTES = 30;

// The device reports which product line it is. The original app calls 0
// "Standard_X" (the models with a sensor bar), 1 "S" and 2 "E", and picks its
// plant database accordingly.
export type Series = 'standard' | 'S' | 'E';

export function decodeSeries(bytes: Uint8Array): Series {
  return bytes[0] === 1 ? 'S' : bytes[0] === 2 ? 'E' : 'standard';
}

// Fill-level calibration (4012): writing a single 0x01 starts it. The value
// reads 2 while the firmware averages ten distance samples, and changes again
// when it is done.
export const FILL_CALIBRATION_START = Uint8Array.of(1);
export const FILL_CALIBRATION_RUNNING = 2;

// Nutrient sensor calibration, as the original app does it. Both
// characteristics take 0x01 followed by the value the current reading should
// become (float32 big-endian) and read 0 again once the firmware is done.
// - 4013, factory: with the probe in a 1450 µS/cm reference solution.
// - 4014, user: when a bed starts, the water at hand is declared to be 530,
//   which evens out hard or soft tap water. A single 0x03 undoes it.
export const REFERENCE_SOLUTION_EC = 1450;
export const BED_START_EC = 530;
export const USER_NUTRIENT_RESET = Uint8Array.of(3);
export const CALIBRATION_READY = 0;

export function encodeNutrientCalibration(targetEc: number): Uint8Array {
  const bytes = new Uint8Array(5);
  bytes[0] = 1;
  new DataView(bytes.buffer).setFloat32(1, targetEc, false);
  return bytes;
}

export function firmwareAtLeast(version: string, major: number, minor: number): boolean {
  const [actualMajor = 0, actualMinor = 0] = version.split('.').map(Number);
  return actualMajor > major || (actualMajor === major && actualMinor >= minor);
}

// The original app uses the factory calibration of the nutrient sensor from
// firmware 1.2 on and the user calibration from 1.6 on.
export function supportsFactoryNutrientCalibration(version: string): boolean {
  return firmwareAtLeast(version, 1, 2);
}

export function supportsUserNutrientCalibration(version: string): boolean {
  return firmwareAtLeast(version, 1, 6);
}

// 1.10.0 is the last firmware the vendor released, and the only one the app
// has been tested with. Older gardens get a hint; Zweitblüte cannot update
// them. A version string that does not parse is not flagged.
export const LATEST_FIRMWARE = '1.10.0';

export function firmwareOutdated(version: string): boolean {
  const [major, minor] = version.split('.').map(Number);
  if (!Number.isInteger(major) || !Number.isInteger(minor)) {
    return false;
  }
  return !firmwareAtLeast(version, 1, 10);
}

// The firmware maps the sensor's distance to the water surface onto percent:
// 38 mm is a full tank (100 %), 126 mm further down is empty (0 %).
// Calibration declares the current distance to be those 38 mm.
const WATER_FULL_DISTANCE_MM = 38;
const WATER_RANGE_MM = 126;

export function waterDistanceMm(levelPercent: number): number {
  return WATER_FULL_DISTANCE_MM + (1 - levelPercent / 100) * WATER_RANGE_MM;
}

export type GardenStatus = {
  waterLevelPercent: number;
  airTemperatureCelsius: number;
  humidityPercent: number;
  waterTemperatureCelsius: number;
  // Nutrient reading with the factory calibration and with the user's own.
  // The original app labels both as EC in µS/cm.
  factoryEc: number;
  userEc: number;
};

// The firmware does not notice a missing sensor bar: the sensor config still
// says v1 or v2 and the status keeps coming, only with every reading at
// exactly 0 (seen on a smartGarten E with firmware 1.10.0). A real air sensor
// never reports 0.0 °C together with 0.0 % humidity, so that pair means the
// air sensor is absent. A water level of exactly 0 alone can be an empty
// tank; it only counts as missing when the air sensor is missing too.
export type AvailableReadings = { air: boolean; water: boolean };

export function availableReadings(status: GardenStatus, config: SensorConfig): AvailableReadings {
  const air =
    config.airTemperatureHumidity > 0 &&
    !(status.airTemperatureCelsius === 0 && status.humidityPercent === 0);
  const water = config.waterLevel > 0 && !(status.waterLevelPercent === 0 && !air);
  return { air, water };
}

// Nutrient reading in µS/cm. A value of 0 means the probe is dry or missing.
export function measuredEcOf(status: GardenStatus, config: SensorConfig): number | null {
  const reading = status.userEc > 0 ? status.userEc : status.factoryEc;
  return config.tds > 0 && reading > 0 ? reading : null;
}

export type LightSchedule = {
  startHour: number;
  startMinute: number;
  durationMinutes: number;
  intensity: number; // 0-255
  // Device-clock seconds until which the lamp stays off; 0 means no snooze.
  snoozeUntil: number;
};

// A bed that has not been started has no start time. The firmware only stores
// these bytes, so "start 0" as the empty value is this app's convention.
export type Bed = {
  startedAt: Date | null;
  programId: number;
};

export const SNOOZE_SECONDS = 30 * 60;

export type SensorConfig = {
  time: number;
  airTemperatureHumidity: number;
  waterTemperature: number;
  tds: number;
  waterLevel: number;
  light: number;
};

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function expectLength(name: string, bytes: Uint8Array, length: number): void {
  if (bytes.length !== length) {
    throw new Error(`${name}: expected ${length} bytes, got ${bytes.length}`);
  }
}

export function decodeFirmwareVersion(bytes: Uint8Array): string {
  return String.fromCharCode(...bytes);
}

export function decodeStatus(bytes: Uint8Array): GardenStatus {
  expectLength('status', bytes, 24);
  const data = view(bytes);
  const float = (index: number) => data.getFloat32(index * 4, false);
  // A calibration on a dry probe leaves an infinite factor behind, and every
  // reading after it is infinite or not a number. 0 stands for no value.
  const nutrients = (index: number) => (Number.isFinite(float(index)) ? float(index) : 0);
  return {
    waterLevelPercent: float(0),
    airTemperatureCelsius: float(1),
    humidityPercent: float(2),
    waterTemperatureCelsius: float(3),
    factoryEc: nutrients(4),
    userEc: nutrients(5),
  };
}

export function decodeLight(bytes: Uint8Array): LightSchedule {
  expectLength('light', bytes, 9);
  return {
    startHour: bytes[0],
    startMinute: bytes[1],
    durationMinutes: view(bytes).getUint16(2, false),
    intensity: bytes[4],
    snoozeUntil: view(bytes).getUint32(5, false),
  };
}

export function encodeLight(light: LightSchedule): Uint8Array {
  const inRange =
    Number.isInteger(light.startHour) &&
    light.startHour >= 0 &&
    light.startHour < 24 &&
    Number.isInteger(light.startMinute) &&
    light.startMinute >= 0 &&
    light.startMinute < 60 &&
    Number.isInteger(light.durationMinutes) &&
    light.durationMinutes >= 0 &&
    light.durationMinutes < MINUTES_PER_DAY &&
    Number.isInteger(light.intensity) &&
    light.intensity >= 0 &&
    light.intensity <= 255 &&
    Number.isInteger(light.snoozeUntil) &&
    light.snoozeUntil >= 0 &&
    light.snoozeUntil <= 0xffffffff;
  if (!inRange) {
    throw new Error('light: value out of range');
  }

  const bytes = new Uint8Array(9);
  bytes[0] = light.startHour;
  bytes[1] = light.startMinute;
  view(bytes).setUint16(2, light.durationMinutes, false);
  bytes[4] = light.intensity;
  view(bytes).setUint32(5, light.snoozeUntil, false);
  return bytes;
}

export function decodeGardenInfo(bytes: Uint8Array): [Bed, Bed] {
  expectLength('garden info', bytes, 10);
  const data = view(bytes);
  const bed = (offset: number): Bed => {
    const start = data.getUint32(offset, false);
    return { startedAt: start === 0 ? null : new Date(start * 1000), programId: bytes[offset + 4] };
  };
  return [bed(0), bed(5)];
}

export function encodeGardenInfo(beds: [Bed, Bed]): Uint8Array {
  const bytes = new Uint8Array(10);
  beds.forEach((bed, index) => {
    if (!Number.isInteger(bed.programId) || bed.programId < 0 || bed.programId > 255) {
      throw new Error('garden info: program id out of range');
    }
    const start = bed.startedAt ? Math.floor(bed.startedAt.getTime() / 1000) : 0;
    view(bytes).setUint32(index * 5, start, false);
    bytes[index * 5 + 4] = bed.programId;
  });
  return bytes;
}

export function decodeSensorConfig(bytes: Uint8Array): SensorConfig {
  expectLength('sensor config', bytes, 9);
  // Offsets as the firmware stores and logs them; bytes 2, 7 and 8 are not
  // used by firmware 1.10.0.
  return {
    time: bytes[0],
    airTemperatureHumidity: bytes[1],
    waterTemperature: bytes[3],
    tds: bytes[4],
    waterLevel: bytes[5],
    light: bytes[6],
  };
}

// The original app offers the sensor bar as "v1" or "v2"; the two differ in
// the air sensor (ENS210 or WSEN-HIDS). "none" is what it calls a device with
// every sensor type set to 0.
export type SensorBar = 'none' | 'v1' | 'v2';

const SENSOR_BARS: Record<SensorBar, SensorConfig> = {
  none: { time: 0, airTemperatureHumidity: 0, waterTemperature: 0, tds: 0, waterLevel: 0, light: 0 },
  v1: { time: 1, airTemperatureHumidity: 1, waterTemperature: 0, tds: 1, waterLevel: 1, light: 1 },
  v2: { time: 1, airTemperatureHumidity: 2, waterTemperature: 0, tds: 1, waterLevel: 1, light: 1 },
};

const SENSOR_CONFIG_FIELDS: [keyof SensorConfig, number][] = [
  ['time', 0],
  ['airTemperatureHumidity', 1],
  ['waterTemperature', 3],
  ['tds', 4],
  ['waterLevel', 5],
  ['light', 6],
];

export function sensorBarOf(config: SensorConfig): SensorBar | null {
  const bars = Object.keys(SENSOR_BARS) as SensorBar[];
  return (
    bars.find((bar) => SENSOR_CONFIG_FIELDS.every(([field]) => SENSOR_BARS[bar][field] === config[field])) ??
    null
  );
}

export function encodeSensorBar(bar: SensorBar): Uint8Array {
  const bytes = new Uint8Array(9);
  for (const [field, offset] of SENSOR_CONFIG_FIELDS) {
    bytes[offset] = SENSOR_BARS[bar][field];
  }
  return bytes;
}

// The firmware has no timezone and compares the light schedule against the
// hours and minutes of the raw epoch value. Shifting by the local UTC offset
// makes the device clock show local wall time, so schedule times are local.
export function deviceClockSeconds(now: Date): number {
  return Math.floor(now.getTime() / 1000) - now.getTimezoneOffset() * 60;
}

export function encodeDeviceTime(now: Date): Uint8Array {
  const bytes = new Uint8Array(4);
  view(bytes).setUint32(0, deviceClockSeconds(now), false);
  return bytes;
}

export function isSnoozedAt(light: LightSchedule, now: Date): boolean {
  return deviceClockSeconds(now) < light.snoozeUntil;
}

export function lightEndMinuteOfDay(light: LightSchedule): number {
  return (light.startHour * 60 + light.startMinute + light.durationMinutes) % MINUTES_PER_DAY;
}

// The firmware reads a stored duration of 0 as "always on", not as "off".
export function lightMinutesPerDay(light: LightSchedule): number {
  return light.durationMinutes || MINUTES_PER_DAY;
}

// Never yields 0, so the stepper cannot turn "shorter" into "always on".
export function shiftedLightDuration(light: LightSchedule, delta: number): number {
  const next = lightMinutesPerDay(light) + delta;
  // Back onto the grid of steps, which the maximum of 23:59 h is not on.
  const steps = delta < 0 ? Math.ceil(next / -delta) : Math.floor(next / delta);
  return Math.min(MINUTES_PER_DAY - 1, Math.max(MIN_LIGHT_MINUTES, steps * Math.abs(delta)));
}

export function isLightOnAt(light: LightSchedule, now: Date): boolean {
  const start = light.startHour * 60 + light.startMinute;
  const minuteOfDay = now.getHours() * 60 + now.getMinutes();
  const elapsed = (minuteOfDay - start + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return elapsed < lightMinutesPerDay(light);
}
