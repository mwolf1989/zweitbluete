#include "garden.h"

#include <time.h>

#include <cmath>

#include "sensors.h"
#include "settings.h"

namespace garden {

namespace {

const int kLightPin = 19;
const int kLightChannel = 0;
const double kLightHz = 65000;
const int kLightBits = 8;
const uint32_t kLongestSnoozeSeconds = 24 * 3600;

Status current;
SemaphoreHandle_t statusLock;
std::function<void(const Status &)> statusCallback;
std::function<bool()> isBusy;

// Set when a sensor reported an error; the next sensor step starts them all
// again, as the vendor firmware does.
bool needReinit = false;
volatile bool sensorsStarted = false;
float factoryFactor = 0;
float userFactor = 0;

void initSensors() {
  log_i("starting sensors");
  sensors::waterLevelInit(settings::fillLevelOffset());
  sensors::airInit();
  sensors::clockInit();
  needReinit = false;
  log_i("sensors started");
}

// Stores `value` unless the sensor failed or a restart of the sensors is due.
void take(float value, bool sensorError, float &field, const char *name) {
  if (sensorError) {
    log_e("no reading for %s", name);
    needReinit = true;
  } else if (needReinit) {
    initSensors();
  } else {
    field = value;
    log_i("%s %.2f", name, value);
  }
}

void updateStatus() {
  // The models without sensor bar never read sensors.
  uint8_t series = settings::gardenSeries();
  if (series == 1 || series == 2) {
    log_i("series without sensor bar, not reading sensors");
    return;
  }
  Status next = status();

  float level = sensors::waterLevelPercent();
  take(level, sensors::waterLevelHasError(), next.waterLevel, "water level");
  float temperature = sensors::airTemperature();
  take(temperature, sensors::airHasError(), next.airTemperature, "air temperature");
  float humidity = sensors::airHumidity();
  take(humidity, sensors::airHasError(), next.airHumidity, "rel. humidity");

  if (needReinit) initSensors();

  float raw = sensors::tdsRaw(next.airTemperature);
  next.factoryTds = raw * factoryFactor;
  next.userTds = raw * userFactor;
  log_i("nutrients raw %.2f factory %.2f user %.2f", raw, next.factoryTds, next.userTds);

  xSemaphoreTake(statusLock, portMAX_DELAY);
  current = next;
  xSemaphoreGive(statusLock);
}

void statusTask(void *) {
  factoryFactor = settings::factoryTdsFactor();
  userFactor = settings::userTdsFactor();
  initSensors();
  sensorsStarted = true;

  TickType_t lastWake = xTaskGetTickCount();
  for (;;) {
    if (!isBusy()) {
      lastWake = xTaskGetTickCount();
      updateStatus();
      statusCallback(status());
    }
    vTaskDelayUntil(&lastWake, pdMS_TO_TICKS(5000));
  }
}

void setLight(uint8_t duty) {
  if (ledcRead(kLightChannel) != duty) {
    log_i("Light duty %u", duty);
    ledcWrite(kLightChannel, duty);
  }
}

void checkLight() {
  LightPlan plan = settings::lightPlan();
  uint32_t now = sensors::clockNow();
  // A clock that does not answer says nothing about the plan: leave the light
  // as it is for a minute and keep trying to start the clock.
  static uint32_t silentSeconds = 0;
  if (now == 0 && sensors::hasClock()) {
    if (++silentSeconds % 10 == 0) sensors::clockInit();
    if (silentSeconds <= 60) return;
  } else {
    silentSeconds = 0;
  }
  // The apps pause for 30 minutes. A pause that ends much later is an old one
  // seen by a clock that fell back.
  if (now < plan.snoozeUntil && plan.snoozeUntil - now <= kLongestSnoozeSeconds) {
    setLight(0);
    return;
  }
  time_t seconds = now;
  struct tm parts;
  gmtime_r(&seconds, &parts);
  // Whole minutes only, so the last minute of the plan is still lit.
  int32_t nowS = parts.tm_hour * 3600 + parts.tm_min * 60;
  int32_t startS = plan.hour * 3600 + plan.minute * 60;
  int32_t endS = (startS + int32_t(plan.durationMinutes) * 60) % 86400;
  bool on = endS - startS >= 1 ? (nowS >= startS && nowS <= endS)
                               : (nowS >= startS || nowS <= endS);  // past midnight
  setLight(on ? plan.intensity : 0);
}

void lightTask(void *) {
  // The clock is started by the sensor task; do not judge the plan by a
  // clock that reads zero.
  for (int i = 0; i < 100 && !sensorsStarted; i++) vTaskDelay(pdMS_TO_TICKS(100));
  for (;;) {
    if (!isBusy()) checkLight();
    vTaskDelay(pdMS_TO_TICKS(1000));
  }
}

// One calibration at a time is handed to a short-lived task.
void jobTask(void *argument) {
  auto *work = static_cast<std::function<void()> *>(argument);
  (*work)();
  delete work;
  vTaskDelete(nullptr);
}

void run(const char *name, std::function<void()> work) {
  auto *job = new std::function<void()>(std::move(work));
  if (xTaskCreatePinnedToCore(jobTask, name, 4096, job, 1, nullptr, 1) != pdPASS) {
    // No task, no calibration: run the tail so the caller is not left busy.
    (*job)();
    delete job;
  }
}

void calibrateTds(float desired, float &factor, void (*store)(float), std::function<void()> done) {
  log_i("nutrient calibration towards %f", desired);
  if (needReinit) initSensors();
  float measured = sensors::tdsCalibrate(status().airTemperature, desired);
  // A dry probe reads 0 and gives no usable factor. The protocol cannot report
  // that, so the old factor stays.
  if (std::isfinite(measured) && measured > 0) {
    factor = measured;
    store(factor);
    log_i("nutrient factor %f", factor);
  } else {
    log_e("nutrient calibration failed, keeping the old factor");
  }
  done();
}

}  // namespace

void beginLight() {
  ledcSetup(kLightChannel, kLightHz, kLightBits);
  ledcAttachPin(kLightPin, kLightChannel);
}

void start(std::function<void(const Status &)> onStatus, std::function<bool()> busy) {
  statusLock = xSemaphoreCreateMutex();
  statusCallback = std::move(onStatus);
  isBusy = std::move(busy);
  xTaskCreatePinnedToCore(statusTask, "update status", 8192, nullptr, 2, nullptr, 1);
  xTaskCreatePinnedToCore(lightTask, "light status", 4096, nullptr, 2, nullptr, 1);
}

Status status() {
  if (statusLock == nullptr) return Status();
  xSemaphoreTake(statusLock, portMAX_DELAY);
  Status copy = current;
  xSemaphoreGive(statusLock);
  return copy;
}

void calibrateFillLevel(std::function<void()> done) {
  run("fill calibration", [done]() {
    if (needReinit) initSensors();
    // Whatever the level is now becomes "full".
    int8_t offset = 0;
    if (sensors::waterLevelCalibrate(offset)) {
      settings::setFillLevelOffset(offset);
      log_i("water level offset %d mm", offset);
    } else {
      // The protocol cannot report a failure. The old offset stays, and
      // initSensors() below gives it back to the sensor.
      log_e("water level calibration failed, keeping the old offset");
    }
    initSensors();
    done();
  });
}

void calibrateFactoryTds(float desired, std::function<void()> done) {
  run("tds calibration", [desired, done]() {
    calibrateTds(desired, factoryFactor, settings::setFactoryTdsFactor, done);
  });
}

void calibrateUserTds(float desired, std::function<void()> done) {
  run("tds user calibration", [desired, done]() {
    calibrateTds(desired, userFactor, settings::setUserTdsFactor, done);
  });
}

void resetUserTds() {
  userFactor = 0;
  settings::setUserTdsFactor(0);
}

}  // namespace garden
