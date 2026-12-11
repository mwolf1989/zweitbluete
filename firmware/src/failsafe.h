// Way back to the previous firmware.
//
// A smartGarten has no accessible serial port, so a build that does not work
// must be able to leave on its own. Until a build has been confirmed over
// Bluetooth it counts its boots and runs a deadline; when either runs out it
// boots the other app slot, which still holds the firmware that was running
// before the update.
#pragma once

#include <Arduino.h>

namespace failsafe {

// Call first thing in setup(), before anything that could crash or hang.
void begin();

// A client has seen this build working. Stops the deadline for good.
void confirm();

bool confirmed();

// Seconds left until an unconfirmed build gives up, 0 once confirmed.
uint32_t secondsLeft();

// Boot the other app slot if it holds a valid image. Returns only on failure.
void bootOtherSlot(const char *reason);

}  // namespace failsafe
