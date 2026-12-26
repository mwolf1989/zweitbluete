// The sensor bar and the clock: MCP7940 real-time clock, ENS210 or WSEN-HIDS
// air sensor, VL6180X water level and the analog nutrient probe.
// Behaviour follows docs/firmware/i2c-clock-air.md and
// docs/firmware/water-level-and-nutrients.md.
#pragma once

#include <Arduino.h>

namespace sensors {

// Starts the I2C bus (SDA 21, SCL 22, 100 kHz) and the nutrient probe input.
void begin(uint8_t timeSensorType, uint8_t airSensorType);

// --- clock ---------------------------------------------------------------
void clockInit();
// Whether the sensor config names a clock at all.
bool hasClock();
// Unix seconds as stored in the chip, 0 when there is no working clock.
uint32_t clockNow();
void clockSet(uint32_t unixSeconds);

// --- air -----------------------------------------------------------------
void airInit();
bool airHasError();
float airTemperature();
float airHumidity();

// --- water level ---------------------------------------------------------
void waterLevelInit(int8_t offsetMillimetres);
bool waterLevelHasError();
// Percent of the usable height; not clamped.
float waterLevelPercent();
// Takes ten readings and finds the offset that makes the current level "full".
// False if the sensor failed or the offset is out of range. Leaves the sensor
// without offset until the next waterLevelInit().
bool waterLevelCalibrate(int8_t &offsetMillimetres);

// --- nutrients -----------------------------------------------------------
// Uncalibrated reading, compensated with the air temperature.
float tdsRaw(float airTemperature);
// Factor that turns the mean of ten readings into `desired`; not usable if the
// probe is dry.
float tdsCalibrate(float airTemperature, float desired);

}  // namespace sensors
