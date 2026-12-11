#include "sensors.h"

#include <Wire.h>

namespace sensors {

namespace {

const int kSda = 21;
const int kScl = 22;
const uint32_t kBusHz = 100000;
const int kTdsPin = 39;

SemaphoreHandle_t bus;

struct BusLock {
  BusLock() { xSemaphoreTake(bus, portMAX_DELAY); }
  ~BusLock() { xSemaphoreGive(bus); }
};

// Requests can arrive over Bluetooth before begin() has run.
bool started() { return bus != nullptr; }

uint8_t timeType = 1;
uint8_t airType = 2;

// --- plain 8-bit register devices (clock, air sensors) ---------------------

// Without a stop the bus driver only queues the bytes and answers
// "continue" (7); they go out with the read that follows.
bool sent(uint8_t result, bool stop) { return result == 0 || (!stop && result == 7); }

bool readRegisters(uint8_t address, uint8_t reg, uint8_t *out, size_t count, bool stop = true) {
  Wire.beginTransmission(address);
  Wire.write(reg);
  if (!sent(Wire.endTransmission(stop), stop)) return false;
  if (Wire.requestFrom(address, uint8_t(count)) != count) return false;
  for (size_t i = 0; i < count; i++) out[i] = Wire.read();
  return true;
}

bool writeRegister(uint8_t address, uint8_t reg, uint8_t value) {
  Wire.beginTransmission(address);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission() == 0;
}

// ===========================================================================
// MCP7940 clock
// ===========================================================================

const uint8_t kClock = 0x6F;
const uint32_t kEpoch2000 = 946684800;
const uint8_t kMonthDays[12] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};

bool clockReady = false;

uint8_t clockRead(uint8_t reg) {
  uint8_t value = 0;
  readRegisters(kClock, reg, &value, 1);
  return value;
}

void clockSetBit(uint8_t reg, uint8_t bit, bool on) {
  uint8_t value = clockRead(reg);
  value = on ? (value | (1 << bit)) : (value & ~(1 << bit));
  writeRegister(kClock, reg, value);
}

bool clockBit(uint8_t reg, uint8_t bit) { return clockRead(reg) & (1 << bit); }

uint8_t fromBcd(uint8_t v) { return (v >> 4) * 10 + (v & 0x0F); }
uint8_t toBcd(uint8_t v) { return ((v / 10) << 4) + (v % 10); }

// Sets or clears the oscillator start bit and waits for the chip to follow.
bool oscillator(bool run) {
  clockSetBit(0x00, 7, run);
  for (int i = 0; i < 255; i++) {
    if (clockBit(0x03, 5) == run) return true;
    delay(1);
  }
  return false;
}

// ===========================================================================
// WSEN-HIDS air sensor
// ===========================================================================

const uint8_t kHids = 0x5F;

bool airError = true;

bool hidsRead(uint8_t reg, uint8_t &value) { return readRegisters(kHids, reg, &value, 1); }

bool hidsInit() {
  uint8_t id = 0;
  if (!hidsRead(0x0F, id) || id != 0xBC) return false;
  uint8_t control = 0;
  // Block data update, one measurement per second, active mode.
  if (!hidsRead(0x20, control) || !writeRegister(kHids, 0x20, control | 0x04)) return false;
  if (!hidsRead(0x20, control) || !writeRegister(kHids, 0x20, (control & ~0x03) | 0x01)) return false;
  if (!hidsRead(0x20, control) || !writeRegister(kHids, 0x20, control | 0x80)) return false;
  return true;
}

bool hidsWord(uint8_t highReg, uint8_t lowReg, int16_t &value) {
  uint8_t high = 0, low = 0;
  if (!hidsRead(highReg, high) || !hidsRead(lowReg, low)) return false;
  value = int16_t(uint16_t(high) << 8 | low);
  return true;
}

float hidsTemperature() {
  uint8_t msb = 0, t0Low = 0, t1Low = 0;
  int16_t t0Out = 0, t1Out = 0, tOut = 0;
  if (!hidsRead(0x35, msb) || !hidsRead(0x32, t0Low) || !hidsRead(0x33, t1Low) ||
      !hidsWord(0x3D, 0x3C, t0Out) || !hidsWord(0x3F, 0x3E, t1Out) ||
      !hidsWord(0x2B, 0x2A, tOut)) {
    return NAN;
  }
  // The chip stores degrees times eight; the fraction is dropped.
  int t0 = (((msb & 0x03) << 8) | t0Low) >> 3;
  int t1 = (((msb & 0x0C) << 6) | t1Low) >> 3;
  return float(tOut - t0Out) * float(t1 - t0) / float(t1Out - t0Out) + float(t0);
}

float hidsHumidity() {
  int16_t hOut = 0, h0Out = 0, h1Out = 0;
  uint8_t h0 = 0, h1 = 0;
  if (!hidsWord(0x29, 0x28, hOut) || !hidsRead(0x30, h0) || !hidsRead(0x31, h1) ||
      !hidsWord(0x37, 0x36, h0Out) || !hidsWord(0x3B, 0x3A, h1Out)) {
    return NAN;
  }
  int rh0 = h0 >> 1;
  int rh1 = h1 >> 1;
  return float(rh1 - rh0) * float(hOut - h0Out) / float(h1Out - h0Out) + float(rh0);
}

// ===========================================================================
// ENS210 air sensor
// ===========================================================================

const uint8_t kEns = 0x43;

bool ensInit() {
  if (!writeRegister(kEns, 0x10, 0x80)) {
    delay(2);
    if (!writeRegister(kEns, 0x10, 0x80)) return false;
  }
  delay(2);
  if (!writeRegister(kEns, 0x10, 0x00)) return false;
  delay(2);
  uint8_t id[2] = {0, 0};
  bool ok = readRegisters(kEns, 0x00, id, 2, false);
  writeRegister(kEns, 0x10, 0x01);
  delay(2);
  return ok && (id[0] | id[1] << 8) == 0x0210;
}

uint32_t ensCrc7(uint32_t payload) {
  uint32_t value = (payload << 7) | 0x7F;
  uint32_t polynomial = 0x890000;
  for (uint32_t bit = 0x800000; bit & 0xFFFF80; bit >>= 1, polynomial >>= 1) {
    if (value & bit) value ^= polynomial;
  }
  return value;
}

// One 24-bit result: 16 data bits, a valid bit and a 7-bit checksum.
bool ensValue(uint32_t raw, uint32_t &data) {
  data = raw & 0xFFFF;
  bool valid = raw & 0x10000;
  uint32_t crc = (raw >> 17) & 0x7F;
  return ensCrc7(raw & 0x1FFFF) == crc && valid;
}

// Runs one measurement of both values.
bool ensMeasure(uint32_t &temperature, uint32_t &humidity, bool &temperatureOk, bool &humidityOk) {
  temperatureOk = humidityOk = false;
  Wire.beginTransmission(kEns);
  Wire.write(0x21);
  Wire.write(0x00);
  Wire.write(0x03);
  if (Wire.endTransmission() != 0) return false;
  delay(130);
  uint8_t b[6];
  if (!readRegisters(kEns, 0x30, b, 6, false)) return false;
  temperatureOk = ensValue(b[0] | b[1] << 8 | uint32_t(b[2]) << 16, temperature);
  humidityOk = ensValue(b[3] | b[4] << 8 | uint32_t(b[5]) << 16, humidity);
  return true;
}

// ===========================================================================
// VL6180X water level
// ===========================================================================

const uint8_t kRange = 0x29;
const float kFullDistanceCm = 3.8f;
const float kUsableHeightCm = 12.6f;

bool rangeError = true;

bool rangeWrite(uint16_t reg, uint8_t value) {
  Wire.beginTransmission(kRange);
  Wire.write(reg >> 8);
  Wire.write(reg & 0xFF);
  Wire.write(value);
  return Wire.endTransmission() == 0;
}

bool rangeWrite16(uint16_t reg, uint16_t value) {
  Wire.beginTransmission(kRange);
  Wire.write(reg >> 8);
  Wire.write(reg & 0xFF);
  Wire.write(value >> 8);
  Wire.write(value & 0xFF);
  return Wire.endTransmission() == 0;
}

bool rangeRead(uint16_t reg, uint8_t &value) {
  Wire.beginTransmission(kRange);
  Wire.write(reg >> 8);
  Wire.write(reg & 0xFF);
  if (!sent(Wire.endTransmission(false), false)) return false;
  if (Wire.requestFrom(kRange, uint8_t(1)) != 1) return false;
  value = Wire.read();
  return true;
}

struct RegisterValue {
  uint16_t reg;
  uint8_t value;
};

// The manufacturer's mandatory settings, then the usual defaults.
const RegisterValue kRangeSetup[] = {
    {0x0207, 0x01}, {0x0208, 0x01}, {0x0096, 0x00}, {0x0097, 0xFD}, {0x00E3, 0x00},
    {0x00E4, 0x04}, {0x00E5, 0x02}, {0x00E6, 0x01}, {0x00E7, 0x03}, {0x00F5, 0x02},
    {0x00D9, 0x05}, {0x00DB, 0xCE}, {0x00DC, 0x03}, {0x00DD, 0xF8}, {0x009F, 0x00},
    {0x00A3, 0x3C}, {0x00B7, 0x00}, {0x00BB, 0x3C}, {0x00B2, 0x09}, {0x00CA, 0x09},
    {0x0198, 0x01}, {0x01B0, 0x17}, {0x01AD, 0x00}, {0x00FF, 0x05}, {0x0100, 0x05},
    {0x0199, 0x05}, {0x01A6, 0x1B}, {0x01AC, 0x3E}, {0x01A7, 0x1F}, {0x0030, 0x00},
    {0x0011, 0x10}, {0x010A, 0x30}, {0x003F, 0x46}, {0x0031, 0xFF}, {0x0040, 0x63},
    {0x002E, 0x01}, {0x001B, 0x09}, {0x003E, 0x0A}, {0x0014, 0x00}, {0x001C, 0x32},
    {0x002D, 0x11},
};
const RegisterValue kRangeSetupTail[] = {{0x010A, 0x30}, {0x003F, 0x40}, {0x0120, 0x01}};

}  // namespace

void begin(uint8_t timeSensorType, uint8_t airSensorType) {
  timeType = timeSensorType;
  airType = airSensorType;
  bus = xSemaphoreCreateMutex();
  Wire.begin(kSda, kScl, kBusHz);
  pinMode(kTdsPin, INPUT);
}

// --- clock -----------------------------------------------------------------

void clockInit() {
  if (timeType == 0) return;
  BusLock lock;
  Wire.setClock(kBusHz);
  Wire.beginTransmission(kClock);
  if (Wire.endTransmission() != 0) {
    log_e("clock chip does not answer");
    return;
  }
  clockSetBit(0x02, 6, false);  // 24-hour mode
  clockSetBit(0x07, 7, true);
  oscillator(true);
  // The vendor firmware retries this forever; a dead crystal must not hold
  // the bus for good.
  for (int attempt = 0; attempt < 5 && !clockBit(0x00, 7); attempt++) {
    log_w("clock stopped, starting it");
    oscillator(false);
    if (!oscillator(true)) delay(100);
  }
  if (clockBit(0x03, 4)) {
    log_w("clock ran on its backup supply");
    writeRegister(kClock, 0x03, clockRead(0x03));
  }
  clockSetBit(0x03, 3, true);  // keep time on the backup supply
  if (!clockBit(0x03, 3)) log_e("clock refuses the backup supply");
  clockSetBit(0x0D, 3, false);
  clockSetBit(0x14, 3, false);
  clockSetBit(0x07, 6, false);
  if ((clockRead(0x07) & 0x70) == 0) clockSetBit(0x07, 7, false);
  clockReady = true;
}

uint32_t clockNow() {
  if (timeType == 0 || !clockReady) return 0;
  uint8_t b[7];
  {
    BusLock lock;
    if (!readRegisters(kClock, 0x00, b, 7)) return 0;
  }
  uint32_t second = fromBcd(b[0] & 0x7F);
  uint32_t minute = fromBcd(b[1] & 0x7F);
  uint32_t hour = fromBcd(b[2] & 0x3F);
  uint32_t day = fromBcd(b[4] & 0x3F);
  uint32_t month = fromBcd(b[5] & 0x1F);
  uint32_t year = fromBcd(b[6]);  // since 2000
  if (month < 1 || month > 12 || day < 1) return 0;

  uint32_t days = day - 1;
  for (uint32_t m = 1; m < month; m++) days += kMonthDays[m - 1];
  if (month > 2 && year % 4 == 0) days += 1;
  days += 365 * year + (year + 3) / 4;
  return ((days * 24 + hour) * 60 + minute) * 60 + second + kEpoch2000;
}

void clockSet(uint32_t unixSeconds) {
  if (!started() || timeType == 0 || !clockReady) {
    log_e("no clock to set");
    return;
  }
  log_i("clock set to %u", unixSeconds);
  uint32_t t = unixSeconds > kEpoch2000 ? unixSeconds - kEpoch2000 : 0;
  uint8_t second = t % 60;
  uint8_t minute = (t / 60) % 60;
  uint8_t hour = (t / 3600) % 24;
  uint32_t days = t / 86400;
  uint8_t weekday = (days + 6) % 7;
  if (weekday == 0) weekday = 7;

  uint8_t year = 0;
  while (days >= 365u + (year % 4 == 0 ? 1 : 0)) {
    days -= 365 + (year % 4 == 0 ? 1 : 0);
    year++;
  }
  uint8_t month = 1;
  for (;; month++) {
    uint8_t length = kMonthDays[month - 1] + (month == 2 && year % 4 == 0 ? 1 : 0);
    if (days < length) break;
    days -= length;
  }

  BusLock lock;
  oscillator(false);
  writeRegister(kClock, 0x00, toBcd(second));
  writeRegister(kClock, 0x01, toBcd(minute));
  writeRegister(kClock, 0x02, toBcd(hour));
  writeRegister(kClock, 0x03, (clockRead(0x03) & 0xF8) | weekday);
  writeRegister(kClock, 0x04, toBcd(days + 1));
  writeRegister(kClock, 0x05, toBcd(month));
  writeRegister(kClock, 0x06, toBcd(year));
  oscillator(true);
}

// --- air -------------------------------------------------------------------

void airInit() {
  BusLock lock;
  bool ok = airType == 2 ? hidsInit() : ensInit();
  airError = !ok;
  if (!ok) log_e("air sensor does not answer");
}

bool airHasError() { return airError; }

float airTemperature() {
  BusLock lock;
  if (airType == 2) {
    float value = hidsTemperature();
    if (isnan(value)) {
      airError = true;
      return -1.0f;
    }
    return value;
  }
  if (airError) return -1.0f;
  uint32_t t = 0, h = 0;
  bool tOk = false, hOk = false;
  if (!ensMeasure(t, h, tOk, hOk) || !tOk) {
    airError = true;
    return -1.0f;
  }
  // Raw value is in 1/64 kelvin; the result has tenths of a degree.
  int tenths = (int(t) * 10 + 32) / 64;
  return float(tenths - 2731) / 10.0f;
}

float airHumidity() {
  BusLock lock;
  if (airType == 2) {
    float value = hidsHumidity();
    if (isnan(value)) {
      airError = true;
      return -1.0f;
    }
    return value;
  }
  if (airError) return -1.0f;
  uint32_t t = 0, h = 0;
  bool tOk = false, hOk = false;
  if (!ensMeasure(t, h, tOk, hOk) || !hOk) {
    airError = true;
    return -1.0f;
  }
  return float((h + 256) / 512);  // whole percent
}

// --- water level -----------------------------------------------------------

void waterLevelInit(int8_t offsetMillimetres) {
  BusLock lock;
  rangeError = false;
  uint8_t fresh = 0;
  if (!rangeRead(0x0016, fresh) || fresh != 1) {
    log_e("water level sensor does not answer");
    rangeError = true;
    return;
  }
  for (const auto &entry : kRangeSetup) rangeWrite(entry.reg, entry.value);
  rangeWrite16(0x0022, 0x007B);
  rangeWrite16(0x0040, 0x0064);
  for (const auto &entry : kRangeSetupTail) rangeWrite(entry.reg, entry.value);
  rangeWrite(0x0015, 0x07);
  // The offset lives in the sensor, not in our arithmetic.
  rangeWrite(0x0024, uint8_t(offsetMillimetres));
}

bool waterLevelHasError() { return rangeError; }

float waterLevelPercent() {
  BusLock lock;
  uint8_t range = 0, status = 0;
  bool ok = rangeWrite(0x0018, 0x01);
  delay(10);
  ok = rangeWrite(0x0015, 0x07) && ok;
  ok = rangeRead(0x0062, range) && ok;
  ok = rangeRead(0x004D, status) && ok;
  if (!ok || (status >> 4) != 0) {
    log_e("Water level sensor reports error %u, needs reinit", ok ? status >> 4 : 255);
    rangeError = true;
  }
  float distanceCm = float(range) / 10.0f;
  return ((kUsableHeightCm + kFullDistanceCm) - distanceCm) / kUsableHeightCm * 100.0f;
}

float waterLevelCalibrate() {
  if (!started()) return 0;
  BusLock lock;
  rangeWrite(0x0015, 0x07);
  rangeWrite(0x0024, 0x00);
  float sum = 0;
  for (int i = 0; i < 10; i++) {
    uint8_t range = 0;
    rangeWrite(0x0015, 0x01);
    rangeWrite(0x0018, 0x01);
    // The vendor firmware reads at once and so averages nine fresh readings
    // and one stale one. Wait for this reading instead.
    delay(60);
    rangeRead(0x0062, range);
    rangeWrite(0x0015, 0x01);
    sum += float(range);
    if (i < 9) delay(100);
  }
  return 38.0f - sum / 10.0f;
}

// --- nutrients -------------------------------------------------------------

float tdsRaw(float airTemperature) {
  float voltage = float(analogRead(kTdsPin)) * 3.3f / 4096.0f;
  // The probe sits in water that follows the room slowly: the firmware
  // assumes the mean of the air temperature and 22 degrees.
  float t = (airTemperature + 22.0f) * 0.5f;
  float coefficient = (t - 25.0f) * 0.02f + 1.0f;
  float v = voltage / coefficient;
  return ((v * 133.42f) * v) * v - ((v * 255.86f) * v) + v * 857.39f;
}

float tdsCalibrate(float airTemperature, float desired) {
  float sum = 0;
  for (int i = 0; i < 10; i++) {
    sum += tdsRaw(airTemperature);
    delay(100);
  }
  return desired / (sum / 10.0f);
}

}  // namespace sensors
