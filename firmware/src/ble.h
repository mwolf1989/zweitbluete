// The smartGarten Bluetooth service, byte-compatible with vendor firmware
// 1.10.0 (docs/protocol.md), plus one maintenance characteristic of our own.
#pragma once

#include "garden.h"

namespace ble {

void begin();

// Publishes the sensor values in 4002.
void publishStatus(const garden::Status &status);

// True while an update or a calibration needs the sensors left alone.
bool busy();

}  // namespace ble
