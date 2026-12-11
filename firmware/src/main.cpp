// Zweitbluete firmware for the simplePlant smartGarten.
//
// A replacement for the vendor firmware 1.10.0, written from a description
// of its behaviour (docs/protocol.md, docs/firmware/). It keeps the same
// Bluetooth service and the same stored settings, so the apps cannot tell
// the two apart and either firmware can be flashed over the other.
#include <Arduino.h>

#include "ble.h"
#include "failsafe.h"
#include "garden.h"
#include "sensors.h"
#include "settings.h"
#include "version.h"

void setup() {
  // Before anything else: the way back to the previous firmware.
  failsafe::begin();
  log_i("Zweitbluete firmware %s", ZB_BUILD_ID);

  settings::begin();
  garden::beginLight();

  // Bluetooth and with it the update service come up before any sensor is
  // touched, so that a problem with the sensor bar cannot lock us out.
  ble::begin();

  SensorConfig config = settings::sensorConfig();
  sensors::begin(config.timeSensor(), config.airSensor());
  garden::start(ble::publishStatus, ble::busy);
}

void loop() { delay(1000); }
