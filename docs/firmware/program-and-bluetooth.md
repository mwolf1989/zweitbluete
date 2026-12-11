# smartGarten firmware 1.10.0 - program structure and BLE server setup

Behavioural specification derived from static analysis of the vendor image
(Arduino-ESP32 1.0.6 / ESP-IDF v3.3.5, Bluedroid). Every statement is tagged:

- **READ (addr)** - read directly from the disassembly at that address.
- **INFERRED** - follows from READ facts plus knowledge of the Arduino-ESP32
  1.0.6 sources / FreeRTOS / ESP-IDF defaults, but the exact code path was not
  disassembled.

Tick rate: all delays below are given in ticks as found in the code. 1 tick =
1 ms is INFERRED (Arduino-ESP32 builds with `CONFIG_FREERTOS_HZ=1000`); it
agrees with the observed 5 s status interval.

Assumed identities of functions outside the flash-code segment (not
disassembled, identified from argument patterns and esp32.rom.ld knowledge):

| Address | Assumed | Basis |
|---|---|---|
| 0x40059848 (ROM) | `gmtime(const time_t*)` | called with pointer to the Unix time, result copied as 36 bytes (struct tm) |
| 0x4000c2c8 (ROM) | `memcpy` | (dst, src, n) |
| 0x40059ab4 (ROM) | `strftime` | (buf, 64, "%c", &tm) |
| 0x400014c0 (ROM) | `strlen` | result added to the buffer pointer to form a std::string range |
| 0x4000234c / 0x40002c34 (ROM) | float divide / float-to-double | used around `%.2f` logging |
| 0x40091cf8 (IRAM) | `xTaskCreatePinnedToCore` | given in the task brief |
| 0x40092004 (IRAM) | `vTaskDelay` | given |
| 0x40091e20 (IRAM) | `vTaskDelete` | given |
| 0x400914e8 (IRAM) | `xTaskGetTickCount` | result stored in the variable later passed by pointer to 0x40091f30 |
| 0x40091f30 (IRAM) | `vTaskDelayUntil(&last, ticks)` | (pointer, 5000) |
| 0x400918e8 (IRAM) | `uxTaskGetStackHighWaterMark` | called with each task handle, result logged as "free bytes" |
| 0x40083b30 (IRAM) | `esp_restart` | sole callee of `EspClass::restart` 0x400e4780 |

---

## A. setup() and loop()

### A.1 Framework wrapper

- READ (0x400e57c0-0x400e57de): `app_main` creates the Arduino `loopTask`
  through `xTaskCreateUniversal` (0x400e539c): name `"loopTask"`, stack 0x2000
  (8192) bytes, parameter NULL, priority 1, core 1.
- READ (0x400e578c): `loopTask` calls `setup()` (0x400d5ecc) once, then would
  loop over an optional loop-watchdog feed, `loop()` (0x401916cc) and
  `serialEventRun`.
- READ (0x401916cc): `loop()` is empty (`entry; retw`).
- READ (0x400d7c41-0x400d7c46): the last statement of `setup()` is
  `vTaskDelete(NULL)`. **`loopTask` deletes itself at the end of setup; loop()
  never runs.** All periodic work is done by the three tasks of section B.

### A.2 Serial

- READ: `setup()` contains no call that passes a baud-rate constant; the
  literals 115200/57600/19200/9600 are referenced only from two functions at
  0x4018d448 / 0x4018d800 (HAL UART code), not from application code
  (`dis.py val 0x1c200` etc.).
- INFERRED: there is no `Serial.begin()`. All output is `log_printf`
  (0x400e56d0, core debug level >= INFO) on UART0 at the boot default of
  115200 8N1. Nothing is read from the serial port.

### A.3 Order of initialisation in setup() (0x400d5ecc)

All objects are heap-allocated and held in global `shared_ptr`/`unique_ptr`
slots (addresses in parentheses). The order is READ from the call sequence in
0x400d5ecc; the role of a sensor factory product is INFERRED where marked.

1. `printChipInfo()` (0x400d1c18): logs `Starting FW: 1.10.0`, chip model /
   cores / revision / flash size, heap sizes, CPU frequency, SDK version, flash
   size and speed. Log only.
2. Settings store (0x400df058, 100-byte object, global 0x3ffc3d28): holds the
   20 NVS key names, a compiled-in default record, a mutex/semaphore
   (0x40090488) and an Arduino `Preferences` object which is opened with
   namespace `"prefs0"`, read-write (READ 0x400df14a-0x400df157). Compiled-in
   defaults stored in the object (READ 0x400df0c5-0x400df0f0): bytes
   `08 00`, u16 0x0348 (840), `ff`, `00 01 02 00 01 01 01` at offsets 80-91 -
   INFERRED meaning: light start 08:00, duration 840 min, intensity 255, and a
   default sensor configuration. (Details belong to the settings spec.)
3. Sensor factory (0x40191ea0, 12-byte object, global 0x3ffc3d18) built from
   the settings store and the global at 0x3ffc3d64 (INFERRED: the I2C bus
   object `Wire`).
4. Six factory calls, each reading the stored sensor configuration
   (0x400df900) and returning one driver object, in this order (READ):
   1. 0x400e4390 -> global 0x3ffc3d54 (driver ctor 0x4018a09c; INFERRED TDS meter)
   2. 0x400e4428 -> global 0x3ffc3d4c (selected by config byte 0; this object's
      vtable slot 0 is later used as "get Unix time" -> the **time sensor**)
   3. 0x400e44dc -> global 0x3ffc3d44 (ctor 0x40189848 = `EspressifPwmLightSensor`
      -> the **light**)
   4. 0x400e46c4 -> global 0x3ffc3d40 (ctor 0x4018a694; INFERRED VL6180X water level)
   5. 0x400e4574 -> global 0x3ffc3d3c (4-byte object; INFERRED water temperature, "none")
   6. 0x400e45f4 -> global 0x3ffc3d38 (selected by config byte 1, value 2 picks
      a different class; the **air temperature/humidity sensor**)
5. `LightService` (0x400d2904, 24 bytes, global 0x3ffc3d24) = {settings store,
   time sensor, light}.
6. `SmartGartenDevice` (ctor 0x400d5048, 156 bytes, global 0x3ffc3d1c) built
   from the settings store and the sensor objects.
7. `BleServerCallback` (ctor 0x400e2c90, global 0x3ffc3d10): one byte
   "connected" flag at offset 4, initial 0.
8. BLE characteristic and handler objects, constructed in this order (nothing
   is registered with the BLE stack yet - Bluedroid is not started until
   step 10):
   - firmware-version characteristic 4000 (0x400e2724, global 0x3ffc3d08)
   - status characteristic 4002 (0x400e2a54, global 0x3ffc3d00)
   - 4010 (global 0x3ffc3cfc), 4011 (0x3ffc3cf4), `BleOtaService`
     (0x400e1e44, global 0x3ffc3cb0)
   - 400f (0x3ffc3cf0), time handler (0x400e26a8, global 0x3ffc3c94)
   - 4001 (0x3ffc3ce8), 4003 (0x3ffc3ce0), 4012 (0x3ffc3cd8), 4013
     (0x3ffc3cd0), 4014 (0x3ffc3cc8), 4015 (0x3ffc3cc0), 4016 (0x3ffc3cb8)
   - light-status handler (0x400e1538 -> 0x3ffc3ca0), fill-level calibration
     handler (0x400d577c -> 0x3ffc3ca8), TDS calibration handler (0x400d5908 ->
     0x3ffc3c98), garden-info handler (0x400e09f4 -> 0x3ffc3c8c), user-TDS
     calibration handler (0x400d5a94 -> 0x3ffc3c84), garden-series handler
     (0x400e1050 -> 0x3ffc3c7c), sensor-config handler (0x400e20cc ->
     0x3ffc3c74).
   Each handler constructor writes the initial value of its characteristic
   (section D.4).
   - `BleSmartGartenService` aggregate (0x400d2aa0, 188 bytes, global
     0x3ffc3d0c) holding all of the above.
9. `SmartGartenDevice::init()` (vtable slot 0 = 0x400dfd64) (READ 0x400d7a5d-
   0x400d7a66): loads the fill-level calibration byte and the two TDS
   calibration floats from settings, then `initSensors()` (0x400dfcfc; logs
   `(Re)Init sensors start` / `done` and calls the init method of four sensor
   objects). **Sensors are initialised before BLE is started.**
10. `BleSmartGartenService::init()` (0x400e2e30) - section D. BLE comes up and
    advertising starts here.
11. `LightService::checkLightStatus()` (0x400e112c) is called once
    synchronously (READ 0x400d7a75-0x400d7a7d) - first time the light output is
    driven according to the schedule.
12. Calibration-finished callbacks are registered on `SmartGartenDevice`
    (READ 0x400d7a80-0x400d7bf3): 0x400e3814 bound to the fill-level handler,
    0x400e3cb8 bound to the TDS handler and again to the user-TDS handler. Each
    callback clears the handler's busy byte (offset 4), writes that byte (0x00)
    as the 1-byte characteristic value and notifies it if a central is
    connected (READ 0x400e3814, 0x400e3cb8).
13. Three tasks are created (section B), then `vTaskDelete(NULL)`.

### A.4 GPIO in setup()

- READ, with one caveat: the direct call targets of 0x400d5ecc and the
  literal targets of its indirect calls were enumerated from the linear
  listing (a few short stretches of that listing are out of sync, so a call
  hidden there cannot be excluded with certainty). The list contains only
  constructors, the functions named above, heap/shared_ptr
  helpers, `xTaskCreatePinnedToCore` and `vTaskDelete`. **setup() itself calls
  no `pinMode`, `digitalWrite`, `attachInterrupt` or `ledc*` function.** There
  is no button, status-LED or sensor-power GPIO handled in main.cpp.
- READ (0x40189848-0x4018987a): the only GPIO configured on the path traced
  here is the light output, in the `EspressifPwmLightSensor` constructor (run
  in step 4.3): pin 19, LEDC channel 0, `ledcSetup(0, 65000.0, 8)` then
  `ledcAttachPin(19, 0)`. No duty is written in the constructor.
- INFERRED: I2C pin setup (`Wire.begin`) and the TDS ADC pin are configured
  inside the sensor drivers' constructors/init methods (not part of this spec).

---

## B. Tasks

All application tasks are created with `xTaskCreatePinnedToCore`
(fn, name, stack bytes, param, priority, handle, core).

| Name | Function | Stack | Param | Prio | Core | Handle | Created | READ at |
|---|---|---|---|---|---|---|---|---|
| `update status` | 0x400d27f4 | 0xC00 (3072) | NULL | 2 | 1 | 0x3ffc3d60 | end of setup | 0x400d7bf6-0x400d7c0d |
| `light status` | 0x400d2614 | 0x800 (2048) | NULL | 2 | 1 | 0x3ffc3d5c | end of setup | 0x400d7c10-0x400d7c27 |
| `Monitor task` | 0x400d1acc | 0x800 (2048) | NULL | 1 | 1 | 0x3ffc3d58 | end of setup | 0x400d7c2a-0x400d7c3e |
| `performUpdateTask` | 0x400e1bcc | 0x800 | OTA service | 1 | 1 | none | when the last OTA part is acknowledged | 0x400e1a40-0x400e1a56; prio/core fields set to 1/1 in ctor 0x400e1e53-0x400e1e57 |
| `fill height calibration` | 0x400e0034 | 0xC00 | device | 1 | 1 | none | on 4012 trigger | 0x400dfb5c |
| `tds calibration` | 0x400e01f0 | 0xC00 | device | 1 | 1 | none | on 4013 trigger | 0x400dfbe1-0x400dfbf5 |
| `tds user calibration` | 0x400e01f0 | 0xC00 | device | 1 | 1 | none | on 4014 trigger | 0x400dfc7a-0x400dfc8e |
| `loopTask` | 0x400e578c | 0x2000 | NULL | 1 | 1 | 0x3ffc3eb8 | boot; deletes itself after setup | 0x400e57cb-0x400e57de |

Task-creation coverage: READ - direct `call8` sites of
`xTaskCreatePinnedToCore` are the seven application sites above plus the
Arduino wrapper; literal-pool (indirect) references exist only in Bluetooth
host/controller and IDF system code (0x400f9168, 0x400fa500, 0x400fb67c,
0x401120fc-0x401409ac, 0x4016d478-0x4016e198), none in application or sensor
library code. So the table lists every application task.

### B.1 Shared "busy" predicate (0x400d25e4)

READ (0x400d25e4-0x400d2612). Returns true if any of these bytes is non-zero:

1. OTA service state byte (object 0x3ffc3cb0, offset 4): 0 idle; set to 1 when
   an OTA start message was accepted (`Update.begin` succeeded, READ 0x400e1b4e);
   set to 2 when the last part was received and the install task is spawned
   (READ 0x400e1a14-0x400e1a16); reset to 0 only when `performUpdate` fails
   (READ 0x400e1ca6-0x400e1ca8). After a successful install the device reboots,
   so the byte is never cleared on that path.
2. Fill-level calibration handler busy byte (object 0x3ffc3ca8, offset 4).
3. TDS (factory) calibration handler busy byte (object 0x3ffc3c98, offset 4).

The user-TDS calibration handler (0x3ffc3c84) also has a busy byte at offset 4
but it is **not** part of this predicate (READ: only three globals tested).

Consequences (READ):
- An OTA abort message (`fd`, 0xFD) calls `Update.abort()` only if an update
  is open and then jumps straight to the function epilogue at 0x400e1b76; it
  does not touch the state byte (READ 0x400e1a5d-0x400e1a74, resynchronised).
  The state byte is written 1 at 0x400e1b4c-0x400e1b4e, immediately before
  the `aa 00` ready notification. INFERRED consequence: after an
  accepted start (`ff`) that is abandoned or aborted without a failing
  `performUpdate`, the predicate stays true until reboot - status updates and
  light checks stay suspended. A replacement may want to replicate or
  deliberately fix this; it is owner-visible only after an interrupted update.

### B.2 `update status` task (0x400d27f4) - sensors and characteristic 4002

READ (0x400d2806-0x400d28ec). Endless loop:

1. If `busy()` -> skip to step 7.
2. `lastWake = xTaskGetTickCount()`.
3. `t = timeSensor->getTime()` (vtable slot 0 of object 0x3ffc3d4c); convert
   with `gmtime`, format with `strftime(buf, 64, "%c", ...)`, log
   `The current date/time is: %s`. Log only.
4. `device->updateStatus()` (vtable slot 1 = 0x400dffac):
   - READ (0x400dffaf-0x400dffd1): reads the garden series from settings
     (0x400df378 = `Preferences::getUChar("grdnsrs", 0)`). **If the series is 1
     or 2, log `Skipping sensor update!` and return without touching any
     sensor or the status record.** (Series 1/2 are the models without sensor
     bar; the stored status record then keeps its previous contents - all
     zeros after boot.)
   - Otherwise log `Starting update status`, call five update steps in order
     0x400dfd88, 0x400dfdfc, 0x400dfe74, 0x400dfeec, 0x400dff34 (INFERRED from
     the log strings of that file: water level, air temperature, humidity,
     water temperature, TDS), log `Finish update status`.
5. `status = device->getStatus()` (vtable slot 2 = 0x40191abc; returns the
   shared status record of six floats).
6. Status characteristic update (0x400e297c): encode (section D.5),
   `setValue(24 bytes)`, then `notify()` **only if the BleServerCallback
   "connected" flag is set**.
7. `vTaskDelayUntil(&lastWake, 5000)`.

Period: 5000 ticks measured from the start of each pass (the sensor read time
is included in the period, not added to it). The first pass runs immediately
when the task starts, i.e. right at the end of setup. The value is refreshed
and (if connected) notified every pass, even when nothing changed and even
when the sensor update was skipped because of the garden series.

While `busy()` is true the characteristic 4002 is neither refreshed nor
notified; reads return the last value.

### B.3 `light status` task (0x400d2614)

READ (0x400d2614-0x400d262b). Endless loop:
`if (!busy()) lightService->checkLightStatus(); vTaskDelay(1000);`

So the schedule is evaluated once per 1000 ticks plus the execution time of
the check (plain `vTaskDelay`, no drift compensation), and is **suspended
during OTA and during fill-level / factory-TDS calibration** - the light then
stays in whatever state it had.

### B.4 `Monitor task` (0x400d1acc)

READ. Logs `Task Monitor: Started` once, then every 10000 ticks (`vTaskDelay
(0x2710)`) logs: the core it runs on, internal free heap (absolute and percent
of total), and the stack high-water mark of the three task handles
(`Update status task`, `Update light task`, `Monitor task`). No other effect.

---

## C. LightService::checkLightStatus (0x400e112c)

Object layout (READ): `this+0` settings store, `this+8` time sensor,
`this+16` light driver.

Inputs (READ 0x400e112f-0x400e1148):
- `now` = `timeSensor->getTime()` - 32-bit Unix seconds from the device clock.
- light status record from `settings->getLightStatus()` (vtable slot 0),
  fields at byte offsets: `+0` start hour (u8), `+1` start minute (u8), `+2`
  duration in minutes (u16), `+4` intensity (u8), `+8` snoozeUntil (u32). The
  record is fetched from the settings store on every call, so a value written
  through 4003 is seen by the next call.

Algorithm (READ 0x400e114a-0x400e1247):

1. **Snooze**: if `now < snoozeUntil` (unsigned 32-bit compare) -> log
   `Turn lights off. Reason: Snooze`, call `light->turnOff()`, return.
   When `now >= snoozeUntil` (including snoozeUntil = 0) continue. The stored
   snoozeUntil is never modified here.
2. `tm = gmtime(&now)` (no time zone, no DST).
   `nowS = tm_hour*3600 + tm_min*60` - **seconds are discarded**.
3. `startS = hour*3600 + minute*60` (no range check on hour/minute).
   `endRaw = startS + duration*60`.
   `endS = endRaw mod 86400` (signed 32-bit remainder; all operands are
   non-negative).
4. If `endS - startS >= 1` (window does not wrap):
   ON iff `nowS >= startS` **and** `nowS <= endS`.
5. Else (`endS <= startS`: window wraps past midnight, or is empty/full):
   ON iff `nowS >= startS` **or** `nowS <= endS`.
6. ON -> `light->turnOn(intensity)`; otherwise `light->turnOff()`.

Light driver calls (READ 0x401897b0-0x40189814):
- `turnOn(i)`: log `Turning lights on`, `ledcWrite(channel 0, i)` - the
  intensity byte 0..255 is the 8-bit duty, unscaled.
- `turnOff()`: log `Turning lights off`, `ledcWrite(channel 0, 0)`.
- The call is made on **every** check (every second), not only on change.
  There is no fade.

Edge cases that follow directly from the READ logic:

- **End minute is inclusive.** Because seconds are dropped and the comparison
  is `<=`, a window 05:00 + 840 min is on from 05:00:00 through 19:00:59.
- **Duration 0** -> `endS == startS` -> wrap branch -> `nowS >= startS or nowS
  <= startS` is always true -> **light permanently on** (at the given
  intensity). The same holds for duration 1440 and any multiple of 1440.
- **Duration > 1440** behaves as `duration mod 1440` (e.g. 1500 = 60 min),
  subject to the previous rule when the remainder is 0. Maximum 65535.
- Wrap example: start 20:00, 600 min -> endS = 06:00; on for nowS >= 20:00 or
  nowS <= 06:00 (through 06:00:59).
- Intensity 0 is still "on" logically but writes duty 0, i.e. dark. This is
  the only way to have the light off at all times other than a snooze.
- Start hour >= 24 or minute >= 60 are used as-is in the arithmetic
  (startS may exceed 86399, in which case the non-wrap branch can never be
  satisfied and the wrap branch reduces to `nowS <= endS`).
- A device clock that was never set simply yields whatever time the time
  sensor returns; there is no "time invalid" handling in this function.

Timing of effects:
- **At boot** the LEDC channel is attached in the light driver constructor
  without a duty write (READ 0x40189848); INFERRED: output is at duty 0 (dark)
  from that moment until the first check. The first check happens in setup
  after sensor init and BLE init (A.3 step 11), then every second from the
  task.
- **On a write to 4003**: `checkLightStatus` has exactly two callers in the
  image, setup (0x400d7a7d) and the light task (0x400d2622) (READ: exhaustive
  scan for `call8` to 0x400e112c). The onWrite handler (0x400e1680) only
  stores the new record and updates the characteristic value. The change
  therefore takes effect at the next task pass, i.e. **within about 1 s**, not
  synchronously - and not at all while `busy()` is true.
- INFERRED: writing the time (400f) likewise takes effect on the next pass
  (the time is read from the time sensor on every call).

---

## D. BLE setup

### D.1 Device name and stack init (`BleSmartGartenService::init`, 0x400e2e30)

1. READ (0x400e2cf0-0x400e2d20): name = `sprintf("smartGarten%02X%02X%02X",
   m[0]^m[3], m[1]^m[4], m[2]^m[5])` where `m` is the 6-byte MAC returned by
   `esp_read_mac(m, 0)` (type 0 = Wi-Fi station / base MAC, READ 0x4016c420).
   **The suffix is the XOR of the first and second half of the base MAC, not
   the last three bytes.** (The BLE address is base MAC + 2 in ESP-IDF -
   INFERRED - so the suffix cannot be read off the BLE address directly.)
2. READ (0x400e2e9e): `BLEDevice::init(name)` (0x400dc074). This is the
   unmodified library routine: controller start, Bluedroid init/enable, GAP /
   GATTC / GATTS callback registration, `esp_ble_gap_set_device_name`, then
   `esp_ble_gap_set_security_param(ESP_BLE_SM_IOCAP_MODE (2), &ESP_IO_CAP_NONE,
   1)` (READ 0x400dc1a1-0x400dc1a7).
3. **TX power**: READ - the library's `esp_ble_tx_power_set` error string
   (0x3f401c0c) has no reference anywhere in the image, i.e.
   `BLEDevice::setPower` is not linked. No TX power call is made; the
   controller default applies (INFERRED: +3 dBm, matching the "TX power 3"
   seen in the advertisement).
4. **MTU**: READ - the `can't set local mtu value` string (0x3f401c8c) is
   unreferenced, so `BLEDevice::setMTU` is not linked. The firmware never sets
   a local MTU and never initiates an MTU exchange. INFERRED: Bluedroid's
   default local MTU of 517 applies and the central negotiates; "515" reported
   by macOS tooling is consistent with ATT MTU 517 (Apple reports max write
   length 512 + 3).
5. **Security**: READ - nothing beyond the library default in step 2. No
   `BLESecurity`, no encryption level, no passkey, no bonding setup, no access
   permission changes on characteristics. All reads/writes are unauthenticated
   and unencrypted.
6. READ (0x400e2ecc-0x400e2f95): `BLEDevice::createServer()`, then
   `server->setCallbacks(BleServerCallback)`.

### D.2 Service

READ (0x400e2fc0-0x400e3072): `server->createService(BLEUUID
("71d7fe50-a841-4c27-9a80-5307bee17c2a"), numHandles = 36, inst_id = 0)`.
Handles actually used: 1 service + 12 x 2 characteristic + 5 descriptors = 30,
matching the dump (0x28..0x45 = 40..69).

### D.3 Characteristics

Base UUID `b954XXXX-3156-4921-a5c3-ed399d9b4433`. Property values are the
Arduino `BLECharacteristic::PROPERTY_*` bit mask passed to the constructor
(READ=1, WRITE=2, NOTIFY=4, WRITE_NR=32). They are added to the service in
exactly this order (READ 0x400e315a-0x400e3375 and helpers 0x400e2d24,
0x400e2dd8, 0x400e2e04), which reproduces the handle order of the dump. Where
a descriptor is listed, the code does `addDescriptor(new BLE2902())` followed
by `setNotifyProperty(true)` (0x40191820, sets bit 0x10 of the property byte).

| # | XXXX | Props value (READ at) | Meaning | 0x2902 | Callbacks object (onWrite) |
|---|---|---|---|---|---|
| 1 | 4000 | 1 (0x400e2759) | read | no | none |
| 2 | 4010 | 34 (0x400d67c1) | write, write-without-response | no | BleOtaService (0x400e192c), set at 0x400e2db6 |
| 3 | 4011 | 4 (0x400d68f5) | notify | yes (0x400e2d75-0x400e2d99) | none |
| 4 | 400f | 2 (0x400d6a75) | write | no | time handler (0x400e24f4) |
| 5 | 4001 | 3 (0x400d6b86) | read, write | no | garden info handler (0x400e0b3c) |
| 6 | 4002 | 5 (0x400e2a89) | read, notify | yes (0x400e31a1-0x400e31c6) | none |
| 7 | 4003 | 3 (0x400d6c06) | read, write | no | light status handler (0x400e1680) |
| 8 | 4012 | 7 (0x400d6c86) | read, write, notify | yes (0x400e3230-0x400e3256) | fill-level calibration (0x400e34c4) |
| 9 | 4013 | 7 (0x400d6d0e) | read, write, notify | yes (0x400e328c-0x400e32b2) | TDS calibration (0x400e3924) |
| 10 | 4014 | 7 (0x400d6d8e) | read, write, notify | yes (0x400e32e8-0x400e330e) | user TDS calibration (0x400e3dc8) |
| 11 | 4015 | 3 (0x400d6e16) | read, write | no | garden series handler (0x400e0dec) |
| 12 | 4016 | 3 (0x400d6e9e) | read, write | no | sensor config handler (0x400e2210) |

The callback objects use the library defaults for onRead / onNotify / onStatus
(vtable slots 0x40191798, 0x401917a8, 0x401917b0); only onWrite is overridden
(READ for the four vtables dumped: series 0x3f403878, OTA 0x3f403b80, sensor
config 0x3f403cd4, time 0x3f403d8c, plus light status at 0x3f403980; INFERRED
for garden info and the three calibration handlers). A read
therefore always returns the value last stored with `setValue`; no value is
computed at read time.

No characteristic has a user-description or other descriptor besides 0x2902.
No access-permission call is made (library default: read and write permitted).

After the last characteristic: `service->start()` (READ 0x400e337d).

### D.4 Initial values and read encodings

| XXXX | Initial value | READ at |
|---|---|---|
| 4000 | ASCII `1.10.0`, 6 bytes, no terminator (std::string from the literal at 0x3f4002d4) | 0x400e2809-0x400e281d, 0x4018a918 |
| 4002 | 24 zero bytes; a notify is attempted only if already connected (never at boot) | 0x400e2b5d-0x400e2b8a |
| 4011 | 1 byte = OTA state byte = `00` (not readable - notify only) | 0x400e1ea6-0x400e1eaf |
| 4015 | 1 byte = garden series from NVS key `grdnsrs` (u8, default 0) | 0x400e109d-0x400e10b1 |
| 4016 | 9 bytes = the 9-byte sensor-configuration record returned by the settings store, copied byte for byte in order | 0x400e2124-0x400e2171 |
| 4001 | 10 bytes from the stored garden-info record: start0 as u32 big-endian, type0 (u8), start1 as u32 big-endian, type1 (u8) | 0x400e0a4c-0x400e0a9e |
| 4003 | 9 bytes from the stored light-status record (same record checkLightStatus uses): hour, minute, duration u16 big-endian, intensity, snoozeUntil u32 big-endian | 0x400e1591-0x400e15e2 |
| 4012 | 1 byte = busy byte = `00`; a notify is attempted only if already connected (never at boot) | 0x400e38ac-0x400e38ce (ctor 0x400e383c) |
| 4013 | 1 byte = busy byte = `00`, same pattern | 0x400e3d50-0x400e3d72 (ctor 0x400e3ce0) |
| 4014 | 1 byte `00`: the user-TDS handler ctor 0x400e41b8 delegates to the 4013 handler's ctor 0x400e3ce0 with its own characteristic | 0x400e422a |
| 4010, 400f | no value set (write only) | - |

4015 write (READ 0x400e0dec-0x400e0e6d): the value must be exactly 1 byte,
otherwise log `Garden series request is wrong!` and nothing changes (the
characteristic keeps the written bytes as its value - INFERRED library
behaviour: the library stores the written value before calling onWrite). With
1 byte: log `Setting Garden series to: %d`, store in NVS, `setValue(1 byte)`.
No range check. Because the status task re-reads the series from NVS on every
pass, writing 1 or 2 stops sensor updates from the next pass on and writing 0
(or any other value) resumes them - no restart needed.

### D.5 Encoding of 4002 (READ 0x400e298c-0x400e2a36)

Input: record of six IEEE-754 single floats in native (little-endian) memory
order. Output: 24 bytes; for each float i (0..5) the four bytes are written
reversed (`out[4i+0] = in[4i+3]` ... `out[4i+3] = in[4i+0]`), i.e. **six
float32 big-endian**, in record order. Confirmed in code, not just by
observation. Then `setValue(out, 24)`; then `notify()` only if the server
callback's connected flag is set.

### D.6 Notify behaviour (library `BLECharacteristic::notify`, 0x400d8010)

READ (0x400d8024-0x400d81a9), unmodified library logic:
- no connected client -> nothing sent;
- 0x2902 descriptor present and notifications not enabled -> nothing sent
  (status callback only). So **with nobody subscribed, the 5-second update
  only changes the readable value**;
- otherwise the value is sent to each connected peer. The code computes
  (peer MTU - 3) per peer (READ 0x400d8193-0x400d81a9); INFERRED from the
  1.0.6 source: a longer value is truncated to that length. With the default
  MTU of 23 a 4002 notification would then carry only the first 20 bytes; the
  full 24 bytes need MTU >= 27.
- Notifications (not indications) are used everywhere: the firmware always
  calls `notify(true)` and never sets the INDICATE property.
- INFERRED (library 1.0.6): the 0x2902 value is stored per descriptor, not per
  connection, and is not reset on disconnect.

### D.7 Advertising (READ 0x400e3380-0x400e33b3)

Uses the library's singleton `BLEAdvertising` (`BLEDevice::getAdvertising()`):

1. `addServiceUUID("71d7fe50-a841-4c27-9a80-5307bee17c2a")`
2. `setScanResponse(true)` (0x40191a3c)
3. `setMinPreferred(0x06)` then `setMinPreferred(0x12)` - both calls hit the
   same setter 0x40191a30 (field `min_interval` of the adv data), so the final
   value is min_interval = 0x12. `setMaxPreferred` is never called; the
   constructor default max_interval = 0x40 stays.
4. `BLEDevice::startAdvertising()`.
5. Log `BLE Device: <name> <address>`.

Library constructor defaults that remain in force (READ 0x400de074-0x400de0b5):
advertising interval min 0x20 / max 0x40 (20-40 ms), type ADV_IND
(connectable undirected), own address type public, all three channels (map 7),
filter policy "allow any", appearance 0, flags 0x06 (general discoverable,
BR/EDR not supported), include name = true, include TX power = true.

INFERRED (library `BLEAdvertising::start`, 0x400dde3c, only partly read):
with scan response enabled the advertising PDU carries flags, the 128-bit
service UUID and the preferred connection interval range (0x12..0x40) without
name; the scan response is built from the same structure with name and TX
power added. Exact byte layout of the scan response (the full set does not
fit in 31 bytes, Bluedroid drops/shortens fields) was not determined - take it
from a scan capture of the real device.

No manufacturer data, no service data, no custom advertisement payload
(`setAdvertisementData` / `setScanResponseData` are not called).

### D.8 Connect / disconnect (BleServerCallback, vtable 0x3f403ebc)

- `onConnect(BLEServer*)` (READ 0x400e2c08): log `BLE device connected`; set
  connected flag = 1. Nothing else: no advertising restart, no delay, no
  connection-parameter update request, no MTU request.
- `onConnect(BLEServer*, param)`: library default (0x401918c8), does nothing.
- `onDisconnect(BLEServer*)` (READ 0x400e2c28): log `BLE device disconnected.`;
  call `BLEDevice::startAdvertising()` immediately (no delay); set connected
  flag = 0.
- READ: `BLEDevice::startAdvertising` (0x400dc4e0) has exactly two callers in
  the image - init and onDisconnect - and `BLEAdvertising::start` has no other
  caller. (Checked by an exhaustive scan for direct `call8` encodings and for
  literal-pool references used by indirect calls; none besides these.)
- **One central at a time** - INFERRED: the controller stops connectable
  advertising when a connection is established and nothing restarts it until
  the disconnect callback, so a second central cannot find/connect to the
  device while one is connected.
- The connected flag is a single boolean, used for: gating the 4002 notify
  (0x400e2a27), the final OTA result notify (0x400e1c58) and the
  calibration-finished notifies (0x400e3827, 0x400e3ccb).
- No `esp_ble_gap_update_conn_params` / `BLEServer::updateConnParams` call was
  found on any path from the callbacks; connection parameters are whatever the
  central chooses (the advertised preferred range 0x12..0x40 is only a hint).

---

## E. Other owner-visible behaviour

- **Restart**: READ - `ESP.restart()` (0x400e4780) has exactly one caller in
  the whole image (direct-call scan plus literal-pool scan; `esp_restart`
  itself is otherwise referenced only from IDF panic/system code at
  0x4016bef4), 0x400e1ca0 in `BleOtaService::performUpdate`, reached only
  after a successful update: log `Rebooting to complete OTA update`,
  `vTaskDelay(1000)`, restart. There is no other software-initiated restart.
- **Sensor config change (4016)**: no restart is forced. The handler only
  logs `SENSOR CONFIG CHANGED! RESTART REQUIRED!` (see protocol notes); since
  the sensor objects are created once in setup from the stored configuration
  (A.3 step 4), a new configuration only takes effect after the next power
  cycle / reboot. (READ for "no restart call"; INFERRED for "takes effect on
  next boot".)
- **During OTA** (state byte 1 or 2): the status task skips sensor reads and
  4002 updates/notifies; the light task skips schedule checks (light frozen in
  its current state). The monitor task keeps logging. INFERRED: writes to other
  characteristics are still processed by their handlers (nothing in the
  busy predicate gates the BLE callbacks; the individual handlers were not
  re-read for this). See B.1 for the
  stuck-busy case after an aborted transfer. On install failure the state
  byte returns to 0 and normal operation resumes; the result `0f <err>` is
  notified only if a central is connected (READ 0x400e1c58-0x400e1c7e).
- **During fill-level or factory-TDS calibration**: same suspension of status
  and light tasks until the calibration-finished callback clears the busy
  byte. Not during user-TDS calibration.
- **Sleep**: none. No deep-sleep / light-sleep API strings or calls are
  present; the only sleep-related symbols are the radio modem-sleep helpers of
  the PHY library. The device is always on and always advertising when not
  connected.
- **Watchdogs**: READ - none of the application functions read for this spec
  (setup, the three tasks, checkLightStatus, the BLE callbacks) feeds or
  configures a watchdog; the Arduino loop-task WDT flag at 0x3ffc3eb4 is
  irrelevant because `loopTask` deletes itself. A full search for
  `esp_task_wdt_*` callers was not done. INFERRED from the stock
  Arduino-ESP32 1.0.6 sdkconfig: the task
  watchdog (5 s, idle task of core 0, no panic) and the interrupt watchdog are
  enabled at framework defaults. All application tasks run on core 1.
- **Brown-out**: READ (0x4016e210) - the only writer of the brown-out control
  register 0x3ff480d4 is the IDF's `esp_brownout_init`; the firmware does not
  disable the detector. INFERRED: a brown-out resets the chip (IDF default).
- **Factory reset**: none. READ: the `nvs_erase_all fail` log string of
  `Preferences::clear` (0x3f419534) is unreferenced, so that method is not
  linked; no deep/factory-reset strings exist; no button handling or
  GPIO-triggered reset was found in main.cpp. Settings can only be changed
  through the characteristics.
- **Clock**: there is no time-zone or NTP handling (no Wi-Fi use); the
  schedule uses `gmtime` on the time sensor value. The clock cannot be read
  back over BLE; it only appears in the serial log every 5 s.
- **Garden series 1/2**: sensor polling is disabled entirely (B.2 step 4);
  4002 keeps being notified every 5 s with its last contents (zeros after
  boot).
- **Serial log**: every 5 s date/time and sensor lines, every 1 s a
  `Turning lights on/off` line, every 10 s the monitor block. Not relevant to
  the app, but relevant when comparing a replacement on the UART.

---

## F. Not determined

1. Exact advertising and scan-response byte layout (which fields Bluedroid
   keeps when name + TX power + 128-bit UUID + interval range exceed 31
   bytes). Needs a scan capture.
2. Whether the library's GATT server event handler does anything extra on
   connect/disconnect beyond invoking the callbacks (e.g. peer bookkeeping);
   only the firmware's own callbacks and the absence of other
   `startAdvertising` callers were read.
3. The identities of the IRAM functions 0x400914e8, 0x40091f30, 0x400918e8 are
   assumed from their argument patterns (segment not covered by the tools).
4. Which sensor each factory product is, beyond time sensor (0x3ffc3d4c),
   light (0x3ffc3d44) and air sensor (0x3ffc3d38); the mapping of the other
   three is inferred from constructor addresses only.
5. The 5 update steps inside
   `SmartGartenDevice::updateStatus` and what the status record contains for
   an absent sensor were not read.
6. I2C pins, ADC pin and any other GPIO touched inside sensor drivers.
7. Actual negotiated ATT MTU (517 assumed from Bluedroid's default; only the
   absence of a `setMTU` call was read), actual TX power level (controller
   default assumed), and the tick rate (1 kHz assumed).
8. Watchdog and brown-out configuration values (sdkconfig) - only the absence
   of application-level changes was read.
9. Whether the library resets the 0x2902 subscription state on disconnect.
10. Whether a failed `Update.begin` or an `fd` abort leaves any other state
    behind; only the state byte handling was read (B.1).
