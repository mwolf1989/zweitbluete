# Persistent settings (PreferenceService, NVS namespace `prefs0`)

Behavioural specification derived from vendor firmware 1.10.0. Every claim is
marked **READ** (seen in the code, address given) or **INFERRED**.

## 1. Storage backend

- The firmware uses the Arduino `Preferences` class. One `Preferences` object
  is heap-allocated by the `PreferenceService` constructor and opened with
  `begin("prefs0", readOnly = false, partition_label = NULL)`, i.e. namespace
  `prefs0` in the default `nvs` partition, opened read/write.
  READ `0x400df14a`-`0x400df157` (arguments a11 = `"prefs0"`, a12 = 0, a13 = 0),
  `Preferences::begin` at `0x401898d0`.
- The namespace is opened exactly once (the constructor is called once, from
  the application setup function at `0x400d5f03`) and stays open; `end()` is
  only called by the destructor `0x400df194`. READ.
- Every `put*` is the stock `Preferences` implementation: `nvs_set_*` followed
  immediately by `nvs_commit`. READ (`0x401899c8` putChar, `0x40189a84`
  putUChar, `0x40189b3c` putUShort, `0x40189bf4` putUInt, `0x40189cac`
  putBytes; identified by their own error-log strings and function-name
  strings).
- Every `get*` returns the supplied default when the key is missing or has a
  different NVS type (stock `Preferences` behaviour: the default is placed in a
  local, `nvs_get_*` overwrites it only on success). READ `0x40189da4` getChar,
  `0x40189dd0` getUChar, `0x40189dfc` getUShort, `0x40189e28` getUInt,
  `0x40189eb4` getBytes, `0x40189f54` getFloat.
- `putFloat`/`getFloat` (`0x40189d90` / `0x40189f54`) are `putBytes`/`getBytes`
  with length 4. A float is therefore stored as an NVS **blob of 4 bytes**
  holding the IEEE-754 single in native (little-endian) byte order. READ.
- The service holds a FreeRTOS mutex (created in the constructor, stored at
  object offset 96). All setters and the three struct getters (garden info,
  light status, sensor configuration) and the fill-level getter take it with an
  infinite timeout around the NVS calls. The two TDS getters and the
  garden-series getter do **not** take the mutex. READ (`0x4009068c` take /
  `0x400902fc` give around the calls; absent in `0x400df348`, `0x400df360`,
  `0x400df378`).
- No other namespace string and no second `Preferences::begin` caller exists in
  the application code. READ (only one literal reference to `0x401898d0`; only
  one string containing `prefs`).

### The "20th literal" at `0x3f403064`

It is not a key. It is the vtable pointer of `PreferenceService`, stored at
object offset 0 (the destructor stores the same value). The vtable has a single
entry, `0x400df758` = `getLightStatus`. READ `0x400df05d`, `0x400df197`, rodata
at `0x3f403064`. There are exactly 19 NVS keys.

## 2. Keys

Object layout of `PreferenceService` (READ, constructor `0x400df058`): offset 0
vtable, offsets 4..76 the 19 key-string pointers in the order below, offsets
80..91 the compiled-in defaults, 92 `Preferences*`, 96 mutex handle.

| # | Key | NVS type | Size | Default if missing | Meaning | BLE characteristic / field |
|---|---|---|---|---|---|---|
| 1 | `infoS0` | u32 (`putUInt`) | 4 | 0 | bed 1 start, Unix seconds | 4001 bytes 0-3 (big-endian on the wire) |
| 2 | `infoT0` | u8 (`putUChar`) | 1 | 0 | bed 1 programme id | 4001 byte 4 |
| 3 | `infoS1` | u32 | 4 | 0 | bed 2 start, Unix seconds | 4001 bytes 5-8 (BE) |
| 4 | `infoT1` | u8 | 1 | 0 | bed 2 programme id | 4001 byte 9 |
| 5 | `lightStsHr` | u8 | 1 | **8** | light start hour | 4003 byte 0 |
| 6 | `lightStsMin` | u8 | 1 | **0** | light start minute | 4003 byte 1 |
| 7 | `lightStsDrtn` | u16 (`putUShort`) | 2 | **840** (0x348) | light duration in minutes | 4003 bytes 2-3 (BE) |
| 8 | `lightStsIntnsty` | u8 | 1 | **255** | light intensity / PWM duty | 4003 byte 4 |
| 9 | `lightSnzIntnsty` | u32 (`putUInt`) | 4 | **0** | snooze-until, Unix seconds of the device clock | 4003 bytes 5-8 (BE) |
| 10 | `fillLvlClbrtn` | i8 (`putChar`) | 1 | 0 | water-level sensor offset in mm (signed) | result of calibration 4012; not readable over BLE |
| 11 | `tdsClbrtn` | blob, 4 bytes (`putFloat`) | 4 | 0.0 | factory TDS k-factor (float32, native LE) | result of calibration 4013 |
| 12 | `tdsUsrClbrtn` | blob, 4 bytes (`putFloat`) | 4 | 0.0 | user TDS k-factor (float32, native LE) | result of calibration 4014 |
| 13 | `grdnsrs` | u8 | 1 | 0 | garden series | 4015 byte 0 |
| 14 | `snsrtmecnfg` | u8 | 1 | **1** | time sensor type | 4016 byte 0 |
| 15 | `snsrairthcnfg` | u8 | 1 | **2** | air temp/humidity sensor type | 4016 byte 1 |
| 16 | `snsrwtrtempcnfg` | u8 | 1 | **0** | water temperature sensor type | 4016 byte 3 |
| 17 | `snsrtdscnfg` | u8 | 1 | **1** | TDS sensor type | 4016 byte 4 |
| 18 | `snsrwtrlvlcnfg` | u8 | 1 | **1** | water level sensor type | 4016 byte 5 |
| 19 | `snsrlghtcnfg` | u8 | 1 | **1** | light sensor type | 4016 byte 6 |

Evidence (all READ):

- Types of 1-4: setter `setGardenInfo` `0x400df1c8` calls putUInt / putUChar /
  putUInt / putUChar; getter `getGardenInfo` `0x400df5d0` calls getUInt /
  getUChar with a literal default of 0 (`0x400df6b3`-`0x400df711`).
- Types of 5-9: setter `setLightStatus` `0x400df27c` calls putUChar, putUChar,
  putUShort, putUChar, putUInt; getter `getLightStatus` `0x400df758` calls
  getUChar, getUChar, getUShort, getUChar, getUInt with defaults taken from
  object bytes 80, 81, 82 (u16), 84, 85 (`0x400df840`-`0x400df8bd`).
  The constructor initialises those to 8, 0, 0x348, 0xFF, 0
  (`0x400df0c5`-`0x400df0da`). Note the snooze default is an 8-bit field (value
  0) widened to u32.
- Type of 10: `0x400df4d4` -> `0x400df4a4` sign-extends 8 bits and calls
  putChar; getter `0x400df56c` -> `0x400df534` calls getChar with default 0.
- Types of 11, 12: setters `0x400df514` / `0x400df524` -> `0x400df4e8` call
  putFloat; getters `0x400df348` / `0x400df360` call getFloat with default bit
  pattern 0x00000000 (= 0.0f).
- Type of 13: setter `0x400df490` -> `0x400df460` putUChar; getter `0x400df378`
  getUChar default 0.
- Types of 14-19: setter `setSensorConfiguration` `0x400df38c` (six putUChar,
  source bytes 0, 1, 3, 4, 5, 6 of the 9-byte struct); getter
  `getSensorConfiguration` `0x400df900` (six getUChar with defaults from object
  bytes 86..91, initialised to 1, 2, 0, 1, 1, 1 at `0x400df0dd`-`0x400df0f0`).
  The getter fills struct bytes 2, 7 and 8 with constant 0.

## 3. When values are written

Values are written **only** in reaction to BLE writes / calibration runs. There
is no write-back of defaults at boot: every `put*` wrapper has exactly one call
path, listed here (READ, exhaustive scan of `call8` targets and literal
references; the two additional literal hits reported by the scan for putUInt
and getUChar, at `0x400e536d` and `0x40106f89`, were checked and are byte
coincidences inside `entry` instructions of unrelated functions):

| Setter | Called from | Trigger |
|---|---|---|
| `setGardenInfo` `0x400df1c8` | `BleGardenInfoService::onWrite` `0x400e0cdd` | valid 10-byte write to 4001; all 4 keys are written every time |
| `setLightStatus` `0x400df27c` | `BleLightStatusService::onWrite` `0x400e181d` | valid 9-byte write to 4003; all 5 keys are written every time (snooze is part of the same write, there is no separate snooze path) |
| `setSensorConfiguration` `0x400df38c` | `BleSensorConfigService::onWrite` `0x400e23e5` | valid 9-byte write to 4016; 6 keys written, then log "SENSOR CONFIG CHANGED! RESTART REQUIRED!" (no automatic restart in this function) |
| set garden series `0x400df490` | `BleGardenSeriesService::onWrite` `0x400e0e61` | 1-byte write to 4015; the byte is stored without range check, then the characteristic value is set to it. Any other length: "Garden series request is wrong!" and nothing is stored |
| set fill-level offset `0x400df4d4` | `calibrateFillLevelTask` `0x400e00e2` | end of fill-level calibration: the sensor returns a float offset, it is truncated toward zero to an integer and its low 8 bits are stored as i8 |
| set TDS calibration `0x400df514` | completion callback `0x400dfcac`, invoked by `calibrateTDSTask` `0x400e01f0` | end of factory TDS calibration (4013); stores the computed k-factor |
| set user TDS calibration `0x400df524` | completion callback `0x400dfcbc` (same task), and `resetUserTDS` `0x400e01a0` | end of user TDS calibration (4014) stores the k-factor; reset (a single byte `03` written to 4014) stores **0.0** and sets the RAM copy to 0.0. `resetUserTDS` is slot 8 (offset 32) of the SmartGartenDevice vtable at `0x3f4036d4`; the `03` branch of the 4014 onWrite logs "Resetting user tds..." and calls exactly that slot (`0x400e3eed`-`0x400e3ef5`). READ |

Setters log an error ("Error while writing ... to preferences!") if any single
put fails but do nothing else. READ.

Consequence: on a factory-fresh (erased NVS) device none of the keys exist
until the corresponding BLE write happens; the namespace itself is created by
the read/write `nvs_open`. INFERRED from the above (the open mode is READ).

## 4. When values are read

- **Garden info** (keys 1-4): read once in the `BleGardenInfoService`
  constructor `0x400e09f4` to build the initial 10-byte characteristic value
  (`u32 BE start0, u8 type0, u32 BE start1, u8 type1`). READ.
- **Light status** (keys 5-9): read once in the `BleLightStatusService`
  constructor `0x400e1538` for the initial 9-byte characteristic value
  (`hour, minute, u16 BE duration, intensity, u32 BE snooze`), and read again
  from NVS on **every** `LightService::checkLightStatus` call (`0x400e113a`,
  through the virtual getter). There is no RAM cache in PreferenceService; a
  write takes effect at the next check. READ.
- **Garden series** (key 13): read once in the `BleGardenSeriesService`
  constructor `0x400e1050` (1-byte characteristic value) and on every
  `SmartGartenDevice::updateStatus` (`0x400dffac`): if the value is 1 or 2 the
  sensor update is skipped ("Skipping sensor update!"), for every other value
  the sensors are polled. READ.
- **Sensor configuration** (keys 14-19): read once in the
  `BleSensorConfigService` constructor `0x400e20cc` (9-byte value, bytes 2, 7,
  8 always 0) and by the six sensor factory functions `0x400e4390`,
  `0x400e4428`, `0x400e44dc`, `0x400e4574`, `0x400e45f4`, `0x400e46c4` at boot.
  READ (call sites); how the factories use the values was not analysed here.
- **Calibrations** (keys 10-12): read by the SmartGartenDevice function
  `0x400dfd64` (slot 0 of its vtable at `0x3f4036d4`, READ; the application
  setup function calls slot 0 of a global object at `0x400d7a5d`-`0x400d7a66`,
  which is INFERRED to be this call, i.e. once at boot) into RAM fields (i8 offset, float factory k, float user k), then
  the sensors are (re)initialised with the offset. Afterwards the RAM copies
  are used; they are updated together with NVS on calibration. READ.
  - Use of the k-factors (`updateTds` `0x400dff34`): status field 4 =
    raw TDS value x `tdsClbrtn`, status field 5 = raw TDS value x
    `tdsUsrClbrtn`. READ. So with the defaults (0.0) both nutrient values
    report 0 until a calibration has been run, and after a user reset (`03`)
    the user value reports 0. READ for the arithmetic, INFERRED for the
    observable effect.
  - The fill-level offset is passed (sign-extended) to the water-level sensor
    on every sensor (re)init (`0x400dfd17`-`0x400dfd23`). READ.

## 5. What a factory-fresh device reports

Derived from the defaults above (READ) and the serialisation in the service
constructors (READ):

| Characteristic | Value |
|---|---|
| 4001 garden info | `00 00 00 00 00 00 00 00 00 00` |
| 4003 garden light | `08 00 03 48 ff 00 00 00 00` (08:00, 840 min, intensity 255, no snooze) |
| 4015 garden series | `00` |
| 4016 sensor config | `01 02 00 00 01 01 01 00 00` |
| fill-level offset | 0 mm |
| TDS k-factors | 0.0 / 0.0 (nutrient values read 0) |

## 6. Notes for a compatible implementation

- To stay compatible with data already stored by the vendor firmware (e.g.
  after an OTA switch), use the same namespace, key names and NVS types;
  an `nvs_get_*` with a different type fails and yields the default.
- TDS calibrations must be read/written as 4-byte blobs, not as u32.
- `lightSnzIntnsty` is a plain u32 timestamp despite its name ("intensity").
  It is never cleared by the firmware after expiry (see protocol notes); it is
  only overwritten by the next 4003 write.
- The stored snooze/garden-info timestamps are stored in host order as NVS u32;
  big-endian applies only to the BLE wire format.

## 7. Not determined

- The exact formula of the TDS k-factor (computed by the TDS sensor object,
  virtual slot 1, called at `0x400e0258`-`0x400e0266` with the float at offset
  4 of the status struct and the desired value; offset 4 is the second of the
  six status floats, i.e. air temperature by the order of characteristic 4002
  - INFERRED, water temperature is at offset 12, READ `0x400dff09`). The same
  offset-4 value is passed to the raw TDS read in `updateTds`. Only its use as a multiplicative factor on the
  raw value was read.
- How each sensor factory maps the stored type byte to a driver, and what
  happens for unknown type values.
- Whether NVS is explicitly initialised/erased elsewhere (e.g. on
  `nvs_flash_init` failure) - Arduino core start-up, not analysed.
- Behaviour of `BleLightStatusService::onWrite` / `BleGardenInfoService::onWrite`
  beyond their single call to the setters (validation and characteristic
  update) was not re-read here; see the protocol notes.
- The call site of the calibration load `0x400dfd64` is identified only as
  "virtual slot 0 call in setup" (see section 4); that the global object used
  there is the SmartGartenDevice was not proven.
