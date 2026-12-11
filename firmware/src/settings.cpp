#include "settings.h"

#include <Preferences.h>

namespace settings {

namespace {

Preferences prefs;
SemaphoreHandle_t lock;

// Values the tasks read every second are kept in memory.
LightPlan cachedPlan;
uint8_t cachedSeries = 0;

struct Guard {
  Guard() { xSemaphoreTake(lock, portMAX_DELAY); }
  ~Guard() { xSemaphoreGive(lock); }
};

// Index into the 4016 bytes for each stored sensor type.
const struct {
  const char *key;
  uint8_t index;
} kSensorKeys[] = {
    {"snsrtmecnfg", 0}, {"snsrairthcnfg", 1}, {"snsrwtrtempcnfg", 3},
    {"snsrtdscnfg", 4}, {"snsrwtrlvlcnfg", 5}, {"snsrlghtcnfg", 6},
};

}  // namespace

void begin() {
  lock = xSemaphoreCreateMutex();
  prefs.begin("prefs0", false);

  LightPlan defaults;
  cachedPlan.hour = prefs.getUChar("lightStsHr", defaults.hour);
  cachedPlan.minute = prefs.getUChar("lightStsMin", defaults.minute);
  cachedPlan.durationMinutes = prefs.getUShort("lightStsDrtn", defaults.durationMinutes);
  cachedPlan.intensity = prefs.getUChar("lightStsIntnsty", defaults.intensity);
  cachedPlan.snoozeUntil = prefs.getUInt("lightSnzIntnsty", defaults.snoozeUntil);
  cachedSeries = prefs.getUChar("grdnsrs", 0);
}

GardenInfo gardenInfo() {
  Guard guard;
  GardenInfo info;
  info.start0 = prefs.getUInt("infoS0", 0);
  info.type0 = prefs.getUChar("infoT0", 0);
  info.start1 = prefs.getUInt("infoS1", 0);
  info.type1 = prefs.getUChar("infoT1", 0);
  return info;
}

void setGardenInfo(const GardenInfo &info) {
  Guard guard;
  prefs.putUInt("infoS0", info.start0);
  prefs.putUChar("infoT0", info.type0);
  prefs.putUInt("infoS1", info.start1);
  prefs.putUChar("infoT1", info.type1);
}

LightPlan lightPlan() {
  Guard guard;
  return cachedPlan;
}

void setLightPlan(const LightPlan &plan) {
  Guard guard;
  cachedPlan = plan;
  prefs.putUChar("lightStsHr", plan.hour);
  prefs.putUChar("lightStsMin", plan.minute);
  prefs.putUShort("lightStsDrtn", plan.durationMinutes);
  prefs.putUChar("lightStsIntnsty", plan.intensity);
  prefs.putUInt("lightSnzIntnsty", plan.snoozeUntil);
}

uint8_t gardenSeries() {
  Guard guard;
  return cachedSeries;
}

void setGardenSeries(uint8_t series) {
  Guard guard;
  cachedSeries = series;
  prefs.putUChar("grdnsrs", series);
}

SensorConfig sensorConfig() {
  Guard guard;
  SensorConfig config;
  for (const auto &entry : kSensorKeys) {
    config.bytes[entry.index] = prefs.getUChar(entry.key, config.bytes[entry.index]);
  }
  return config;
}

void setSensorConfig(const SensorConfig &config) {
  Guard guard;
  for (const auto &entry : kSensorKeys) {
    prefs.putUChar(entry.key, config.bytes[entry.index]);
  }
}

int8_t fillLevelOffset() {
  Guard guard;
  return prefs.getChar("fillLvlClbrtn", 0);
}

void setFillLevelOffset(int8_t millimetres) {
  Guard guard;
  prefs.putChar("fillLvlClbrtn", millimetres);
}

float factoryTdsFactor() {
  Guard guard;
  return prefs.getFloat("tdsClbrtn", 0.0f);
}

void setFactoryTdsFactor(float factor) {
  Guard guard;
  prefs.putFloat("tdsClbrtn", factor);
}

float userTdsFactor() {
  Guard guard;
  return prefs.getFloat("tdsUsrClbrtn", 0.0f);
}

void setUserTdsFactor(float factor) {
  Guard guard;
  prefs.putFloat("tdsUsrClbrtn", factor);
}

}  // namespace settings
