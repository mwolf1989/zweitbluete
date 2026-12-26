#include "ble.h"

#include <BLE2902.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <Update.h>
#include <esp_flash_encrypt.h>
#include <esp_ota_ops.h>
#include <esp_partition.h>
#include <esp_secure_boot.h>
#include <new>

#include "failsafe.h"
#include "sensors.h"
#include "settings.h"
#include "version.h"

namespace ble {

namespace {

const char *const kService = "71d7fe50-a841-4c27-9a80-5307bee17c2a";
#define GARDEN_UUID(id) "b954" id "-3156-4921-a5c3-ed399d9b4433"

const uint32_t kRead = BLECharacteristic::PROPERTY_READ;
const uint32_t kWrite = BLECharacteristic::PROPERTY_WRITE;
const uint32_t kNotify = BLECharacteristic::PROPERTY_NOTIFY;
const uint32_t kWriteNoResponse = BLECharacteristic::PROPERTY_WRITE_NR;

// In the order of their handles on a vendor device. The BLE library hands
// out handles by object address, so the objects are built in one block.
enum Index {
  kFirmware, kStatus, kOtaRx, kOtaStatus, kTime, kGardenInfo, kLight,
  kFillCalibration, kTdsCalibration, kUserTdsCalibration, kSeries,
  kSensorConfig, kMaintenance, kCount
};

const struct {
  const char *uuid;
  uint32_t properties;
  bool subscribable;
} kLayout[kCount] = {
    {GARDEN_UUID("4000"), kRead, false},
    {GARDEN_UUID("4002"), kRead | kNotify, true},
    {GARDEN_UUID("4010"), kWrite | kWriteNoResponse, false},
    {GARDEN_UUID("4011"), kNotify, true},
    {GARDEN_UUID("400f"), kWrite, false},
    {GARDEN_UUID("4001"), kRead | kWrite, false},
    {GARDEN_UUID("4003"), kRead | kWrite, false},
    {GARDEN_UUID("4012"), kRead | kWrite | kNotify, true},
    {GARDEN_UUID("4013"), kRead | kWrite | kNotify, true},
    {GARDEN_UUID("4014"), kRead | kWrite | kNotify, true},
    {GARDEN_UUID("4015"), kRead | kWrite, false},
    {GARDEN_UUID("4016"), kRead | kWrite, false},
    // Not part of the vendor firmware; see docs/firmware/maintenance.md.
    {GARDEN_UUID("4f00"), kRead | kWrite, false},
};

BLECharacteristic *chars[kCount];
volatile bool connected = false;

// 0 idle, 1 receiving an update, 2 installing it.
volatile uint8_t otaState = 0;
uint16_t otaParts = 0;
volatile bool fillBusy = false;
volatile bool tdsBusy = false;
volatile bool userTdsBusy = false;
volatile uint8_t maintenancePage = 0;

void set(Index index, const uint8_t *data, size_t length, bool notify = false) {
  chars[index]->setValue(const_cast<uint8_t *>(data), length);
  if (notify && connected) chars[index]->notify();
}

void setByte(Index index, uint8_t value, bool notify = false) { set(index, &value, 1, notify); }

void putBe32(uint8_t *out, uint32_t value) {
  out[0] = value >> 24;
  out[1] = value >> 16;
  out[2] = value >> 8;
  out[3] = value;
}

uint32_t be32(const uint8_t *in) {
  return uint32_t(in[0]) << 24 | uint32_t(in[1]) << 16 | uint32_t(in[2]) << 8 | in[3];
}

void showGardenInfo() {
  GardenInfo info = settings::gardenInfo();
  uint8_t value[10];
  putBe32(value, info.start0);
  value[4] = info.type0;
  putBe32(value + 5, info.start1);
  value[9] = info.type1;
  set(kGardenInfo, value, sizeof(value));
}

void showLight() {
  LightPlan plan = settings::lightPlan();
  uint8_t value[9] = {plan.hour, plan.minute, uint8_t(plan.durationMinutes >> 8),
                      uint8_t(plan.durationMinutes), plan.intensity};
  putBe32(value + 5, plan.snoozeUntil);
  set(kLight, value, sizeof(value));
}

void showSensorConfig() {
  SensorConfig config = settings::sensorConfig();
  set(kSensorConfig, config.bytes, sizeof(config.bytes));
}

// --- maintenance -----------------------------------------------------------

const char *resetReason() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON: return "power";
    case ESP_RST_SW: return "software";
    case ESP_RST_PANIC: return "panic";
    case ESP_RST_INT_WDT: return "int-wdt";
    case ESP_RST_TASK_WDT: return "task-wdt";
    case ESP_RST_WDT: return "wdt";
    case ESP_RST_BROWNOUT: return "brownout";
    default: return "other";
  }
}

void showMaintenance() {
  char text[480];
  size_t used = 0;
  auto add = [&](const char *format, ...) {
    if (used >= sizeof(text)) return;
    va_list args;
    va_start(args, format);
    int n = vsnprintf(text + used, sizeof(text) - used, format, args);
    va_end(args);
    if (n > 0) used = min(sizeof(text) - 1, used + size_t(n));
  };

  if (maintenancePage == 1) {
    for (esp_partition_type_t type : {ESP_PARTITION_TYPE_APP, ESP_PARTITION_TYPE_DATA}) {
      esp_partition_iterator_t it = esp_partition_find(type, ESP_PARTITION_SUBTYPE_ANY, nullptr);
      for (; it != nullptr; it = esp_partition_next(it)) {
        const esp_partition_t *p = esp_partition_get(it);
        add("%s %u/%u @%x +%x%s\n", p->label, p->type, p->subtype, p->address, p->size,
            p->encrypted ? " enc" : "");
      }
    }
  } else if (maintenancePage == 2) {
    GardenInfo info = settings::gardenInfo();
    LightPlan plan = settings::lightPlan();
    SensorConfig config = settings::sensorConfig();
    add("info %u %u %u %u\n", info.start0, info.type0, info.start1, info.type1);
    add("light %u:%u %u %u snooze %u\n", plan.hour, plan.minute, plan.durationMinutes,
        plan.intensity, plan.snoozeUntil);
    add("series %u\nfill %d\n", settings::gardenSeries(), settings::fillLevelOffset());
    add("tds %.6f user %.6f\n", settings::factoryTdsFactor(), settings::userTdsFactor());
    add("sensors");
    for (uint8_t b : config.bytes) add(" %u", b);
    add("\nclock %u\n", sensors::clockNow());
  } else {
    const esp_partition_t *running = esp_ota_get_running_partition();
    const esp_partition_t *boot = esp_ota_get_boot_partition();
    add("zweitbluete %s\n", ZB_BUILD_ID);
    add("confirmed %d left %u\n", failsafe::confirmed(), failsafe::secondsLeft());
    add("running %s boot %s\n", running ? running->label : "?", boot ? boot->label : "?");
    add("flash-encryption %d secure-boot %d\n", esp_flash_encryption_enabled(),
        esp_secure_boot_enabled());
    add("reset %s up %lu s heap %u min %u\n", resetReason(), millis() / 1000, ESP.getFreeHeap(),
        ESP.getMinFreeHeap());
  }
  chars[kMaintenance]->setValue(reinterpret_cast<uint8_t *>(text), used);
}

void restartTask(void *argument) {
  vTaskDelay(pdMS_TO_TICKS(1000));
  if (argument != nullptr) failsafe::bootOtherSlot("asked over Bluetooth");
  ESP.restart();
  vTaskDelete(nullptr);
}

// --- update ----------------------------------------------------------------

void otaNotify(uint8_t kind, uint8_t a, int b = -1) {
  uint8_t message[3] = {kind, a, uint8_t(b)};
  set(kOtaStatus, message, b < 0 ? 2 : 3, true);
}

void installTask(void *) {
  bool ok = Update.end(false);
  if (!ok) log_e("Update failed: %s", Update.errorString());
  otaNotify(0x0F, Update.getError());
  if (ok) {
    log_i("update installed, restarting");
    vTaskDelay(pdMS_TO_TICKS(1000));
    ESP.restart();
  }
  otaState = 0;
  vTaskDelete(nullptr);
}

void onOta(const uint8_t *data, size_t length) {
  if (length == 0) return;
  switch (data[0]) {
    case 0xFB:  // data; the counter in byte 1 carries no information
      if (otaState == 1 && length > 2) Update.write(const_cast<uint8_t *>(data + 2), length - 2);
      break;
    case 0xFC: {  // part finished
      if (otaState != 1 || length < 3) break;
      uint16_t part = data[1] << 8 | data[2];
      log_i("update at %.1f %%", 100.0f * (part + 1) / otaParts);
      if (part + 1 < otaParts) {
        otaNotify(0xF1, (part + 1) >> 8, (part + 1) & 0xFF);
      } else if (part + 1 == otaParts) {
        otaState = 2;
        otaNotify(0xF2, (part + 1) >> 8, (part + 1) & 0xFF);
        if (xTaskCreatePinnedToCore(installTask, "install update", 8192, nullptr, 1, nullptr, 1) !=
            pdPASS) {
          log_e("no memory to install the update");
          Update.abort();
          otaState = 0;
          otaNotify(0x0F, Update.getError());
        }
      }
      break;
    }
    case 0xFD:  // abort
      if (otaState == 2) break;
      if (Update.isRunning()) Update.abort();
      // The vendor firmware stays "busy" here until the next restart.
      otaState = 0;
      break;
    case 0xFF: {  // start
      if (otaState == 2 || length < 9) break;
      if (Update.isRunning()) Update.abort();
      otaParts = data[3] << 8 | data[4];
      uint32_t size = be32(data + 5);
      log_i("update starts: %u bytes in %u parts", size, otaParts);
      if (!Update.begin(size)) {
        log_e("update refused: %s", Update.errorString());
        otaState = 0;
        // Out of memory leaves no error code, and 0 would mean success.
        otaNotify(0x0F, Update.hasError() ? Update.getError() : UPDATE_ERROR_ABORT);
        break;
      }
      otaState = 1;
      otaNotify(0xAA, 0);
      break;
    }
  }
}

// --- writes ----------------------------------------------------------------

float beFloat(const uint8_t *in) {
  uint32_t bits = be32(in);
  float value;
  memcpy(&value, &bits, sizeof(value));
  return value;
}

// A calibration characteristic reads 02 while it runs and 00 otherwise.
void calibrationStarted(Index index, volatile bool &flag) {
  flag = true;
  setByte(index, 2, true);
}

std::function<void()> calibrationDone(Index index, volatile bool &flag) {
  volatile bool *pointer = &flag;
  return [index, pointer]() {
    *pointer = false;
    setByte(index, 0, true);
  };
}

void onWrite(Index index, const uint8_t *data, size_t length) {
  switch (index) {
    case kOtaRx:
      onOta(data, length);
      break;

    case kTime:
      if (length == 4) sensors::clockSet(be32(data));
      else log_e("time needs 4 bytes");
      break;

    case kGardenInfo:
      if (length == 10) {
        GardenInfo info;
        info.start0 = be32(data);
        info.type0 = data[4];
        info.start1 = be32(data + 5);
        info.type1 = data[9];
        settings::setGardenInfo(info);
      } else {
        log_e("garden info needs 10 bytes");
      }
      showGardenInfo();
      break;

    case kLight:
      if (length == 9) {
        LightPlan plan;
        plan.hour = data[0];
        plan.minute = data[1];
        plan.durationMinutes = data[2] << 8 | data[3];
        plan.intensity = data[4];
        plan.snoozeUntil = be32(data + 5);
        settings::setLightPlan(plan);
      } else {
        log_e("light plan needs 9 bytes, got %u", length);
      }
      showLight();
      break;

    case kSeries:
      if (length == 1) settings::setGardenSeries(data[0]);
      else log_e("series needs 1 byte");
      setByte(kSeries, settings::gardenSeries());
      break;

    case kSensorConfig:
      if (length == 9) {
        SensorConfig config;
        memcpy(config.bytes, data, 9);
        settings::setSensorConfig(config);
        // Takes effect at the next start, as with the vendor firmware.
        log_w("sensor types stored, used from the next start");
      } else {
        log_e("sensor types need 9 bytes");
        showSensorConfig();
      }
      break;

    case kFillCalibration:
      if (fillBusy) break;
      if (length == 1 && data[0] == 0x01) {
        calibrationStarted(kFillCalibration, fillBusy);
        garden::calibrateFillLevel(calibrationDone(kFillCalibration, fillBusy));
      } else {
        setByte(kFillCalibration, 0, true);
      }
      break;

    case kTdsCalibration:
      if (tdsBusy) break;
      if (length == 5 && data[0] == 0x01) {
        calibrationStarted(kTdsCalibration, tdsBusy);
        garden::calibrateFactoryTds(beFloat(data + 1), calibrationDone(kTdsCalibration, tdsBusy));
      } else {
        setByte(kTdsCalibration, 0, true);
      }
      break;

    case kUserTdsCalibration:
      if (userTdsBusy) break;
      if (length == 5 && data[0] == 0x01) {
        calibrationStarted(kUserTdsCalibration, userTdsBusy);
        garden::calibrateUserTds(beFloat(data + 1),
                                 calibrationDone(kUserTdsCalibration, userTdsBusy));
      } else if (length == 1 && data[0] == 0x03) {
        setByte(kUserTdsCalibration, 2, true);
        garden::resetUserTds();
        setByte(kUserTdsCalibration, 0, true);
      } else {
        setByte(kUserTdsCalibration, 0, true);
      }
      break;

    case kMaintenance:
      if (length >= 1) {
        if (data[0] == 0x01) failsafe::confirm();
        if (data[0] == 0x02 || data[0] == 0x03) {
          xTaskCreatePinnedToCore(restartTask, "restart", 4096,
                                  data[0] == 0x02 ? chars : nullptr, 1, nullptr, 1);
        }
        if (data[0] >= 0x10 && data[0] <= 0x12) maintenancePage = data[0] - 0x10;
      }
      showMaintenance();
      break;

    default:
      break;
  }
}

class Writes : public BLECharacteristicCallbacks {
 public:
  explicit Writes(Index index) : index_(index) {}
  void onWrite(BLECharacteristic *characteristic) override {
    std::string value = characteristic->getValue();
    ble::onWrite(index_, reinterpret_cast<const uint8_t *>(value.data()), value.size());
  }

 private:
  Index index_;
};

class Connection : public BLEServerCallbacks {
  void onConnect(BLEServer *) override {
    log_i("central connected");
    connected = true;
  }
  void onDisconnect(BLEServer *) override {
    log_i("central gone, advertising again");
    BLEDevice::startAdvertising();
    connected = false;
    // An update that was cut off would keep the sensors and the light paused.
    // One that is complete (state 2) goes on to restart by itself.
    if (otaState == 1) {
      Update.abort();
      otaState = 0;
    }
  }
};

}  // namespace

bool busy() { return otaState != 0 || fillBusy || tdsBusy; }

void publishStatus(const garden::Status &status) {
  const float values[6] = {status.waterLevel,       status.airTemperature, status.airHumidity,
                           status.waterTemperature, status.factoryTds,     status.userTds};
  uint8_t out[24];
  for (int i = 0; i < 6; i++) {
    uint32_t bits;
    memcpy(&bits, &values[i], sizeof(bits));
    putBe32(out + 4 * i, bits);
  }
  set(kStatus, out, sizeof(out), true);
}

void begin() {
  // The vendor's name: the two halves of the base MAC address, combined.
  uint8_t mac[6];
  esp_read_mac(mac, ESP_MAC_WIFI_STA);
  char name[24];
  snprintf(name, sizeof(name), "smartGarten%02X%02X%02X", mac[0] ^ mac[3], mac[1] ^ mac[4],
           mac[2] ^ mac[5]);

  BLEDevice::init(name);
  BLEServer *server = BLEDevice::createServer();
  server->setCallbacks(new Connection());
  // The vendor reserves 36 handles and uses 30; ours needs two more.
  BLEService *service = server->createService(BLEUUID(kService), 36, 0);

  void *block = malloc(sizeof(BLECharacteristic) * kCount);
  for (int i = 0; i < kCount; i++) {
    void *place = static_cast<uint8_t *>(block) + sizeof(BLECharacteristic) * i;
    chars[i] = new (place) BLECharacteristic(BLEUUID(kLayout[i].uuid), kLayout[i].properties);
    if (kLayout[i].subscribable) {
      // Subscribed from the start, as on the vendor firmware: a central
      // gets notifications without asking for them first.
      BLE2902 *subscription = new BLE2902();
      subscription->setNotifications(true);
      chars[i]->addDescriptor(subscription);
    }
    if (kLayout[i].properties & (kWrite | kWriteNoResponse)) {
      chars[i]->setCallbacks(new Writes(Index(i)));
    }
    service->addCharacteristic(chars[i]);
  }

  set(kFirmware, reinterpret_cast<const uint8_t *>(ZB_VERSION), strlen(ZB_VERSION));
  uint8_t zeros[24] = {};
  set(kStatus, zeros, sizeof(zeros));
  setByte(kOtaStatus, 0);
  showGardenInfo();
  showLight();
  setByte(kFillCalibration, 0);
  setByte(kTdsCalibration, 0);
  setByte(kUserTdsCalibration, 0);
  setByte(kSeries, settings::gardenSeries());
  showSensorConfig();
  showMaintenance();

  service->start();

  BLEAdvertising *advertising = BLEDevice::getAdvertising();
  advertising->addServiceUUID(kService);
  advertising->setScanResponse(true);
  advertising->setMinPreferred(0x12);
  BLEDevice::startAdvertising();
  log_i("advertising as %s", name);
}

}  // namespace ble
