#include "failsafe.h"

#include <esp_ota_ops.h>
#include <esp_partition.h>
#include <esp_system.h>
#include <esp_timer.h>
#include <nvs.h>

#include "version.h"

namespace failsafe {

namespace {

// Our own namespace. The vendor firmware keeps everything in "prefs0" and
// never looks here.
const char *const kNamespace = "zweitbluete";
const char *const kConfirmedKey = "confirmed";  // build id that was confirmed
const char *const kEarlierKey = "confirmed2";   // the one confirmed before it
const char *const kPendingKey = "pending";      // build id the boot count is for
const char *const kBootsKey = "boots";          // boots of that build, unconfirmed

const uint8_t kMaxUnconfirmedBoots = 4;
const uint32_t kDeadlineSeconds = 15 * 60;
// A confirmed build still leaves after this many crashes in a row.
const uint8_t kMaxCrashesInARow = 6;
// Running this long ends a row of crashes.
const uint64_t kHealthyMicros = 10ull * 60 * 1000000;

bool isConfirmed = false;
int64_t deadlineMicros = 0;

// Survives a crash or watchdog reset, not a power cycle.
RTC_NOINIT_ATTR uint32_t crashMagic;
RTC_NOINIT_ATTR uint32_t crashCount;
const uint32_t kCrashMagic = 0x5a42464c;

bool crashed() {
  switch (esp_reset_reason()) {
    case ESP_RST_PANIC:
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT:
      return true;
    default:
      return false;
  }
}

// Watches the deadline from the other processor core, away from the tasks
// that talk to sensors, so that a stuck sensor task cannot hold it up.
void watchTask(void *) {
  while (!isConfirmed) {
    if (esp_timer_get_time() >= deadlineMicros) {
      bootOtherSlot("nobody confirmed this build in time");
      // Still here: nothing valid to return to right now. Ask again later.
      vTaskDelay(pdMS_TO_TICKS(60000));
    }
    vTaskDelay(pdMS_TO_TICKS(1000));
  }
  vTaskDelete(nullptr);
}

void forgetCrashesWhenHealthy() {
  esp_timer_create_args_t args = {};
  args.callback = [](void *) { crashCount = 0; };
  args.name = "healthy";
  esp_timer_handle_t timer;
  if (esp_timer_create(&args, &timer) == ESP_OK) esp_timer_start_once(timer, kHealthyMicros);
}

bool holdsThisBuild(nvs_handle handle, const char *key) {
  char stored[40] = "";
  size_t length = sizeof(stored);
  return nvs_get_str(handle, key, stored, &length) == ESP_OK && strcmp(stored, ZB_BUILD_ID) == 0;
}

// So that the same build starts with a fresh count if it is flashed again.
void forgetBoots() {
  nvs_handle handle;
  if (nvs_open(kNamespace, NVS_READWRITE, &handle) != ESP_OK) return;
  nvs_erase_key(handle, kBootsKey);
  nvs_commit(handle);
  nvs_close(handle);
}

}  // namespace

void bootOtherSlot(const char *reason) {
  const esp_partition_t *running = esp_ota_get_running_partition();
  // The update slots first: that is where the previous firmware is. A
  // factory partition, if the device has one, comes second.
  for (bool wantOta : {true, false}) {
    esp_partition_iterator_t it =
        esp_partition_find(ESP_PARTITION_TYPE_APP, ESP_PARTITION_SUBTYPE_ANY, nullptr);
    for (; it != nullptr; it = esp_partition_next(it)) {
      const esp_partition_t *candidate = esp_partition_get(it);
      bool isOta = candidate->subtype >= ESP_PARTITION_SUBTYPE_APP_OTA_MIN &&
                   candidate->subtype < ESP_PARTITION_SUBTYPE_APP_OTA_MAX;
      if (candidate == running || isOta != wantOta) continue;
      // Verifies the image before it changes anything.
      if (esp_ota_set_boot_partition(candidate) == ESP_OK) {
        log_e("leaving for slot %s: %s", candidate->label, reason);
        forgetBoots();
        delay(200);
        esp_restart();
      }
    }
  }
  log_e("no other valid firmware to return to (%s)", reason);
}

void begin() {
  if (crashMagic != kCrashMagic) {
    crashMagic = kCrashMagic;
    crashCount = 0;
  }
  crashCount = crashed() ? crashCount + 1 : 0;
  forgetCrashesWhenHealthy();

  nvs_handle handle;
  if (nvs_open(kNamespace, NVS_READWRITE, &handle) != ESP_OK) {
    // Without storage we cannot count boots. Stay unconfirmed and rely on
    // the deadline alone.
    log_e("no storage for the failsafe");
  } else {
    // Both slots can hold a confirmed build. Falling back to the older one must
    // not start its trial again.
    if (holdsThisBuild(handle, kConfirmedKey) || holdsThisBuild(handle, kEarlierKey)) {
      isConfirmed = true;
    } else {
      // The count belongs to one build; a different one starts at zero.
      uint8_t boots = 0;
      if (holdsThisBuild(handle, kPendingKey)) {
        nvs_get_u8(handle, kBootsKey, &boots);
      } else {
        nvs_set_str(handle, kPendingKey, ZB_BUILD_ID);
      }
      boots++;
      nvs_set_u8(handle, kBootsKey, boots);
      nvs_commit(handle);
      log_w("unconfirmed build, boot %u of %u", boots, kMaxUnconfirmedBoots);
      if (boots > kMaxUnconfirmedBoots) {
        nvs_close(handle);
        bootOtherSlot("too many boots without confirmation");
        return;
      }
    }
    nvs_close(handle);
  }

  if (isConfirmed) {
    if (crashCount >= kMaxCrashesInARow) bootOtherSlot("crash loop");
    return;
  }

  deadlineMicros = esp_timer_get_time() + int64_t(kDeadlineSeconds) * 1000000;
  xTaskCreatePinnedToCore(watchTask, "failsafe", 8192, nullptr, 10, nullptr, 0);
}

void confirm() {
  if (isConfirmed) return;
  nvs_handle handle;
  if (nvs_open(kNamespace, NVS_READWRITE, &handle) != ESP_OK) return;
  char earlier[40] = "";
  size_t length = sizeof(earlier);
  if (nvs_get_str(handle, kConfirmedKey, earlier, &length) == ESP_OK) {
    nvs_set_str(handle, kEarlierKey, earlier);
  }
  if (nvs_set_str(handle, kConfirmedKey, ZB_BUILD_ID) == ESP_OK) {
    nvs_erase_key(handle, kBootsKey);
    if (nvs_commit(handle) == ESP_OK) isConfirmed = true;
  }
  nvs_close(handle);
}

bool confirmed() { return isConfirmed; }

uint32_t secondsLeft() {
  if (isConfirmed) return 0;
  int64_t left = deadlineMicros - esp_timer_get_time();
  return left > 0 ? uint32_t(left / 1000000) : 0;
}

}  // namespace failsafe
