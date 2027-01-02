# Zweitblüte

Eine freie App für den **smartGarten** von simplePlant. Der Hersteller wurde
aufgelöst, die Original-App ist aus den Stores verschwunden, und ohne App
lassen sich Licht und Beete nicht mehr einstellen. Zweitblüte spricht direkt
per Bluetooth mit dem Gerät und braucht weder Konto noch Server.

*An open-source replacement app for the simplePlant smartGarten indoor garden,
whose vendor shut down. It talks to the device over Bluetooth LE, with no
account and no server. The app is available in German and English, for iPhone
on the [App Store](https://apps.apple.com/app/zweitbl%C3%BCte/id6835133841);
this documentation is in German.*

<p>
  <img src="docs/screenshots/start.png" width="190" alt="Startbildschirm mit der Suche nach einem Garten">
  <img src="docs/screenshots/garden.png" width="190" alt="Übersicht mit Sensorwerten, Empfehlungen und Lichtsteuerung">
  <img src="docs/screenshots/beds.png" width="190" alt="Beete mit Fortschritt und Füllstand-Sensor">
  <img src="docs/screenshots/plans.png" width="190" alt="Auswahl der Pflanzenprogramme">
  <img src="docs/screenshots/editor.png" width="190" alt="Editor für eigene Pflanzenpläne">
</p>

Die Bilder zeigen den eingebauten Demo-Garten im iOS-Simulator. Dort gibt es
kein Bluetooth, deshalb der Hinweis auf dem ersten Bild.

Zweitblüte ist ein inoffizielles Community-Projekt und steht in keiner
Verbindung zur simplePlant GmbH oder ihren Rechtsnachfolgern.

## Installieren

**iPhone:** Zweitblüte gibt es kostenlos im
[App Store](https://apps.apple.com/app/zweitbl%C3%BCte/id6835133841).

**Android:** Im Play Store ist die App noch nicht. Testversionen gibt es als
APK unter [Releases](https://github.com/mwolf1989/zweitbluete/releases). Die
Datei aufs Telefon laden, öffnen und die Installation aus dieser Quelle
erlauben.

Rückmeldungen bitte als
[Issue](https://github.com/mwolf1989/zweitbluete/issues), am besten mit Modell
und Firmware-Version, die die App oben im Garten anzeigt.

## Für wen ist das?

Für alle, die einen smartGarten S, E, M oder X besitzen. Das Gerät läuft auch
ohne App weiter, aber nur mit dem zuletzt eingestellten Lichtplan, und seine
Uhr verstellt sich mit der Zeit. Ohne App lässt sich weder der Lichtplan
ändern noch ein neues Beet starten.

Getestet ist die App bisher mit einem einzigen Gerät: einem smartGarten mit
Firmware 1.10.0 an einem iPhone. Dessen Nährstoffsensor liefert keine Werte,
dieser Teil ist deshalb ungeprüft. Für andere Modelle und
Firmware-Versionen sind Rückmeldungen willkommen.

## Was die App kann

### Garten finden und verbinden

Die App sucht nach Gärten in der Nähe und verbindet auf Fingertipp. Den zuletzt
verbundenen Garten findet sie beim nächsten Start von selbst wieder. Bei jeder
Verbindung stellt sie die Uhr des Geräts, damit der Lichtplan zur Ortszeit
passt. Der smartGarten lässt nur eine Verbindung gleichzeitig zu.

Wer kein Gerät hat oder die App erst ansehen möchte, tippt auf
„Demo-Garten ansehen“.

### Sensorwerte mit Ampel

Wasserstand, Lufttemperatur und Luftfeuchte werden alle fünf Sekunden
aktualisiert. Ein farbiger Punkt zeigt, ob der Wert für das aktuelle
Pflanzenprogramm und die aktuelle Woche gut, grenzwertig oder kritisch ist.

### Was ist zu tun?

Aus Messwerten, Lichtplan und Pflanzenprogramm leitet die App ab, was gerade
ansteht:

- wie viel Wasser nachzugießen oder zu entnehmen ist,
- wie viele Löffel Dünger fehlen, wenn der Nährstoffsensor einen Wert liefert,
- worauf beim Wasser in der aktuellen Phase zu achten ist,
- ob Lichtdauer oder Helligkeit von der Empfehlung abweichen.

### Licht

Sonnenaufgang, Dauer und Helligkeit lassen sich einstellen; den Sonnenuntergang
rechnet die App aus. Mit „Licht 30 min pausieren“ geht die Lampe sofort aus und
danach von selbst wieder an.

### Beete und Pflanzenprogramme

Der smartGarten hat zwei Beete, der S nur eines. Für jedes zeigt die App
Programm, Woche, Phase, ein Fortschrittsbild und den Düngerhinweis für die
aktuelle Woche. Ein Beet lässt sich starten, neu starten, leeren oder im
Startdatum korrigieren.

Unter jedem laufenden Beet stehen seine Pflanzplätze. Jeder zeigt zunächst das
Programm des Beets und kann eine eigene Pflanze mit Pflanzdatum und Notiz
bekommen oder als leer markiert werden. Der S hat ein Beet mit drei Plätzen.
Bei den anderen Modellen geht die App von zwei Beeten mit je drei Plätzen aus;
weil das Gerät die Zahl nicht meldet, lässt sie sich unter den Beeten auf 3 bis
6 stellen. Die Belegung bleibt auf dem Telefon, und die Empfehlungen richten
sich weiter nach dem Programm des Beets. Wird ein Beet neu gestartet oder
geleert, löscht die App auch die Belegung seiner Plätze.

Mitgeliefert sind die acht Programme der Original-App:

| Programm | Dauer | Phasen |
|---|---|---|
| Basilikum | 4 Wochen | Keimung, Wachstum, Ernte |
| Kräuter | 5 Wochen | Keimung, Wachstum, Ernte |
| Salate | 4 Wochen | Keimung, Wachstum, Ernte |
| Gemüse | 4 Wochen | Keimung, Wachstum, Ernte |
| Tomaten | 16 Wochen | Keimung, Wachstum, Ernte |
| Chilis | 17 Wochen | Keimung, Wachstum, Ernte |
| Salate und Kräuter | 4 Wochen | Keimung, Wachstum, Ernte |
| Allgemein | 4 Wochen | Keimung, Wachstum, Ernte |

Nach der letzten Woche gelten die Werte der Erntephase weiter.

Welche Empfehlungen gelten, hängt von der Baureihe ab, die das Gerät selbst
meldet:

| Baureihe | Wasser | Dünger |
|---|---|---|
| M und X (mit Sensorbalken) | Liter aus dem gemessenen Füllstand | Löffel aus dem gemessenen Nährstoffwert |
| S | Hinweis je Phase | feste Löffelmengen je Phase, für den kleinen Tank |
| E | Hinweis je Phase | feste Löffelmengen je Phase, für den großen Tank |

Liefert der Nährstoffsensor eines M oder X keinen Wert, zeigt die App als
Richtwert die Mengen der Baureihe E.

### Eigene Pläne

Weil es vom Hersteller keine neuen Programme mehr geben wird, lassen sich
eigene anlegen: beliebig viele Abschnitte, je mit Phase, Dauer in Wochen,
Lichtstunden pro Tag und Düngermenge pro Woche oder pro Liter beim Nachgießen.
Eigene Pläne bleiben auf dem Telefon; im Gerät wird dafür das Programm
„Allgemein“ hinterlegt.

### Füllstand-Sensor kalibrieren

Die App zeigt, welchen Abstand der Sensor bis zur Wasseroberfläche misst, und
kann ihn neu kalibrieren. Das Gerät übernimmt dabei den aktuellen Stand als
„voll“, deshalb gehört der Tank vorher ganz aufgefüllt.

### Erinnerung

Auf Wunsch erinnert das Telefon eine Woche nach der letzten Verbindung daran,
nach dem Garten zu sehen. Die App erfährt den Zustand des Gartens nur, solange
sie verbunden ist; die Erinnerung richtet sich deshalb nach der Zeit und nicht
nach dem Wasserstand.

Dazu kommt für jeden Garten eine eigene Dünge-Erinnerung mit seinem Namen: um
10 Uhr am ersten Morgen jeder Beet-Woche, in der der Plan Dünger vorsieht.
Sie nennt die Menge aus dem Plan; misst der Garten Nährstoffe und Wasserstand,
verweist sie stattdessen auf die Berechnung in der App. Geplant wird bei jeder
Verbindung für die nächsten acht Wochen, unabhängig von den anderen Gärten.

## Stand

| Funktion | Stand |
|---|---|
| Garten finden und verbinden, Uhr stellen | am Gerät bestätigt |
| Wasserstand, Temperatur, Luftfeuchte mit Ampel | am Gerät bestätigt |
| Licht: Sonnenaufgang, Dauer, Helligkeit | am Gerät bestätigt |
| Licht 30 Minuten pausieren | am Gerät bestätigt |
| Beet starten, neu starten, leeren, Startdatum ändern | eingebaut, am echten Gerät noch nicht ausgelöst |
| Füllstand kalibrieren | eingebaut, am echten Gerät noch nicht ausgelöst |
| Die acht Original-Pflanzenprogramme mit Phasen | eingebaut |
| Eigene Pflanzenpläne | eingebaut |
| Pflanzplätze einzeln belegen, mit Notiz | eingebaut, noch nicht auf einem Telefon geprüft |
| Empfehlungen zu Wasser und Licht | eingebaut |
| Erinnerung nach einer Woche ohne Verbindung | eingebaut, noch nicht auf einem Gerät geprüft |
| Dünge-Erinnerung pro Garten nach Plan | eingebaut, noch nicht auf einem Gerät geprüft |
| Zuletzt verbundenen Garten automatisch wiederfinden | eingebaut, noch nicht auf einem Gerät geprüft |
| Demo-Garten ohne Gerät | eingebaut |
| Android | baut und läuft im Emulator mit dem Demo-Garten; mit einem echten Gerät noch nicht getestet |
| Sensorbalken v1/v2 wählen | eingebaut, am echten Gerät noch nicht ausgelöst |
| Nährstoffsensor mit Düngerempfehlung | eingebaut; mit echtem Messwert noch nicht geprüft |
| Nährstoffsensor kalibrieren, Abgleich beim Beet-Start | eingebaut, am echten Gerät noch nicht ausgelöst |
| Firmware-Update | fehlt |
| Deutsch und Englisch, je nach Sprache des Telefons | eingebaut |

Die vollständige Gegenüberstellung mit der Original-App steht in
[docs/protocol.md](docs/protocol.md).

## Gut zu wissen

- **Kein Pairing:** Der smartGarten verlangt keine Kopplung. Jedes Gerät in
  Bluetooth-Reichweite kann seine Werte lesen und seine Einstellungen ändern.
  Das liegt an der Firmware und lässt sich von der App aus nicht ändern.
- **Keine Daten nach außen:** Die App hat kein Konto, spricht mit keinem
  Server und enthält keine Analyse- oder Werbedienste. Details in
  [PRIVACY.md](PRIVACY.md).
- **Liter und Löffel:** Die Mengen rechnet die App mit den Formeln der
  Original-App aus Füllstand und Nährstoffwert. Liefert der Nährstoffsensor
  keinen Wert, gelten die Düngermengen je Phase.

## So funktioniert es technisch

Der smartGarten ist ein ESP32 mit eigener Firmware. Er bietet einen einzigen
Bluetooth-LE-Dienst mit zwölf Characteristics an: Firmware-Version, Beet-Info,
Sensorwerte, Lichtplan, Uhrzeit, Kalibrierung, Sensor-Konfiguration und
Firmware-Update. Die gesamte Auswertung – Ampel, Empfehlungen,
Pflanzenprogramme – fand schon in der Original-App statt und nicht im Gerät.
Deshalb lässt sich die App vollständig ersetzen.

Das Protokoll ist in [docs/protocol.md](docs/protocol.md) beschrieben, jeweils
mit dem Beleg: am Gerät gemessen, aus der Firmware gelesen oder noch Annahme.

## Aufbau des Repositorys

| Ordner | Inhalt |
|---|---|
| `app/` | Die App (Expo, React Native, TypeScript) |
| `docs/protocol.md` | Das rekonstruierte Bluetooth-Protokoll und wie jeder Teil belegt ist |
| `docs/image-prompts.md` | Prompts, mit denen die Illustrationen erzeugt wurden |
| `docs/screenshots/` | Die Bilder in diesem README |
| `tools/` | Python-Skripte zum Scannen, Auslesen und Testen am Gerät sowie zum Aufbereiten von Daten und Bildern |
| `captures/` | Mitschnitte der Tests am echten Gerät |
| `images/` | Die Quellbilder der Illustrationen |

## App bauen

Voraussetzungen: Node.js 20 oder neuer, für iOS Xcode und CocoaPods, für
Android Java 17 und das Android SDK. Bluetooth funktioniert weder in Expo Go noch im
iOS-Simulator; dort lässt sich nur der Demo-Garten nutzen.

```bash
cd app
npm install
npm test
npx expo run:ios      # Simulator, nur Demo-Garten
```

Für ein echtes iPhone die eigene Apple-Team-ID in `app/.env.local` eintragen
(`APPLE_TEAM_ID=XXXXXXXXXX`) und dann:

```bash
npx expo run:ios --device --configuration Release
```

Für Android braucht es Java 17 und das Android-SDK; `JAVA_HOME` und
`ANDROID_HOME` müssen darauf zeigen. Der erste Build lädt NDK und
Abhängigkeiten nach und dauert deshalb deutlich länger als spätere.

```bash
npx expo run:android  # Emulator oder angeschlossenes Telefon
```

Auch der Android-Emulator hat kein nutzbares Bluetooth für den Garten; dort
lässt sich nur der Demo-Garten ausprobieren.

## Werkzeuge für das Gerät

Die Skripte in `tools/` brauchen [uv](https://docs.astral.sh/uv/) und einen
Rechner mit Bluetooth. Unter macOS muss das Terminal Bluetooth nutzen dürfen.

```bash
uv run tools/ble_scan.py          # Geräte in der Nähe auflisten
uv run tools/ble_dump.py          # GATT-Tabelle lesen und Notifications mithören
uv run tools/ble_set_time.py      # Geräteuhr stellen
```

`ble_light_test.py`, `ble_light_seq.py` und `ble_snooze_test.py` schreiben auf
das Gerät und stellen danach den vorherigen Wert wieder her.

`sign_apk.sh` signiert eine Release-APK mit einem eigenen Schlüssel, der
außerhalb des Repositorys liegt.

## Herkunft der Daten

- **Protokoll:** durch Auslesen eines eigenen Geräts und Analyse der zuletzt
  ausgelieferten Original-App und ihrer Firmware rekonstruiert, ausschließlich
  um das Gerät weiter nutzen zu können. Original-App und Firmware liegen nicht
  in diesem Repository.
- **Pflanzenprogramme:** `app/src/plants/programs.json` enthält die Werte der
  Pflanzen-Datenbank der Original-App (Wochen, Lichtstunden, Düngermengen,
  Grenzwerte), damit vorhandene Geräte sich wie gewohnt verhalten.
- **Illustrationen:** mit einem Bildgenerator neu erstellt; aus der
  Original-App stammen keine Grafiken.

Näheres in [NOTICE.md](NOTICE.md).

## Original-Anleitungen

Die Website des Herstellers ist nicht mehr erreichbar. Seine Anleitungen sind
im Internet Archive erhalten; die App verlinkt die passenden für das
verbundene Gerät unter „Anleitungen des Herstellers“.

| Modell | Benutzerhandbuch | Aufbau | Pflege |
|---|---|---|---|
| S | [PDF](https://web.archive.org/web/20240705141344/https://cdn.shopify.com/s/files/1/0644/7038/4874/files/Manual_smartGarten_S_DE_A5.pdf?v=1682062130) | [PDF](https://web.archive.org/web/20240705135505/https://cdn.shopify.com/s/files/1/0644/7038/4874/files/AufbauS.pdf?v=1681491354) | [PDF](https://web.archive.org/web/20240706000535/https://cdn.shopify.com/s/files/1/0644/7038/4874/files/PflegeS.pdf?v=1681140136) |
| E | [PDF](https://web.archive.org/web/20240706061040/https://cdn.shopify.com/s/files/1/0644/7038/4874/files/Manual_smartGarten_E_DE_A5.pdf?v=1682062130) | [PDF](https://web.archive.org/web/20240706012919/https://cdn.shopify.com/s/files/1/0644/7038/4874/files/AufbauE.pdf?v=1681491340) | [PDF](https://web.archive.org/web/20240705233325/https://cdn.shopify.com/s/files/1/0644/7038/4874/files/PflegeE.pdf?v=1681491341) |
| M und X | [PDF](https://web.archive.org/web/20240706005052/https://cdn.shopify.com/s/files/1/0644/7038/4874/files/Manual_smartGarten__X__DE_A5.pdf?v=1681138372) | [PDF](https://web.archive.org/web/20261115154355/https://cdn.shopify.com/s/files/1/0644/7038/4874/files/Aufbau.pdf?v=1681491353) | [PDF](https://web.archive.org/web/20240706011400/https://cdn.shopify.com/s/files/1/0644/7038/4874/files/Pflege.pdf?v=1681140136) |
| O | [PDF](https://web.archive.org/web/20240714084633/https://cdn.shopify.com/s/files/1/0644/7038/4874/files/Manual_smartGarten_O_DE_A5.pdf?v=1691326857) | [PDF](https://web.archive.org/web/20240803111410/https://cdn.shopify.com/s/files/1/0644/7038/4874/files/AufbauO.pdf?v=1691326851) | [PDF](https://web.archive.org/web/20240716084538/https://cdn.shopify.com/s/files/1/0644/7038/4874/files/PflegeO.pdf?v=1691326855) |
| XS | [PDF](https://web.archive.org/web/20240715205312/https://cdn.shopify.com/s/files/1/0644/7038/4874/files/Manual_smartGarten_XS_DE_A5.pdf?v=1693315780) | – | – |

- [Häufige Fragen](https://web.archive.org/web/20231201092405/https://simpleplant.de/pages/faq)
  (Stand Dezember 2023)
- Die Aufbauanleitung für M und X wurde am 15.11.2026 für dieses Projekt im
  Internet Archive gesichert; die übrigen Fassungen stammen aus 2023 und 2024.
- Für das Modell XS gab es dort nur ein Handbuch. Die Modelle O und XS kennt
  die App nicht eigens.

Alle Dokumente sind auf Deutsch und gehören dem Hersteller; hier wird nur auf
sie verwiesen.

## Mitmachen

Besonders hilfreich sind Tests mit anderen Modellen (S, M, X) und anderen
Firmware-Versionen. Ein Mitschnitt von `tools/ble_dump.py` in einem Issue
reicht oft schon, um eine Lücke im Protokoll zu schließen.

## Lizenz

[GPL-3.0-or-later](LICENSE). Die Datenschutzerklärung steht in
[PRIVACY.md](PRIVACY.md).
