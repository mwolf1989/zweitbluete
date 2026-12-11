// Persistent settings in the NVS namespace "prefs0", in the layout the vendor
// firmware uses (docs/firmware/settings.md), so either firmware can run on
// what the other one stored. Nothing is written at boot.
#pragma once

#include <Arduino.h>

struct GardenInfo {
  uint32_t start0 = 0;
  uint8_t type0 = 0;
  uint32_t start1 = 0;
  uint8_t type1 = 0;
};

struct LightPlan {
  uint8_t hour = 8;
  uint8_t minute = 0;
  uint16_t durationMinutes = 840;
  uint8_t intensity = 255;
  uint32_t snoozeUntil = 0;
};

// The nine bytes of characteristic 4016. Bytes 2, 7 and 8 are not stored.
struct SensorConfig {
  uint8_t bytes[9] = {1, 2, 0, 0, 1, 1, 1, 0, 0};
  uint8_t timeSensor() const { return bytes[0]; }
  uint8_t airSensor() const { return bytes[1]; }
};

namespace settings {

void begin();

GardenInfo gardenInfo();
void setGardenInfo(const GardenInfo &info);

LightPlan lightPlan();
void setLightPlan(const LightPlan &plan);

uint8_t gardenSeries();
void setGardenSeries(uint8_t series);

SensorConfig sensorConfig();
void setSensorConfig(const SensorConfig &config);

int8_t fillLevelOffset();
void setFillLevelOffset(int8_t millimetres);

float factoryTdsFactor();
void setFactoryTdsFactor(float factor);
float userTdsFactor();
void setUserTdsFactor(float factor);

}  // namespace settings
