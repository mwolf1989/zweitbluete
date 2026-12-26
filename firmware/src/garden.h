// What the garden does on its own: read the sensors every five seconds,
// switch the light by the clock every second, run calibrations on request.
#pragma once

#include <Arduino.h>
#include <functional>

namespace garden {

// The six values of characteristic 4002, in order.
struct Status {
  float waterLevel = 0;
  float airTemperature = 0;
  float airHumidity = 0;
  float waterTemperature = 0;  // no such sensor exists
  float factoryTds = 0;
  float userTds = 0;
};

// Sets up the light output. The light stays dark until the first check.
void beginLight();

// Starts the sensor and light tasks. `onStatus` runs after every sensor pass,
// `busy` pauses both tasks while it returns true (update or calibration).
void start(std::function<void(const Status &)> onStatus, std::function<bool()> busy);

Status status();

// Calibrations run in their own task and call `done` when finished.
void calibrateFillLevel(std::function<void()> done);
void calibrateFactoryTds(float desired, std::function<void()> done);
void calibrateUserTds(float desired, std::function<void()> done);
void resetUserTds();

}  // namespace garden
