# Zweitblüte-Firmware: Rückweg und Wartung

Der smartGarten hat keinen zugänglichen seriellen Anschluss. Eine eigene
Firmware, die nicht funktioniert, muss das Gerät deshalb von selbst wieder
verlassen können. Dafür gibt es zwei Dinge, die die Hersteller-Firmware nicht
hat: einen Rückfall-Schutz und eine Wartungs-Characteristic.

## Rückfall-Schutz

Ein Update schreibt immer in den freien der beiden App-Slots. Im anderen Slot
liegt danach weiter die Firmware, die vorher lief. Dorthin kehrt das Gerät
zurück, wenn

- eine neue Version nicht innerhalb von **15 Minuten** nach dem Start per
  Bluetooth bestätigt wird,
- eine unbestätigte Version öfter als **4-mal** startet (Absturzschleife,
  Wackelkontakt am Netzteil zählt mit),
- eine bestätigte Version **6-mal hintereinander** abstürzt, ohne dazwischen
  10 Minuten zu laufen.

Bestätigt wird jeder Build einzeln. Der Zustand liegt im NVS-Namespace
`zweitbluete`; den Namespace `prefs0` der Hersteller-Firmware fasst der Schutz
nicht an.

Solange eine eigene Version läuft, liegt im anderen Slot die Firmware des
Herstellers. Ein weiteres Update würde sie überschreiben. `tools/ble_ota.py`
schickt ein fremdes Image deshalb nur an ein Gerät, das gerade `1.10.0`
meldet.

Grenzen: Stürzt die Firmware ab, bevor `setup()` läuft, greift der Schutz
nicht. Der Bootloader des Geräts kennt kein eigenes Rollback. Liegt im
anderen Slot kein gültiges Image, bleibt das Gerät bei der laufenden Version.

## Wartungs-Characteristic `b9544f00-3156-4921-a5c3-ed399d9b4433`

Lesen und Schreiben, hinter den zwölf Characteristics des Herstellers
angelegt, deren Handles dadurch gleich bleiben.

Schreiben, ein Byte:

| Byte | Wirkung |
|---|---|
| `01` | laufende Version bestätigen |
| `02` | in den anderen Slot wechseln und neu starten |
| `03` | neu starten |
| `10` | beim Lesen: Build, Bestätigung, Slots, Sicherheits-Flags |
| `11` | beim Lesen: Partitionstabelle |
| `12` | beim Lesen: gespeicherte Einstellungen und Kalibrierungen |

Lesen liefert ASCII-Text der gewählten Seite, höchstens 480 Bytes. Die Seite
wird bei jedem Schreiben neu erzeugt; wer aktuelle Werte will, schreibt vorher
die Seitennummer.

`uv run tools/ble_maintenance.py [confirm|other-slot|restart]` bedient sie.

## Abweichungen von der Hersteller-Firmware 1.10.0

Gewollt, alle zugunsten der Robustheit:

- Bluetooth und Update-Dienst starten vor den Sensoren.
- Ein abgebrochenes Update (`fd` oder Verbindungsabbruch) gibt Sensoren und
  Lichtplan wieder frei. Beim Hersteller bleiben sie bis zum Neustart stehen.
- Eine misslungene Kalibrierung (Sensor antwortet nicht, Sonde trocken) lässt
  den alten Wert stehen. Das Protokoll kann den Fehlschlag nicht melden.
- Ein Luftsensor, der nicht antwortet, kostet 50 ms statt rund 1 s je Register.
- Die Uhr wird höchstens fünfmal neu angeworfen statt endlos.
- Die Füllstand-Kalibrierung wartet jede der zehn Messungen ab. Der Hersteller
  liest sofort und mittelt so neun frische Werte und einen alten.
- Antwortet die Uhr nicht, gilt Zeit 0 statt eines zufälligen Datums. Das Licht
  bleibt dann eine Minute lang, wie es ist, und die Uhr wird neu angeworfen.
- Eine Lichtpause, die mehr als 24 Stunden in der Zukunft endet, gilt als alt
  und wird übergangen. Sonst bliebe das Licht aus, wenn die Uhr zurückfällt.
- Lichtplan und Baureihe liegen im Arbeitsspeicher und werden nicht jede
  Sekunde aus dem Flash gelesen.
- Die Version in `4000` lautet `1.11.0`.
- Der Monitor-Task (Heap- und Stack-Ausgabe im seriellen Log) fehlt.

## Am Gerät geprüft (11.12.2026)

Ein smartGarten mit Sensorleiste (Baureihe 0, WSEN-HIDS), vorher Firmware
1.10.0. Mitschnitte liegen in `captures/2026-12-11-*`.

| Prüfung | Ergebnis |
|---|---|
| Eigenes Image per Bluetooth aufspielen | angenommen, startet, meldet `1.11.0` |
| Handles und Eigenschaften der zwölf Characteristics | gleich wie bei 1.10.0; `4f00` folgt auf Handle 70 |
| Einstellungen und Kalibrierungen nach dem Wechsel | unverändert |
| Lufttemperatur, Feuchte, Wasserstand | im selben Bereich wie unter 1.10.0 kurz davor |
| Lichtplan | Licht an innerhalb des Plans |
| Rückfall ohne Bestätigung | nach 15 Minuten lief wieder 1.10.0 |
| Hersteller-Image über das eigene Update | angenommen, 1.10.0 startet |
| Bestätigen | `confirmed 1`, kein Rückfall mehr |

Partitionstabelle des Geräts: `nvs` 0x12000 (56 kB), `otadata` 0x10000,
`ota_0` 0x100000 und `ota_1` 0x280000 mit je 1,5 MB, keine Factory-Partition.
Flash-Verschlüsselung und Secure Boot sind aus.

Nicht geprüft: ENS210-Luftsensor, Nährstoffsonde im Wasser, die drei
Kalibrierungen, Snooze, Uhr stellen, Baureihe 1 und 2, Rückfall nach
Absturzschleife, Verhalten über mehrere Tage.
