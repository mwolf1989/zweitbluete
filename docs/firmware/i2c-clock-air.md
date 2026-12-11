# I2C bus, MCP7940 RTC, ENS210 and WSEN-HIDS: behavioural specification

Source: vendor firmware 1.10.0 (Arduino-ESP32 1.0.6 / ESP-IDF v3.3.5), static
analysis of the flash code segment. Every statement is tagged:

- **READ (0x...)**: taken directly from the instructions at that address.
- **INFERRED**: deduced from READ facts, from the public source of
  Arduino-ESP32 1.0.6, or from the public datasheets and reference drivers.

Numbers are decimal unless prefixed with 0x. "Tick" means a FreeRTOS tick;
the Arduino build uses 1000 Hz, so 1 tick = 1 ms (INFERRED).

Assumed names of functions outside the analysed segment:

| Address | Assumed identity | Basis |
|---|---|---|
| 0x4000234c | ROM `__divsf3` (float divide) | esp32.rom.ld, usage |
| 0x4000c944 | ROM `__floatsidf` | usage (int to double) |
| 0x40002954 | ROM `__divdf3` | usage with constant 10.0 |
| 0x40002b90 | ROM `__truncdfsf2` | usage |
| 0x40002c34 | ROM `__extendsfdf2` | usage before `%.2f` logging |
| 0x40059848 | ROM `gmtime` | esp32.rom.ld |
| 0x40059ab4 | ROM `strftime` | esp32.rom.ld |
| 0x4000c2c8 | ROM `memcpy` | esp32.rom.ld |
| 0x4009068c | IRAM `xQueueGenericReceive` (semaphore take) | argument pattern |
| 0x400902fc | IRAM `xQueueGenericSend` (semaphore give) | argument pattern |
| 0x40091cf8 | IRAM `xTaskCreatePinnedToCore` | argument pattern |
| 0x400914e8 / 0x40091f30 | `xTaskGetTickCount` / `vTaskDelayUntil` | argument pattern |
| 0x40092004 | `vTaskDelay` | given |
| 0x40080fe8 / 0x400e53c4 | Arduino `millis` / `delay` | usage |
| 0x40081028 / 0x400811c0 / 0x40081228 | Arduino `pinMode` / `digitalWrite` / `digitalRead` | usage inside the I2C HAL |

---

## A. I2C bus

### A.1 Bus, pins, frequency

- One bus is used: the Arduino `Wire` object (I2C port 0) at RAM 0x3ffc56d8.
  All sensor drivers reference only this object (READ: every literal
  reference to 0x3ffc56d8 lies in the ENS210, WSEN-HIDS, MCP7940 and
  VL6180X drivers, 0x4018eb84 to 0x40190058).
- `Wire1` (port 1, RAM 0x3ffc55a8) is constructed by the static
  initialiser at 0x40190364 but `begin` is never called on it and nothing
  else references it (READ: the only references are the constructor and
  destructor calls in 0x40190364).
- `TwoWire::begin(sda, scl, frequency)` is the function at 0x401903b4. It
  has exactly two callers, both passing `sda = -1`, `scl = -1`,
  `frequency = 0` on `Wire`:
  - 0x4018f3e9, inside the WSEN-HIDS platform init (0x4018f3d8)
  - 0x4018fd92, inside the VL6180X driver function 0x4018fd80, which is
    called from the VL6180X wrapper **constructor** (0x4018a6f1, device
    address 0x29), i.e. once when the sensor objects are created in
    setup, not in `reInit`
  (READ: both call sites; no literal-pool reference to 0x401903b4 exists.)
- With -1/-1 on port 0 the function substitutes **SDA = GPIO 21** and
  **SCL = GPIO 22** (READ: 0x401903fa `movi 21`, 0x40190442 `movi 22`).
- With frequency 0 the HAL keeps the current bus frequency and, if none is
  set, uses **100 000 Hz** (READ: 0x401911ed to 0x401911f8 in `i2cInit`
  at 0x4019115c, constant 0x186a0).
- The MCP7940 driver additionally calls `Wire.setClock(100000)`
  (0x40190478) on every (re)initialisation (READ: 0x4018fb2e, value
  0x186a0 loaded at 0x4018a114). The bus therefore always runs at
  **100 kHz**.
- The wrapper passes 21 and 22 to the MCP7940 driver's
  `begin(sda, scl, speed)` (READ: 0x4018a117, 0x4018a119), but that
  function ignores both pin arguments and does **not** call
  `Wire.begin` (READ: 0x4018fb24 to 0x4018fb3e uses only the speed).
- Wire transaction timeout: 50 ms (READ: 0x4019035d stores 50 into the
  timeout field in the `TwoWire` constructor).
- Internal pull-ups on both lines are enabled by the HAL when attaching
  the pins (INFERRED from the 1.0.6 HAL source; the line-state check at
  0x40191336 to 0x40191347 uses pin modes 0x15 and 0x16, which include
  the pull-up bit).

### A.2 Initialisation order and its consequence

`SmartGartenDevice::initSensors` (0x400dfcfc) runs in this order (READ:
0x400dfd17 to 0x400dfd48):

1. water level sensor (device member +48): set offset, then `reInit`
2. air sensor (device member +64): `reInit` (the WSEN-HIDS one calls
   `Wire.begin`; the ENS210 one does not)
3. stored water temperature value := 0.0
4. device member +32: vtable slot 2, no arguments. This is the time
   sensor's `reInit` (INFERRED: the MCP7940 and "None" time sensor
   vtables are the only ones found with a third, argument-less slot;
   the light sensor vtable 0x3f419458 has two slots; TDS, water level,
   water temperature and air sensor sit at +24, +48, +56, +64).

Neither the ENS210 nor the MCP7940 path calls `Wire.begin`. The bus is
started by the VL6180X wrapper constructor during setup, and again by
every WSEN-HIDS `reInit` (READ: the two call sites). If no VL6180X
wrapper is constructed and the air sensor is not WSEN-HIDS, the bus is
never started and every I2C transaction fails (INFERRED). Whether the
water level factory builds the VL6180X wrapper for type "None" was not
checked (outside this area).

### A.3 Bus locking

All three wrappers (RTC, ENS210, WSEN-HIDS) take a shared FreeRTOS
semaphore before touching the bus and give it afterwards. The handle is
reached through the pointer stored at wrapper offset +4. The take uses
an infinite timeout (READ: e.g. 0x4018a0e5 to 0x4018a0f2, `-1` as
ticks). That all sensors share one semaphore instance is INFERRED (same
log text "Can't access i2c mutex!" in ENS210 and VL6180X wrappers, same
constructor argument).

### A.4 Other GPIOs

- No GPIO is used as power, enable, reset or interrupt line for the RTC
  or the air sensors. `pinMode`, `digitalWrite` and `digitalRead` are
  referenced only from the I2C HAL, the ADC attach code, the LEDC attach
  code, the TDS sensor constructor (GPIO 39 as input, 0x4018a0b3; this
  belongs to the TDS area) and the Arduino `Update` class LED pin
  (0x4018aaac, pin field -1 = unused) (READ: all literal references to
  0x40081028, 0x400811c0, 0x40081228).
- The MCP7940 MFP pin is not read by the ESP32 (INFERRED from the
  above). Direct GPIO register writes were not searched.

---

## B. MCP7940 real-time clock

Wrapper class `Mcp7940RtcTimeSensor` (vtable 0x3f419be0: `getTime`
0x4018a2c4, `setTime` 0x4018a33c, `reInit` 0x4018a0e0). Object: +4 bus
semaphore pointer, +8 driver object, +12 "initialised" flag (0 after
construction, READ 0x4018a40a to 0x4018a40e). The driver code
(0x4018f598 to 0x4018fd4c) matches the public "MCP7940" Arduino library
with its `DateTime` class (INFERRED from structure).

### B.1 Addressing and register access

- I2C address **0x6F** (READ: `movi 111` in every access, e.g.
  0x4018f716).
- Read one register (0x4018f708): write the register number (with
  STOP); if acknowledged, request 1 byte and return it; otherwise
  return 0.
- Write one register: one transaction with register number and one data
  byte.
- Set bit (0x4018f9f8) / clear bit (0x4018fa78): read the register,
  modify, write back.
- BCD decode (0x4019510c): `(v >> 4) * 10 + (v & 0x0F)`.
  BCD encode (0x4018f6c4): `((v / 10) << 4) + (v % 10)`.

### B.2 reInit (0x4018a0e0)

Runs at boot and at every later sensor re-initialisation (see E.3;
that `initSensors` calls this function is INFERRED, see A.2 step 4).

1. Take the bus semaphore. (Failure path logs "Can't access rtc!"; it
   cannot occur with an infinite timeout.)
2. Driver begin (0x4018fb24): `Wire.setClock(100000)`; send an empty
   write to 0x6F. If not acknowledged: log "Can't initialize RTC
   sensor!", give the semaphore and return. The "initialised" flag is
   left as it was. If acknowledged:
   - clear bit 6 of register 0x02 (RTCHOUR: selects **24-hour mode**)
     (READ 0x4018fb40 to 0x4018fb46)
   - set bit 7 of register 0x07 (CONTROL: OUT) (READ 0x4018fb49 to
     0x4018fb4f)
3. Start oscillator unconditionally (0x4018fa38, READ 0x4018a153): set
   bit 7 of register 0x00 (**ST**), then poll bit 5 of register 0x03
   (OSCRUN) up to 255 times with `delay(1)` between polls until it is 1.
4. Loop while bit 7 of register 0x00 (ST) reads 0 (0x4018f778, READ
   0x4018a156 to 0x4018a1a9):
   - log "Oscillator is off, turning it on."
   - stop oscillator (0x4018fac0): clear ST, poll OSCRUN up to 255 times
     with `delay(1)` until it is 0
   - start oscillator as in step 3; if OSCRUN did not become 1: log
     "Oscillator did not start, trying again." and `vTaskDelay(100)`
   This loop has no exit other than ST reading 1, and it runs while
   holding the bus semaphore.
5. Power-fail handling (READ 0x4018a1af to 0x4018a265): if bit 4 of
   register 0x03 (**PWRFAIL**) is 1:
   - log "Power failure mode detected!"
   - read 4 bytes starting at register **0x18** (power-down time stamp)
     and log "Power failed at DD-MM-YYYY hh:mm:ss"
   - read 4 bytes starting at register **0x1C** (power-up time stamp)
     and log "Power restored at DD-MM-YYYY hh:mm:ss"
   - decoding for both: minute = BCD(b0 & 0x7F), hour = BCD(b1 & 0x3F),
     day = BCD(b2 & 0x3F), month = BCD(b3 & 0x1F); year is always
     printed as 2000 and seconds as 0 (READ 0x4018f884 to 0x4018f91d)
   - "clear" (0x4018f9c4): read register 0x03 and write the same value
     back unchanged
   The time stamps are only logged. They are not stored, not exposed
   over BLE and not used to correct the time.
6. Set bit 3 of register 0x03 (**VBATEN**, battery backup on) (READ
   0x4018a268 to 0x4018a26d). Read it back; if it is 0 log "Couldn't
   set Battery Backup!" and continue.
7. Clear bit 3 (alarm interrupt flag) of register 0x0D (alarm 0), then
   of register 0x14 (alarm 1) (READ 0x4018a290 to 0x4018a29b,
   0x4018fb00).
8. Clear bit 6 of register 0x07 (SQWEN, square wave off) (READ
   0x4018a29e, 0x4018fbac).
9. Read register 0x07; if `(value & 0x70) == 0` (square wave and both
   alarms disabled) clear bit 7 (OUT) (READ 0x4018a2a5, 0x4018fb7c).
10. Set the "initialised" flag to 1, give the semaphore.

Not written anywhere in the paths the wrapper calls (READ: the functions
called from 0x4018a0e0, 0x4018a2c4 and 0x4018a33c): the trim register
0x08, the external-oscillator bit (CONTROL bit 3), alarm registers other
than the two flag bits above.

### B.3 getTime (0x4018a2c4)

1. If the "initialised" flag is 0: log "Mcp7940Rtc is not initialized!
   Cant't get time!" and return **0**.
2. Take the semaphore, read the time (0x4018f7c0), give the semaphore.
3. Time read: write register number 0x00; if acknowledged request 7
   bytes b0..b6 (registers 0x00 to 0x06); if not acknowledged all seven
   are 0.
   - second = BCD(b0 & 0x7F)
   - minute = BCD(b1 & 0x7F)
   - hour = BCD(b2 & 0x3F) (24-hour mode is assumed; the 12/24 bit is
     masked out and was cleared in reInit)
   - b3 (weekday, flags) is ignored
   - day = BCD(b4 & 0x3F)
   - month = BCD(b5 & 0x1F)
   - year = 2000 + BCD(b6)
4. Conversion to seconds (0x4018f6a0, 0x4018f4d4, 0x401950ac), all
   integer, no time zone, no DST:
   - y = year - 2000
   - days = day + sum of the lengths of the months before `month`
     (table 31,28,31,30,31,30,31,31,30,31,30,31 at 0x3f41d704)
   - if month > 2 and y % 4 == 0: days += 1
   - if y % 100 == 0 and y % 400 != 0: days -= 1
   - days = (days + 365 * y + (y + 3) / 4 - 1) truncated to 16 bits
   - result = ((days * 24 + hour) * 60 + minute) * 60 + second
     + **946684800**, 32-bit unsigned
   The result is the register content interpreted as UTC, i.e. a Unix
   time stamp if the RTC holds UTC.
5. If the chip does not answer while "initialised" is 1, the all-zero
   buffer gives month 0 and day 0, which yields days = 0xFFFF and the
   value 2313941504 (INFERRED by evaluating the READ formula).

### B.4 setTime (0x4018a33c), reached from characteristic 400f

`BleTimeService::onWrite` (0x400e24f4) requires exactly 4 bytes, builds
`t = b0<<24 | b1<<16 | b2<<8 | b3` and calls the time sensor's `setTime`
(vtable slot 1). It does nothing else (READ 0x400e2512 to 0x400e255d).

1. If "initialised" is 0: log "Mcp7940Rtc is not initialized! Can't set
   time!" and return. The value is discarded.
2. Take the semaphore; log "Set time to %i" with t.
3. Split t (0x4018f598): if t <= 946684799 use 0, else t - 946684800.
   second = t % 60, minute = (t / 60) % 60, hour = (t / 3600) % 24,
   day count = t / 86400 (16 bit). Year offset y starts at 0; while the
   remaining days >= 365 + (y % 4 == 0 ? 1 : 0), subtract that and
   increment y. Month and day follow from the month table, February
   having 29 days when y % 4 == 0.
4. Write to the chip (0x4018fc28), one register per transaction:
   1. stop oscillator (clear ST, poll OSCRUN up to 255 ms)
   2. register 0x00 := BCD(second) (ST = 0)
   3. register 0x01 := BCD(minute)
   4. register 0x02 := BCD(hour) (24-hour format)
   5. weekday (0x4018fbdc): w = (days since 2000-01-01 + 6) % 7, with 0
      replaced by 7; register 0x03 := (old value & 0xF8) | w. VBATEN and
      the other upper bits are preserved.
   6. register 0x04 := BCD(day)
   7. register 0x05 := BCD(month)
   8. register 0x06 := BCD(year - 2000)
   9. start oscillator (set ST, poll OSCRUN up to 255 ms)
5. Give the semaphore.

### B.5 No RTC / sensor type None

- Factory (0x400e4428): configuration byte 0 (time sensor type) equal
  to 0 creates the "None" time sensor, any other value creates the
  MCP7940 wrapper (READ 0x400e4437 to 0x400e445f).
- "None" time sensor (vtable 0x3f419bf4): `getTime` always returns
  **0** (0x40194fa8), `setTime` does nothing (0x40194fb0), `reInit`
  does nothing (0x40194fa0) (READ).
- MCP7940 configured but chip absent: reInit fails at step 2, the flag
  stays 0, `getTime` returns 0 and `setTime` discards the value. There
  is no fallback clock. reInit is only retried when `initSensors` runs
  again (see E.3).

### B.6 System clock and users of the time

- Neither `BleTimeService::onWrite` nor the wrapper's `setTime` sets
  the ESP32 system clock (READ: full bodies of 0x400e24f4 and
  0x4018a33c). No use of the system clock was found in the paths below.
  A global search for `settimeofday` was not done.
- `LightService::checkLightStatus` (0x400e112c) calls vtable slot 0
  (`getTime`) of the object stored at its offset +8 (READ 0x400e112f to
  0x400e1135), compares the result with the snooze time stamp and
  passes it to `gmtime`. That this object is the time sensor is
  INFERRED from that usage. It is
  called once per 1000 ms by the "light status" task (READ 0x400d2614
  to 0x400d262b). The light schedule therefore reads the **RTC chip
  itself over I2C every second**; with no RTC it sees time 0
  (00:00:00 on 1970-01-01) permanently.
- The "update status" task reads `getTime` every 5 s only to log "The
  current date/time is: %s" (`gmtime`, `strftime` with "%c") (READ
  0x400d2817 to 0x400d2869).

---

## C. ENS210

Wrapper `Ens210AirTemperatureHumiditySensor` (vtable 0x3f4192ec:
`reInit` 0x401893b8, `hasError` 0x40194f80, `getAirTemperature`
0x4018942c, `getAirHumidity` 0x401894e4). Object: +4 semaphore pointer,
+8 error flag (1 after construction), +12 raw humidity, +16 humidity
status, +20 raw temperature, +24 temperature status, +28 driver (its
first word is the I2C address, its second the solder correction). The
driver (0x4018eb28 to 0x4018ef4e) matches the public ENS210 Arduino
library (INFERRED; the assert strings name `ENS210::toCelsius` and
`ENS210::toPercentageH`).

### C.1 Addressing

I2C address **0x43** (READ 0x401895c7, `movi 67`).

### C.2 reInit (0x401893b8)

1. Take the semaphore (failure logs "Can't access i2c mutex!").
2. Error flag := 0.
3. Driver begin (0x4018ee28):
   - solder correction := 0 (READ 0x4018ee2b to 0x4018ee2e; it is never
     set to another value)
   - reset: write register 0x10 := 0x80, `delay(2)`; on failure repeat
     once; if still failing print "ens210: begin: reset failed ..." and
     fail
   - leave low power: register 0x10 := 0x00, `delay(2)`
   - read part id: write register number 0x00 with repeated start, read
     2 bytes, id = b0 | b1 << 8
   - enter low power: register 0x10 := 0x01, `delay(2)`
   - any bus error prints "ens210: begin: getversion failed" and fails
   - id must equal **0x0210**, otherwise "ens210: begin: PARTID
     mismatch: " and fail
4. On failure: error flag := 1 and log "Can't initialize air temperature
   and humidity sensor!".
5. Give the semaphore.

The driver's begin does not call `Wire.begin` (READ).

### C.3 Measurement (0x4018ef18), used by both getters

Single-shot mode; each getter call performs a complete measurement.

1. Both status values := 4 (I2C error).
2. Start: one write to register 0x21 with two data bytes 0x00, 0x03
   (SENS_RUN = single shot for both, SENS_START = start both) (READ
   0x4018ebc4 to 0x4018ebf5). On failure stop here.
3. `delay(130)`.
4. Read: write register number 0x30 with repeated start, read 6 bytes.
   t_val = b0 | b1 << 8 | b2 << 16, h_val = b3 | b4 << 8 | b5 << 16
   (READ 0x4018eea0 to 0x4018ef0f).
5. For each 24-bit value (0x4018ec04): data = bits 0..15, valid = bit
   16, crc = bits 17..23. CRC-7 (0x4018eb28) over the 17 payload bits:
   polynomial 0x89, initial vector 0x7F, computed as
   `v = (payload << 7) | 0x7F; pol = 0x890000; bit = 0x800000;
   while (bit & 0xFFFF80) { if (v & bit) v ^= pol; bit >>= 1; pol >>= 1 }`.
   Status: 3 if the CRC differs, else 2 if valid = 0, else 1 (OK).

### C.4 getAirTemperature (0x4018942c)

1. If the error flag is set: log "Ens210AirTemperatureHumiditySensor
   has error reinitialize!" and return -1.0 without bus access.
2. Take the semaphore, measure, give the semaphore.
3. If temperature status != 1: error flag := 1, return -1.0.
4. Otherwise (0x4018ec38 with multiplier 10):
   - v = raw * 10 (raw is the 16-bit value in 1/64 K)
   - a = (v + 32) / 64 for v >= 1, else (v - 32) / 64 (integer division
     truncating toward zero)
   - result = (a - 2731) / 10.0 as float (2731 = (27315 * 10 + 50) / 100)
   Resolution 0.1 deg C. No solder offset.

### C.5 getAirHumidity (0x401894e4)

Same flow with the humidity status. Conversion (0x4018ecb8 with
multiplier 1): result = (raw + 256) / 512 for raw >= 1 (integer),
converted to float. The reported humidity is a **whole number** of
percent.

---

## D. WSEN-HIDS

Wrapper `WsenHidsAirTemperatureHumiditySensor` (vtable 0x3f4193a8:
`reInit` 0x401895f0, `hasError` 0x40194f88, `getAirTemperature`
0x4018967c, `getAirHumidity` 0x401896e4). Object: +4 semaphore pointer,
+8 error flag (1 after construction), +28 driver object. The driver
(0x4018ef80 to 0x4018f4d2) matches the Würth Arduino SDK for the
WSEN-HIDS (INFERRED from structure and register map).

### D.1 Addressing and low-level access

- I2C address **0x5F** (READ 0x4018962b, `movi 95`), stored in a global
  at 0x3ffc5530 by the platform init, which also calls
  `Wire.begin(-1, -1, 0)` (READ 0x4018f3d8 to 0x4018f3e9).
- Register read helper (0x4018f460), always one register per call:
  1. write the register number, with STOP (`endTransmission`)
  2. if that returned an error, call `endTransmission` again in a tight
     loop, without any delay call, until it returns 0 or more than
     **1000 ms** have passed (READ 0x4018f47c to 0x4018f4a8). In this
     Wire version a second `endTransmission` without a new
     `beginTransmission` returns error 8 immediately and sends nothing
     (READ 0x401904d4, 0x4019051a), so a failed write is followed by
     about 1000 ms of busy waiting with no bus traffic.
  3. request n bytes (n is always 1) in a separate transaction, also
     after a failed write, and copy as many bytes as were received into
     the caller's buffer
  4. return 0 (success) **in every case** (READ 0x4018f4d0)
  Consequences: a read can never report failure; if the device does not
  answer, the caller's buffer keeps its previous content (in most
  callers an uninitialised stack byte) and each register read blocks
  the calling task for about 1 s while it holds the bus semaphore.
- Register write helper (0x4018f410): begins a write with the register
  number, then performs a 1-byte read request to the device, then
  appends the data byte once for each byte that read returned, then
  ends the write. With a responding device the effect is "read one
  byte, then write register := data"; without one only the register
  number is sent. Returns -1 if the final write is not acknowledged.

### D.2 reInit (0x401895f0)

1. Take the semaphore. (Failure path logs "Can't access WSEN_HIDS!";
   that message is only ever a semaphore failure.)
2. Error flag := 0.
3. Platform init with address 0x5F (includes `Wire.begin`).
4. Read register **0x0F** (device id). If it is not **0xBC**: error
   flag := 1, log "Can't initialize air temperature and humidity
   sensor!", skip step 5 (READ 0x40189633 to 0x4018965c).
5. Configure CTRL_1 (register **0x20**) with three read-modify-write
   cycles (0x4018f004 with argument 1, READ 0x40189660 to 0x40189666):
   1. bit 2 := 1 (BDU, block data update) (0x4018f074)
   2. bits 1..0 := 1 (output data rate **1 Hz**) (0x4018f03c)
   3. bit 7 := 1 (PD = active mode) (0x4018f0b4)
6. Give the semaphore.

Continuous mode at 1 Hz. No one-shot trigger, no status-register check,
no heater, no write to the averaging register 0x10 or to CTRL_2 and
CTRL_3 (READ: no such access in the driver functions that are called).

### D.3 getAirTemperature (0x4018967c, driver 0x4018f2fc)

The wrapper does **not** test the error flag before reading.

1. Take the semaphore.
2. Read, in this order, one register each: 0x35, 0x32, 0x33, 0x3D,
   0x3C, 0x3F, 0x3E, 0x2B, 0x2A. The calibration registers are re-read
   on every call; nothing is cached.
3. Integer preparation:
   - T0 = (((reg0x35 & 0x03) << 8) | reg0x32) >> 3
   - T1 = (((reg0x35 & 0x0C) << 6) | reg0x33) >> 3
     (the 10-bit "degrees times 8" values are divided by 8 as integers,
     so the fraction is dropped)
   - T0_OUT = int16(reg0x3D << 8 | reg0x3C)
   - T1_OUT = int16(reg0x3F << 8 | reg0x3E)
   - T_OUT = int16(reg0x2B << 8 | reg0x2A)
4. Single-precision float:
   `T = float(T_OUT - T0_OUT) * float(T1 - T0) / float(T1_OUT - T0_OUT) + float(T0)`
   (multiply first, then divide, then add; READ 0x4018f356 to
   0x4018f38c)
5. Give the semaphore.
6. If T is NaN: error flag := 1 and return -1.0. Otherwise return T.
   No clamping. An infinite result (zero denominator with non-zero
   numerator) is returned as is.

### D.4 getAirHumidity (0x401896e4, driver 0x4018f2a0)

1. Take the semaphore.
2. Read, in this order: 0x29, 0x28, 0x30, 0x31, 0x37, 0x36, 0x3B, 0x3A.
3. Integer preparation:
   - H_OUT = int16(reg0x29 << 8 | reg0x28)
   - H0 = reg0x30 >> 1, H1 = reg0x31 >> 1 (integer halves; the buffers
     for these two reads are pre-set to 0)
   - H0_T0_OUT = int16(reg0x37 << 8 | reg0x36)
   - H1_T0_OUT = int16(reg0x3B << 8 | reg0x3A)
4. Single-precision float:
   `RH = float(H1 - H0) * float(H_OUT - H0_T0_OUT) / float(H1_T0_OUT - H0_T0_OUT) + float(H0)`
   (READ 0x4018f2a3 to 0x4018f2f5)
5. Give the semaphore.
6. If RH is NaN: error flag := 1 and return -1.0. Otherwise return RH.
   No clamping to 0..100.

### D.5 Error behaviour summary

- The only ways the error flag becomes 1: construction, a wrong device
  id in reInit, a NaN result. It is cleared only at the start of reInit.
- -1.0 is returned on NaN (and on the impossible semaphore failure).
  It is never published, see E.2.

---

## E. Polling and reported values

### E.1 Tasks

- "update status" task (0x400d27f4; stack 3072, priority 2, core 1;
  READ 0x400d7bf6 to 0x400d7c0d). Loop:
  1. if any of three "busy" flags is set (0x400d25e4; calibration or
     update services, not resolved individually) skip to step 6, which
     then uses the previously remembered tick count
  2. remember the tick count
  3. log the current date/time from the time sensor
  4. call the device's `updateStatus` (0x400dffac)
  5. fetch the status and hand it to the BLE status service
     (0x400e297c)
  6. `vTaskDelayUntil(start, 5000)`: the loop period is **5000 ms**
     measured from the start of the iteration (READ 0x400d28e1 to
     0x400d28ec)
- "light status" task: every 1000 ms, see B.6.

### E.2 Device updateStatus (0x400dffac)

- If the stored garden series is 1 or 2, log "Skipping sensor update!"
  and do nothing else (READ 0x400dffaf to 0x400dffbb). The value comes
  from the preference key pointer at offset +52 of the preference
  service; the six sensor-type keys sit at +56 to +76 in string-table
  order (READ 0x400df3a3 to 0x400df412), so +52 is the key before
  them, `grdnsrs` (INFERRED).
- Otherwise call, in order: updateWaterLevel, updateAirTemperature
  (0x400dfdfc), updateAirHumidity (0x400dfe74), updateWaterTemperature,
  updateTds.
- updateAirTemperature / updateAirHumidity (identical structure, READ
  0x400dfdfc to 0x400dfe71 and 0x400dfe74 to 0x400dfee9):
  1. v = sensor getter
  2. if `hasError` (wrapper byte +8) is non-zero: log "Error while
     reading air temperature!" / "... rel. humidity!", set the device's
     "sensors need re-init" flag (device byte +4), return. **The status
     field is not changed.**
  3. else if the re-init flag is set: call `initSensors`, return. The
     value just read is discarded and the status field is not changed.
  4. else store v into status field 1 (temperature) or 2 (humidity) and
     log "New air temperature" / "New rel. humidity: %.2f%%".
- The status structure (six floats) is zero-filled when created (READ
  0x400e05cd to 0x400e05da).

Reported value on failure is therefore **the last good value, or 0.0 if
there never was one**. -1.0 never reaches the status.

### E.3 Re-initialisation

`initSensors` runs at boot and whenever a later update function finds
the re-init flag set by an earlier one (updateWaterLevel, both air
functions and updateWaterTemperature contain the check; READ
0x400dfdbc, 0x400dfe34, 0x400dfeac, 0x400dfefc). It clears the flag at
its end. With a permanently failing air sensor this repeats every 5 s
cycle: both air updates fail, updateWaterTemperature then triggers a
re-init of the water level sensor, the air sensor and the RTC.

### E.4 Air sensor type None

There is no "None" air sensor class. The factory (0x400e45f4) creates
the WSEN-HIDS wrapper when configuration byte 1 equals 2 and the
**ENS210 wrapper for every other value, including 0** (READ 0x400e4604
to 0x400e4645). With type 0 and no ENS210 fitted the ENS210 init fails,
both air fields stay 0.0, and the re-init cycle of E.3 runs every 5 s.

### E.5 Bus traffic per 5 s cycle with WSEN-HIDS (INFERRED from the above)

1 RTC time read (plus 1 per second from the light task), 9 single
register reads for temperature, 8 for humidity. With the sensor bar
unplugged each of these 17 reads blocks for about 1 s in the retry
loop of D.1 (plus the device id read in every re-init), so a cycle
then takes roughly 18 s instead of 5 s and the light task waits for the
bus semaphore meanwhile.

---

## Not determined

1. Whether the firmware sets the ESP32 system clock anywhere else
   (only the 400f write path and the RTC wrapper were read).
2. Whether writing RTCWKDAY back unchanged really clears PWRFAIL on the
   chip; the firmware does exactly that and nothing more.
3. Numerical check against the device anchors (about 19.5 deg C,
   58 %RH): needs the calibration registers 0x30 to 0x3F of the real
   sensor. Note the integer truncation of T0/T1 and H0/H1 in D.3/D.4.
4. Which services own the three "busy" flags that pause the status and
   light tasks (0x400d25e4).
5. Behaviour of the water level factory for type None, which decides
   whether `Wire.begin` is ever called when the air sensor is not
   WSEN-HIDS.
6. Whether the three sensor wrappers really share one semaphore
   instance (the creation site was not traced).
7. The HAL's exact pull-up configuration and any direct GPIO register
   access outside the Arduino pin functions.
8. The assumed ROM and IRAM function names in the table at the top.
