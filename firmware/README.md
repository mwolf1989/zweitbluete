# Zweitblüte-Firmware

Offene Firmware für den simplePlant smartGarten (ESP32). Sie verhält sich nach
außen wie die Hersteller-Firmware 1.10.0: gleicher Bluetooth-Dienst, gleiche
gespeicherte Einstellungen. Beide lassen sich übereinander flashen.

Stand: läuft seit dem 11.12.2026 auf einem smartGarten mit WSEN-HIDS-Luftsensor.
Was dort geprüft wurde und was nicht, steht in
[docs/firmware/maintenance.md](../docs/firmware/maintenance.md).

## Bauen

    pio run

Gebaut wird gegen arduino-esp32 1.0.6, den Stand der Hersteller-Firmware. Das
Image liegt danach in `.pio/build/smartgarten/firmware.bin`.

## Aufspielen

Per Bluetooth, das Gerät muss dabei die Hersteller-Firmware 1.10.0 ausführen:

    uv run tools/ble_ota.py --write --allow-other-image firmware/.pio/build/smartgarten/firmware.bin
    uv run tools/ble_maintenance.py            # ansehen
    uv run tools/ble_maintenance.py confirm    # behalten

Ohne `confirm` kehrt das Gerät nach 15 Minuten zur vorherigen Firmware zurück.
Einzelheiten und Grenzen: [docs/firmware/maintenance.md](../docs/firmware/maintenance.md).

## Aufbau

| Datei | Inhalt |
|---|---|
| `src/main.cpp` | Startreihenfolge |
| `src/failsafe.*` | Rückweg in den anderen Firmware-Slot |
| `src/settings.*` | Einstellungen im NVS-Namespace `prefs0` |
| `src/sensors.*` | Uhr, Luftsensor, Wasserstand, Nährstoffsonde |
| `src/garden.*` | Sensor-Takt, Lichtplan, Kalibrierungen |
| `src/ble.*` | Bluetooth-Dienst, Update, Wartung |
