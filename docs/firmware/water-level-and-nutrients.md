# Water level (VL6180X) and nutrient sensor (analog TDS) - behavioural spec

Source: vendor firmware 1.10.0 (Arduino-ESP32 1.0.6 / ESP-IDF v3.3.5), static
analysis only. Every statement is marked **READ** (seen in the code, address
given) or **INFERRED** (deduced from library knowledge or from observations).
Addresses are in the flash code segment unless noted.

All arithmetic described here is IEEE-754 **float32** unless stated. The
firmware uses the FPU for add/sub/mul and the ROM soft-float routine for
division. Assumed ROM helpers: `0x4000234c` = `__divsf3` (float divide),
`0x40002c34` = `__extendsfdf2` (float to double, only used for log output).
FreeRTOS: `0x40092004` = `vTaskDelay`, `0x40091f30` = `vTaskDelayUntil`,
`0x4009068c` = `xQueueGenericReceive` (semaphore take), `0x400902fc` =
`xQueueGenericSend` (semaphore give), `0x40091e20` = `vTaskDelete`,
`0x400e53c4` = Arduino `delay` (all INFERRED from argument patterns). Tick
rate is 1000 Hz (Arduino default, INFERRED), so tick counts below are ms.

## 0. Object model (needed to read the rest)

`SmartGartenDevice` (source file `lib/SmartGartenDevice/SmartGartenDevice.cpp`,
vtable `0x3f4036d4`). Fields, all READ from the functions listed below:

| Offset | Content |
|---|---|
| +4 | `needReinit` flag (uint8) |
| +5 | fill-level offset, int8 mm |
| +8 | factory TDS k-factor (float) |
| +12 | user TDS k-factor (float) |
| +16 | PreferenceService |
| +24 | TDS sensor object |
| +32 | time sensor object (its vtable slot 2 is the RTC `reInit`; INFERRED from vtable `0x3f419be0`) |
| +48 | water-level sensor object |
| +56 | water-temperature sensor object |
| +64 | air temperature/humidity sensor object |
| +72 | desired TDS value of the running TDS calibration (float) |
| +76 | pointer to the k-factor being calibrated (+8 or +12) |
| +80 | std::function that persists the new k-factor |
| +96 | pointer to the completion callback of the running TDS calibration |
| +100 / +116 / +132 | completion callbacks: fill level / factory TDS / user TDS |
| +148 | pointer to the status record: 6 floats = fields 0..5 of characteristic 4002 |

Device vtable: 0 `init` `0x400dfd64`, 1 `updateStatus` `0x400dffac`,
2 get status `0x40191abc`, 3 start fill calibration `0x400dfb5c`,
4 set fill callback `0x400e0334`, 5 start factory TDS calibration `0x400dfb78`,
6 set factory TDS callback `0x400e040c`, 7 start user TDS calibration
`0x400dfc10`, 8 `resetUserTDS` `0x400e01a0`, 9 set user TDS callback
`0x400e03a0`. READ (`0x3f4036d4..0x3f4036f8`).

**Sensor type bytes are not honoured for these sensors.** The factory
functions for the TDS sensor (`0x400e4390`), the water-level sensor
(`0x400e46c4`) and the water-temperature sensor (`0x400e4574`) fetch the
sensor configuration and then construct their object unconditionally. Only
other factories (time, branch at `0x400e4437`; air) test the type byte. READ.
Consequences:

- TDS type "None" (0) still creates the analog TDS sensor and still reports values.
- Water-level type "None" still creates and polls the VL6180X.
- The water-temperature sensor is always the "None" implementation, whose
  read function (`0x4018a904`) returns the constant 0.0. READ.

## A. Water level - VL6180X

Source file `lib/WaterLevelSensor/VL6180xTofWaterLevelSensor.cpp`. The class
wraps the SparkFun VL6180X Arduino library (INFERRED from the exact register
sequences; library code at `0x4018fd80..0x40190138`).

### A.1 Sensor object (constructor `0x4018a694`, READ)

| Offset | Value | Meaning |
|---|---|---|
| +4 | 41 (0x29) | I2C address, also passed to the library object |
| +8 | 3.8 (bits `0x40733333`) | distance at "full", cm |
| +12 | 12.6 (bits `0x4149999a`) | usable height, cm |
| +16, +17 | 1, 0 | OR-ed and written to SYSRANGE__START (0x18): single-shot start |
| +18, +19, +20 | 1, 2, 4 | interrupt-clear bits: range, ALS, error |
| +21 | 4 | unused in the code read |
| +22 | 10 | number of calibration samples |
| +23 | 38 | calibration target distance, mm |
| +24 | pointer | holder of the shared I2C mutex |
| +28 | pointer | library object (holds the I2C address) |
| +32 | 0 at construction | offset, int8 mm (set through vtable slot 3, `0x40194fc0`) |
| +33 | 0 | error flag (read through vtable slot 1, `0x40194fb8`) |

The library constructor (`0x4018fd80`) calls `Wire.begin(-1, -1, 0)`, i.e.
"default / already configured pins, default frequency". READ for the call,
pin numbers are outside this area.

### A.2 I2C access (READ, `0x4018fdbc`, `0x4018fe00`, `0x4018fea4`, `0x40190058`)

- Register addresses are 16 bit, sent high byte first.
- Read 8 bit: start, address+W, reg high, reg low, **repeated start (no
  stop)**, request 1 byte. Read 16 bit: same, request 2 bytes, big-endian.
- Write 8 bit: start, address+W, reg high, reg low, data, stop. Write 16 bit:
  data high byte then low byte.
- Every public sensor method takes the I2C mutex with an infinite timeout and
  releases it at the end. If the take fails the method logs
  "Can't access i2c mutex!" and returns (0.0 for the float-returning ones).

### A.3 (Re)initialisation - `reInit`, `0x4018a484` (READ)

1. Take mutex. Clear error flag (+33 = 0).
2. Read identification: registers 0x00, 0x01, 0x02, 0x03, 0x04 (8 bit) and
   0x06, 0x08 (16 bit). The values are discarded.
3. Library init (`0x4018fee0`): read register 0x16 (SYSTEM__FRESH_OUT_OF_RESET).
   - If it is **not 1**: return failure (0xFF). `reInit` then logs
     "Can't initialize Waterlevel sensor!", sets the error flag, releases the
     mutex and returns. Nothing else is written.
   - If it is 1: write the table below, in this order. Register 0x16 is never
     written back to 0, so every later re-init runs the full sequence again.

   ```
   0x0207=0x01  0x0208=0x01  0x0096=0x00  0x0097=0xFD  0x00E3=0x00
   0x00E4=0x04  0x00E5=0x02  0x00E6=0x01  0x00E7=0x03  0x00F5=0x02
   0x00D9=0x05  0x00DB=0xCE  0x00DC=0x03  0x00DD=0xF8  0x009F=0x00
   0x00A3=0x3C  0x00B7=0x00  0x00BB=0x3C  0x00B2=0x09  0x00CA=0x09
   0x0198=0x01  0x01B0=0x17  0x01AD=0x00  0x00FF=0x05  0x0100=0x05
   0x0199=0x05  0x01A6=0x1B  0x01AC=0x3E  0x01A7=0x1F  0x0030=0x00
   ```

   (30 writes, in reading order left to right, top to bottom.) This is the
   ST "mandatory private registers" list in its older form (0x00E3 = 0x00
   and 0x00E4 = 0x04; newer ST notes use 0x01 / 0x03). The comparison with
   ST is from memory, the list itself is READ.
4. Default settings (`0x4019009c`), in this order:

   | Reg | Val | Name |
   |---|---|---|
   | 0x0011 | 0x10 | SYSTEM__MODE_GPIO1 |
   | 0x010A | 0x30 | READOUT__AVERAGING_SAMPLE_PERIOD |
   | 0x003F | 0x46 | SYSALS__ANALOGUE_GAIN |
   | 0x0031 | 0xFF | SYSRANGE__VHV_REPEAT_RATE |
   | 0x0040 | 0x63 | SYSALS__INTEGRATION_PERIOD (8-bit write) |
   | 0x002E | 0x01 | SYSRANGE__VHV_RECALIBRATE |
   | 0x001B | 0x09 | SYSRANGE__INTERMEASUREMENT_PERIOD |
   | 0x003E | 0x0A | SYSALS__INTERMEASUREMENT_PERIOD |
   | 0x0014 | 0x00 | SYSTEM__INTERRUPT_CONFIG_GPIO (interrupts off) |
   | 0x001C | 0x32 | SYSRANGE__MAX_CONVERGENCE_TIME (50 ms) |
   | 0x002D | 0x11 | SYSRANGE__RANGE_CHECK_ENABLES |
   | 0x0022 | 0x007B | SYSRANGE__EARLY_CONVERGENCE_ESTIMATE (16-bit write) |
   | 0x0040 | 0x0064 | SYSALS__INTEGRATION_PERIOD (16-bit write) |
   | 0x010A | 0x30 | READOUT__AVERAGING_SAMPLE_PERIOD |
   | 0x003F | 0x40 | SYSALS__ANALOGUE_GAIN |
   | 0x0120 | 0x01 | FIRMWARE__RESULT_SCALER |

   Relative to the SparkFun default-settings routine as remembered, the only
   visible difference is register 0x14: it is written once with 0x00 and there
   is no earlier write of 0x24 (comparison INFERRED, list READ).

   Summary against the standard ST bring-up (from memory): mandatory list
   as published (older values), the usual recommended public settings, but
   (a) FRESH_OUT_OF_RESET (0x16) is never cleared, (b) the GPIO interrupt
   configuration (0x14) ends at 0x00, so there is no "new sample ready"
   signalling and the firmware relies on a fixed 10 ms wait instead of
   polling RESULT__INTERRUPT_STATUS_GPIO, (c) the part-to-part offset
   (0x24) is overwritten with the firmware's own value.
5. Write 0x0015 (SYSTEM__INTERRUPT_CLEAR) = 0x07 (1 | 2 | 4).
6. Write 0x0024 (SYSRANGE__PART_TO_PART_RANGE_OFFSET) = offset byte (+32).
7. Release mutex.

So the stored offset is applied **inside the sensor** through register 0x24
and is never added in software. READ. The factory-programmed value of 0x24 is
overwritten on every init, also with the default offset 0 (INFERRED
consequence).

### A.4 Normal measurement - `getWaterLevel`, `0x4018a534` (READ)

1. Take mutex.
2. Library `getDistance` (`0x4019002c`): write 0x0018 = 0x01 (single shot),
   wait **10 ms**, write 0x0015 = 0x07, read 0x0062 (RESULT__RANGE_VAL,
   uint8, mm). There is no polling of the result-ready status and no timeout.
3. `d_cm = float(range) / 10.0`. Logged as "Dinstance to water: %.2f cm".
4. Read 0x004D (RESULT__RANGE_STATUS), `code = value >> 4`. If `code >= 1`:
   log "VL6180x has error <text>! Sensors needs reinit!" and set the error
   flag (+33 = 1). Texts: 1..5 system error, 6 early convergence estimate,
   7 max convergence, 8 range ignore, 11 SNR, 12 raw range underflow, 13 raw
   range overflow, 14 range underflow, 15 range overflow, 9/10/other
   "Unknown error" (jump table `0x3f419fe8`).
5. Result, computed in this order:
   `percent = ((12.6 + 3.8) - d_cm) / 12.6 * 100.0`
   i.e. `100 * (164 mm - d) / 126 mm` = `100 * (1 - (d - 38 mm) / 126 mm)`.
   **No clamping**: below 38 mm the result exceeds 100, above 164 mm it is
   negative (255 mm gives about -72.2). The value is computed and returned
   even when step 4 found an error.
6. Release mutex, return the float.

No averaging or filtering: one single-shot range per poll.

Check against the device: 124 mm -> 31.75 %, 125 mm -> 30.95 %, 128 mm ->
28.57 %. The observed 28.6..31.7 % therefore corresponds to 124..128 mm.

### A.5 Calibration measurement - `calibrateToOffset`, `0x4018a7a8` (READ)

1. Take mutex.
2. Write 0x0015 = 0x07. Write 0x0024 = 0x00 (sensor offset cleared).
3. For i = 0..9 (count from +22):
   - `_fetchRawFillLevelOffset` (`0x4018a740`):
     write 0x0015 = 0x01; write 0x0018 = 0x01; **immediately** read 0x0062
     (range, mm); read 0x0066 (16 bit, return rate, unused); read 0x004D and
     shift right by 4 (status); log "raw range data: %dmm"; write 0x0015 = 0x01.
   - If status != 0: log "VL6180x ERROR: %u". The sample is still used.
   - After every sample except the last: `vTaskDelay(max(1, 1000 / 10))` =
     100 ms.
4. `mean = (sum of the 10 ranges as float) / 10.0`;
   `result = 38.0 - mean` (38 from +23). Returned as float.
5. Release mutex. Register 0x24 stays at 0 until the next `reInit`.

Because the result register is read without waiting, each sample returns the
result of the previous start: sample 0 is whatever was in the result register
before (normally the last periodic measurement, taken with the old offset),
samples 1..9 are fresh measurements with offset 0. INFERRED from the missing
delay.

### A.6 Fill-level calibration over BLE (characteristic 4012)

Service object `BleCalibrateFillLevelService`: state byte at +4, device at +8,
connection-state object at +16, characteristic at +24. READ.

- Construction (`0x400e383c`): state = 0, characteristic value = `00`,
  notify if connected.
- `onWrite` (`0x400e34c4`):
  1. If state != 0: log "request denied! Calibartion is running!". Nothing
     else happens (value unchanged, no notification).
  2. If length == 1 and byte 0 == 0x01: state = 2, value = `02`, notify if
     a central is connected, then start the task (below).
  3. Anything else: log "request is wrong!", state = 0, value = `00`, notify
     if connected.
- Start (`0x400dfb5c`): `xTaskCreatePinnedToCore(calibrateFillLevelTask,
  "fill height calibration", stack 3072, arg = device, priority 1, no handle,
  core 1)`.
- `calibrateFillLevelTask` (`0x400e0034`):
  1. If `needReinit` is set: log "Sensors need re-init..." and run
     `initSensors` (section C.2).
  2. `f = waterLevel.calibrateToOffset()` (A.5).
  3. `offset = low 8 bits of trunc(f)` (truncation toward zero, no range
     check), stored at device+5 and interpreted as int8.
  4. Persist: `putChar("fillLvlClbrtn", offset)` (NVS i8, namespace `prefs0`).
  5. Completion callback (`0x400e3814`, bound to the BLE service): state = 0,
     value = `00`, notify if connected.
  6. Log "fill level offset: %dmm", "Fill level calibration is done!".
  7. `initSensors` - the "re-initialise sensors" step: it hands the new
     offset to the sensor object and runs `reInit`, which writes it to
     register 0x24 (A.3 step 6). It also re-initialises the air sensor and
     the RTC and sets the water-temperature field to 0.
  8. Task deletes itself.

So the client sees `02` (notification right after the write) and about one
second later `00` (9 x 100 ms plus I2C time). The `00` notification is sent
**before** the sensor re-init. Nothing else is notified; the offset itself is
never exposed. While the state byte is non-zero the periodic status task does
nothing (section C.1), so no 4002 notifications arrive during the calibration.

Meaning: the current distance becomes 38 mm, i.e. 100 %. If the mutex take
failed, the offset would be 0 (INFERRED from the 0.0 return).

## B. Nutrient sensor - analog TDS meter

The class has no log strings; constructor `0x4018a09c`, vtable `0x3f419934`
(slot 0 read `0x40189fdc`, slot 1 calibrate `0x40189f88`). READ.

### B.1 Hardware access (READ unless marked)

- Object fields: +4 pin = **39**, +8 reference voltage **3.3**
  (bits `0x40533333`), +12 divisor **4096.0** (bits `0x45800000`).
- Constructor: `pinMode(39, INPUT)` (mode value 1). GPIO39 is ADC1 channel 3
  (SENSOR_VN, input only).
- No other GPIO is touched by the sensor code: there is **no enable or power
  pin**. Checked by listing all users of `pinMode` (`0x40081028`) and
  `digitalWrite` (`0x400811c0`), both through literal-pool references
  (`callx8`) and through a scan of the whole flash code segment for direct
  `call8` instructions to them (none found): besides the TDS constructor
  only the ADC attach code, the LEDC light output, the I2C HAL and the
  updater use them.
- Read: Arduino `analogRead(39)` (`0x4018b14c`). In this core version it sets
  the pin to analog mode, applies the global attenuation and calls the IDF
  `adc1_get_raw`. The firmware never calls `analogReadResolution`,
  `analogSetWidth`, `analogSetAttenuation` or `analogSetPinAttenuation` (no
  callers found), so the defaults from the data segment apply
  (`0x3ffbfe00..02` = clock divider 1, width index 3, attenuation 3):
  **12 bit (0..4095), 11 dB attenuation**, raw counts without `esp_adc_cal`
  correction.
- One ADC sample per reading. No median, no averaging, no settling delay.

### B.2 Raw value - `read(temperature)`, `0x40189fdc` (READ)

Input `T` is a temperature in deg C supplied by the caller (see B.3).

```
v     = float(adc) * 3.3 / 4096.0             (multiply first, then divide)
t     = (T + 22.0) * 0.5
coeff = (t - 25.0) * 0.02 + 1.0
vc    = v / coeff
raw   = ((vc * 133.42) * vc) * vc  -  ((vc * 255.86) * vc)  +  vc * 857.39
```

Evaluate exactly in that order: first the cubic term, then the quadratic
term, subtract, then add the linear term. Constants as float32: 22.0, 0.5,
25.0, 0.02 (`0x3ca3d70a`), 1.0, 133.42 (`0x43056b85`), 255.86
(`0x437fdc29`), 857.39 (`0x445658f6`).

This is the DFRobot "Gravity TDS" polynomial **without** the final factor
0.5 and with a modified temperature term (comparison INFERRED). The log calls
the result "ppm".

### B.3 Temperature compensation (READ, `0x400dff34`, `0x400e0255`)

The temperature passed in is status field 1, the **air temperature** last
stored by the status update (record offset +4; the water temperature would be
+12). The read function then averages it with 22 deg C. Example: air 16.3 ->
t = 19.15 -> coeff = 0.883. If the air sensor never delivered a value the
field is 0.0 -> t = 11 -> coeff = 0.72. The water-temperature sensor is not
involved.

### B.4 Reported values - `updateTds`, `0x400dff34` (READ)

```
raw      = tds.read(status[1])
status[4] = raw * kFactory        (device+8,  NVS "tdsClbrtn")
status[5] = raw * kUser           (device+12, NVS "tdsUsrClbrtn")
```

Log: "New tds value - Raw: %.2fppm Factory: %.2fppm User: %.2fppm" with
raw, status[4], status[5]. There is no error handling, no range check and no
re-init check in this function.

With an unset k-factor (default 0.0) the corresponding field is 0. A user
k-factor of 0 is the "not calibrated" marker the original app tests for.

### B.5 k-factor computation - `calibrate(temperature, desired)`, `0x40189f88` (READ)

```
sum = 0
repeat 10 times:  sum += read(temperature);  vTaskDelay(100 ms)
k = desired / (sum / 10.0)
```

The delay follows every sample including the last, so the routine takes about
1 s. The temperature argument is the same for all 10 samples. There is no
guard against a zero mean: a dry probe gives k = +infinity (or NaN for
desired 0), and later readings become infinity or NaN (INFERRED from IEEE
semantics).

### B.6 TDS calibration task - `calibrateTDSTask`, `0x400e01f0` (READ)

Shared by factory and user calibration; the start functions differ only in
what they store before creating the task:

| | factory `0x400dfb78` | user `0x400dfc10` |
|---|---|---|
| +72 desired | float from the request | float from the request |
| +76 target | device+8 | device+12 |
| +80 persist | `putFloat("tdsClbrtn", k)` (`0x400df514`) | `putFloat("tdsUsrClbrtn", k)` (`0x400df524`) |
| +96 callback | device+116 | device+132 |
| task name | "tds calibration" | "tds user calibration" |

Task parameters: stack 3072, priority 1, core 1, entry `0x400e01f0`.

Task steps:
1. Log "Starting tds calibration with desired tds value: %f ...".
2. If `needReinit`: log and run `initSensors`.
3. `k = tds.calibrate(status[1], desired)`; store k at the target.
4. Persist k (NVS blob of 4 bytes, native little-endian float32).
5. Completion callback (`0x400e3cb8`): state = 0, value = `00`, notify if
   connected.
6. Log "tds k-factor: %f", "tds calibration is done!". Task deletes itself.

The new k-factor is used from the next status update on; no sensor re-init
follows. Because the three fields +72/+76/+96 are shared, a factory and a
user calibration started at the same time would disturb each other; each BLE
service only blocks its own repeat (INFERRED from the shared fields).

### B.7 BLE handlers

Both services have the same layout as in A.6 (state byte +4, device +8,
connection object +16, characteristic +24); both start with value `00`.

**4013 factory calibration, `onWrite` `0x400e3924`** (READ)
1. State != 0: log "BleCalibrateTDS request denied!", nothing else.
2. Length == 5 and byte 0 == 0x01: state = 2, value = `02`, notify if
   connected; the float is bytes 1..4 big-endian; log "Desired tds
   calibration value: %f"; call device slot 5 (start factory calibration).
3. Otherwise: log "calibrate tds request is wrong!", state = 0, value = `00`,
   notify if connected.

**4014 user calibration, `onWrite` `0x400e3dc8`** (READ)
1. State != 0: log "BleCalibrateUserTDS request denied!", nothing else.
2. Length == 5 and byte 0 == 0x01: state = 2, value = `02`, notify; float as
   above; log; call device slot 7 (start user calibration).
3. Else if length == 1 and byte 0 == 0x03: state = 2, value = `02`, notify;
   log "Resetting user tds..."; call device slot 8 `resetUserTDS`
   (`0x400e01a0`): user k = 0.0, `putFloat("tdsUsrClbrtn", 0.0)`, then the
   completion callback (state = 0, value = `00`, notify). This runs
   synchronously inside the write handler, so `02` and `00` follow each other
   immediately.
4. Otherwise: log "calibrate user TDS request is wrong!", state = 0,
   value = `00`, notify if connected.

The desired value is not validated (0, negative, NaN are accepted). Value
states: `00` ready, `02` running. No other value is ever written by the
firmware.

NVS: `tdsClbrtn` and `tdsUsrClbrtn` are 4-byte blobs holding the k-factor
(dimensionless multiplier, float32), default 0.0; `fillLvlClbrtn` is an i8,
default 0. They are read once in device `init` (`0x400dfd64`), which then
runs `initSensors`.

## C. Polling, re-init and failure behaviour

### C.1 Periodic status task - `0x400d27f4` in `src/main.cpp` (READ)

Endless loop:
1. Guard (`0x400d25e4`): if the byte at +4 of any of three objects is
   non-zero, skip to step 6. The objects are the globals `0x3ffc3cb0`
   (the OTA service: its constructor `0x400e1e44` installs vtable
   `0x3f403b80`, whose write slot is the OTA `onWrite` `0x400e192c`; the
   byte is its "update running" flag), `0x3ffc3ca8` (fill-level calibration service) and
   `0x3ffc3c98` (factory TDS calibration service); the last two are
   identified by the completion callbacks bound to them in `setup`
   (`0x400d7a97`, `0x400d7b11`). The **user** TDS calibration service is a
   different global (`0x3ffc3c84`, bound at `0x400d7b94`) and is not
   checked, so polling continues during a user calibration.
2. `last = xTaskGetTickCount()`.
3. Read the time sensor and log the date.
4. `device.updateStatus()`.
5. Take the status record, convert each of the 6 floats to big-endian, set
   the 24-byte value of 4002 and notify if connected (`0x400e297c`). This
   happens every cycle, also when nothing changed.
6. `vTaskDelayUntil(&last, 5000)`.

Period: 5000 ms from the start of one cycle to the start of the next.

`updateStatus` (`0x400dffac`): read the garden series from NVS (`grdnsrs`,
characteristic 4015). **If it is 1 or 2 (series S or E): log "Skipping sensor
update!" and return** - no sensor is read and the status record keeps its
values (all 0.0 after boot; initial zero INFERRED from the observed device).
Otherwise call, in this order: `updateWaterLevel`, `updateAirTemperature`,
`updateAirHumidity`, `updateWaterTemperature`, `updateTds`.

### C.2 `initSensors` - `0x400dfcfc` (READ)

Log "(Re)Init sensors start"; water level: set offset (device+5), `reInit`;
air sensor `reInit`; status field 3 (water temperature) = 0.0; time sensor
`reInit`; log "(Re)Init sensors done"; `needReinit` = 0. The TDS sensor has
no init step.

### C.3 `updateWaterLevel` - `0x400dfd88` (READ)

1. `value = waterLevel.getWaterLevel()` (A.4).
2. If the sensor's error flag is set: log "Error while reading water level!",
   set `needReinit`, return. **Field 0 is not updated** and keeps its previous
   value.
3. Else if `needReinit` is set: run `initSensors` and return. The value
   just read is discarded.
4. Else: status field 0 = value; log "New water level: %.2f%%".

The air temperature and humidity updates follow the same three-way pattern
(`0x400dfdfc`, `0x400dfe74`). Consequences, INFERRED from that pattern:

- The sensor error flag is only cleared by `reInit`. After a water-level
  error in cycle N, the next function in the same cycle whose own sensor is
  healthy (normally `updateAirTemperature`) runs `initSensors` and skips its
  own update. From cycle N+1 everything is normal again.
- If the range status is non-zero on every measurement (for example target
  out of range), field 0 never changes, the air temperature is never updated
  either, and all sensors are re-initialised every 5 s.
- Sensor bar missing: register 0x16 does not read 1, `reInit` fails and
  leaves the error flag set, so field 0 stays at its boot value 0.0. This
  is one possible explanation of the observation "exactly 0" on a
  smartGarten E without sensor bar. The other is the series gate in C.1: if
  that device has garden series 1 or 2 in 4015, no sensor is read at all.
  Both paths give the same zeros; the binary cannot tell which applied.

### C.4 `updateWaterTemperature` - `0x400dfeec` (READ)

`value = waterTemp.read()`, which is always 0.0 in 1.10.0. If `needReinit`
is set, `initSensors` runs first (this is the last place in the cycle that
recovers from errors). Then status field 3 = value; log "New water
temperature".

### C.5 `updateTds`

See B.4. It always runs (unless the series gate in C.1 applies) and has no
failure path: with the probe out of the water or disconnected the ADC still
delivers a number, and the fields are simply `raw * k`.

### C.6 What is reported when a sensor is missing

| Situation | Field 0 (water %) | Field 3 (water temp) | Fields 4, 5 (TDS) |
|---|---|---|---|
| Normal | formula A.4, unclamped | 0.0 | raw x k |
| VL6180X error / absent | last good value, 0.0 after boot | 0.0 | still computed; but with a persistent error the air temperature (the compensation input) is frozen too, see C.3 |
| Sensor type "None" in 4016 | ignored, same as normal | 0.0 | ignored, same as normal |
| k-factor never calibrated | - | - | 0.0 |
| Garden series 1 or 2 | frozen (0.0 after boot) | frozen | frozen |
| Fill or factory-TDS calibration or OTA running | no update, no notification | same | same |

## D. Not determined

- The stored k-factors of the reference device, hence the anchors 603
  (factory) and 595 (user) could not be reproduced numerically. Only their
  ratio (kFactory / kUser = 603 / 595) follows from the code.
- I2C pin numbers and bus frequency (the library only calls `Wire.begin()`
  with defaults; pins are set elsewhere).
- Whether the status record is explicitly zeroed at construction; assumed
  from the device observation.
- The exact behaviour of `adc1_get_raw` relative to a hand-written ADC
  driver (raw 12-bit counts, 11 dB) is taken from the IDF, not re-read.
- The comparison "SparkFun library" / "ST mandatory list" is from memory;
  the register tables themselves are read from the binary.
- Field +21 of the sensor object (value 4) has no reader in the code looked
  at.
