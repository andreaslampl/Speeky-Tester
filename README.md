# Speeky-Tester

Offline-fähige **PWA** zur Lautsprecher-Prüfung mit **externem Testton**. Die App misst über das Mikrofon, ob ein konfigurierbarer Hochfrequenz-Ton (typisch 17–22 kHz, für Menschen meist unhörbar) messbar ist, und protokolliert Pegelwerte (dBFS, SNR, optional geschätzter dB SPL).

Der Testton wird **nicht** von der App erzeugt – eine externe PA-Anlage spielt ihn ab; die App hört nur zu.

**Live-Demo (HTTPS):** https://huberion.github.io/Speeky-Tester/

## Funktionen

- **Projekte** – ein Projekt pro Objekt/Gebäude; darin liegen Lautsprecherliste, Pläne, alle Prüfungen und Berichte
- **Prüfungen** – wiederkehrende Prüfungen (z. B. jährlich) im selben Projekt; Lautsprecher und Pläne bleiben, Messungen beginnen neu
- **Plan-Import (PDF/DXF)** – Lautsprecher-Bezeichnungen (z. B. LS-01) werden erkannt und als Liste angelegt; unbeschriftete Lautsprecher werden automatisch nummeriert (bei DXF über das Symbol, bei PDF per Antippen am Plan)
- **Plan mit Prüfvermerk** – Export als PDF: neben jedem Lautsprecher „LS-03 · geprüft am 13.12.2026“ (ohne Uhrzeit), farbig nach Ergebnis
- **Gespeicherte Berichte** – jeder Export wird im Projekt abgelegt und kann später erneut heruntergeladen werden
- **Datensicherung** – Sicherungsdatei herunterladen/wiederherstellen; die App bittet den Browser, die Daten nicht zu löschen
- **Messung aus Liste** – nacheinander alle Lautsprecher prüfen
- **Ad-hoc-Messung** – Schnelltest ohne Listeneintrag (Stichprobe, Test vor Ort)
- **Konfigurierbare Frequenz** und **Frequenz-Streuung** (z. B. 19.000 Hz ±50 Hz)
- **Erkennung:** Ton ja/nein, Pegel (dBFS), SNR, Peak, Mittelwert, Pass/Fail
- **Optional:** SPL-Kalibrierung für geschätzte dB-SPL-Werte
- **Import:** CSV/XLS mit Spalten-Mapping + Demo-Vorlagen zum Download
- **Lautsprecher kopieren** – Duplikat mit nummeriertem Namen (z. B. „LS-001 (Kopie 2)“)
- **Export:** PDF, Word (.docx), Excel (.xlsx), CSV
- **Mehrsprachig:** Deutsch / Englisch (Umschalter im Header)
- **Offline** nach erstem Laden (Service Worker + IndexedDB)
- **Optional:** native Android-App via Capacitor

## Schnellstart (Entwicklung)

```bash
npm install
npm run dev
```

Browser: `http://localhost:5173`

### Vom Smartphone im WLAN

Nach `npm run dev` die **Network**-URL aus der Konsole nutzen (z. B. `http://192.168.x.x:5173`).

**Wichtig:** Safari/iOS erlaubt Mikrofon-Zugriff nur über **HTTPS** oder `localhost` – nicht über eine nackte LAN-IP. Für iPhone-Tests daher GitHub Pages (HTTPS) oder die Android-App verwenden.

## Deployment (GitHub Pages)

Bei jedem Push auf `main` baut der Workflow (`.github/workflows/deploy-pages.yml`) und veröffentlicht auf den Branch `gh-pages`.

**Einmalig aktivieren** (Repo-Einstellungen):

1. https://github.com/HUBERION/Speeky-Tester/settings/pages
2. **Source:** Deploy from a branch → `gh-pages` → `/ (root)` → Save

URL: **https://huberion.github.io/Speeky-Tester/**

Lokaler Pages-Build:

```bash
npm run build:pages
npm run preview
```

## Nutzung

### 1. Projekt & Prüfung (Tab „Start“)

- **Neues Projekt** anlegen (optional Lautsprecher aus einem anderen Projekt übernehmen), Projekte wechseln, bearbeiten oder löschen
- **Neue Prüfung starten** für die nächste wiederkehrende Prüfung; ältere Prüfungen bleiben mit Messungen und Berichten erhalten
- Unter **Berichte** liegen alle bisher erstellten Exporte des Projekts
- **Projekt weitergeben (Datei):** ein Projekt mit Lautsprechern, Plänen, Prüfungen und Messungen als `.json` an einen Kollegen geben (am Handy direkt über Mail/Teams teilen). **Projekt aus Datei importieren** legt es als neues Projekt an – vorhandene Daten bleiben (anders als beim Wiederherstellen der Sicherung). Gespeicherte Berichte werden nicht mitgegeben
- **Am PC vorbereiten, am Handy messen, zurück an den PC:** Ist dasselbe Projekt schon auf dem Gerät, fragt der Import „**Vorhandenes Projekt aktualisieren**“ oder „**Als Kopie anlegen**“. Aktualisieren ersetzt Lautsprecher, Pläne, Prüfungen und Messungen durch den Stand aus der Datei; gespeicherte Berichte bleiben. Hat die Datei weniger Messungen als das Gerät, warnt die App

### 2. Lautsprecher & Plan (Tabs „Lautsprecher“ und „Plan“)

- Lautsprecher manuell anlegen, **importieren** (CSV/XLS) oder **kopieren**
- **Plan importieren:** PDF oder DXF wählen, Präfix der Bezeichnungen angeben (Standard `LS`, mehrere mit Komma)
  - **PDF:** Die App listet Beschriftungen, die mehrfach mit gleichem Aufbau vorkommen (z. B. `Ba/E-1/EA/LS/4/1/13`, `LS-01`); solche mit dem Präfix sind vorausgewählt. Leerzeichen, die CAD-Programme in Texte einbauen („B a /E - 1“), werden entfernt
  - **Lautsprecher ohne Beschriftung (PDF):** am Plan **„Ähnliche Symbole suchen“** → ein Symbol antippen → alle gleichen Symbole (Farbe, Größe, auch gedreht) werden markiert und auf Wunsch automatisch nummeriert angelegt. Symbole, neben denen schon ein beschrifteter Lautsprecher sitzt, werden nicht doppelt angelegt. Weitere Symbol-Varianten einfach zusätzlich antippen
  - Einzelne Lautsprecher per **Antippen** setzen → automatisch nummeriert (fortlaufend nach der höchsten Nummer, gleiche Stellenzahl)
  - **DXF:** Symbole (Blöcke) auswählen, die Lautsprecher sind; Bezeichnung aus dem Block-Attribut oder dem nächsten Text, sonst automatische Nummer
  - **DWG** bitte vorher im CAD-Programm als PDF oder DXF speichern
- Marker am Plan antippen → umbenennen, messen, verschieben oder vom Plan entfernen
- **Standort automatisch:** Beim Import bekommt jeder Lautsprecher den nächsten Raum aus dem Plan, z. B. „bei Lobby (A.03.02.01)“ (aus dem Raumstempel: Raumnummer, Name, Fläche). Ohne Raumstempel wird der nächste Text im Plan genommen

### 3. Messen (Tab „Messen“)


| Modus | Beschreibung |
|--------|----------------|
| **Aus Liste** | Lautsprecher des aktuellen Projekts wählen (oder am Plan antippen → „Diesen Lautsprecher messen“) |
| **Ad-hoc** | Schnellmessung mit optionaler Bezeichnung/Standort |

Ablauf: Externen Testton an der PA starten → „Messung vorbereiten“ → 3-Sekunden-Countdown → Aufnahme → Ergebnis speichern.

**Orientierung beim Messen:**
- Über der Messung zeigt ein **Planausschnitt**, wo der gewählte Lautsprecher hängt (pinker Ring), mit den Lautsprechern in der Umgebung in ihrer Ergebnisfarbe
- Nach dem Speichern wird der **nächstgelegene ungeprüfte** Lautsprecher gewählt – so läuft man eine Runde durch die Räume statt nach Listenreihenfolge
- **Vom Plan aus messen:** Lautsprecher am Plan antippen → „Diesen Lautsprecher messen“ → nach dem Speichern zurück zum Plan; der gemessene Punkt ist eingefärbt, der nächste in der Nähe ist markiert

### 4. Protokoll & Export

- Alle Messungen der Prüfung einsehen (Liste + Ad-hoc)
- Export als PDF, Word, Excel oder CSV und **Plan mit Prüfvermerk** (grün = bestanden, rot = nicht bestanden, orange = unklar, grau = nicht geprüft)
- Jeder Export wird im Projekt gespeichert

### Instandhaltungsprotokoll (Tab „Protokoll“ → „Instandhaltungsprotokoll ausfüllen“)

Füllt euer PDF-Formular „Instandhaltungsprotokoll für Beschallungsanlagen“ im Original-Layout aus.

- **Vorlage** einmal unter „Einst.“ hochladen – das leere Formular oder ein ausgefülltes vom Vorjahr (alle Einträge und Unterschriften werden ersetzt)
- **Anlagendaten** (Equipment-Nr., Adresse, Ansprechpartner …) liegen beim Projekt, nur einmal eintragen – oder per „Daten aus altem Protokoll übernehmen“ aus dem Vorjahres-PDF lesen
- **Aus der Messung:** Zeile „Lautsprecher / Lautsprecherkreise“ (J/N + „74/76 LS geprüft, 2 ohne Funktion“) und je Lautsprecher ohne Funktion ein Mangel mit Raum
- **Rest** in der App ankreuzen (J / N / NV, Kunde / Fachfirma / Behoben, Bemerkungen, Hinweise, Abschluss). Eine neue Prüfung übernimmt die Werte der letzten als Vorschlag
- Das Formular hat 6 Mängel- und 6 Hinweiszeilen; mehr wird in der letzten Zeile zusammengefasst
- Optional als Anlage: Messprotokoll und Pläne mit Prüfvermerk. Unterschriftsfelder bleiben leer
- Das fertige PDF wird als Bericht im Projekt gespeichert

### 5. Datensicherung (Tab „Einst.“)

Die Daten liegen nur im Browser des Geräts. Safari löscht Daten von Webseiten, die nicht zum Home-Bildschirm hinzugefügt wurden, nach 7 Tagen ohne Nutzung. Deshalb:

- App zum **Home-Bildschirm** hinzufügen bzw. „Speicher schützen“ antippen
- Regelmäßig **Sicherung herunterladen** (eine Datei mit allen Projekten, Plänen und Berichten); auf einem anderen Gerät über **Sicherung wiederherstellen** einspielen

### CSV/XLS-Import

Erwartete Spalten (Header werden automatisch erkannt):

```csv
name,location,note
LS-001,Eingang Nord,
LS-002,Flur 2.OG,Reparatur 2024
```

Im Import-Dialog stehen **Demo-Vorlagen** (CSV/Excel) zum Download bereit.

## Android-App (Capacitor, optional)

```bash
npm run build:native   # Build mit Base / (nicht /Speeky-Tester/)
npx cap add android    # einmalig
npm run cap:sync
npx cap open android
```

Oder: `npm run cap:android`

Einmalig in `android/app/src/main/AndroidManifest.xml` die Mikrofon-Berechtigung ergänzen:

```xml
<uses-permission android:name="android.permission.RECORD_AUDIO" />
<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
```

## Geräte-Hinweise

- Viele Smartphone-Mikrofone filtern oberhalb von **18–20 kHz** – Messungen bei 22 kHz können unzuverlässig sein
- **dB SPL** ohne Kalibriermikrofon ist nur näherungsweise (Kalibrierung unter Einstellungen)
- **iOS:** Mikrofon nur bei aktiver, fokussierter App
- Nach App-Updates ggf. **hart neu laden** (PWA-Cache / Service Worker)

## Technologie

| Bereich | Stack |
|---------|--------|
| Frontend | Vite 8, React 19, TypeScript |
| Persistenz | Dexie (IndexedDB), kein Backend |
| Audio | Web Audio API (FFT) |
| Offline | vite-plugin-pwa |
| Export | jsPDF, docx, SheetJS (xlsx), PapaParse |
| Pläne | pdf.js (Anzeige/Text), pdf-lib (Vermerk), dxf-parser, svg2pdf.js |
| Sicherung | dexie-export-import |
| i18n | Eigene EN/DE-Lösung (`src/i18n/`) |
| Native | Capacitor 8 (optional) |

## Projektstruktur (Kurz)

```
src/
  audio/analyzer.ts      FFT-Messung, SPL-Kalibrierung
  db/index.ts            Dexie-Schema, Migrationen, CRUD
  i18n/                  Übersetzungen EN/DE
  pages/                 Dashboard, Speakers, Plan, Measure, Protocol, Export, Settings
  import/csvXls.ts       Import + Demo-Vorlagen
  export/                PDF, Word, Excel, CSV
  plans/                 Plan-Import (PDF/DXF), Erkennung, Prüfvermerk
  lib/                   Berichte, Sicherung, Speicher, Downloads
```

Ausführlicher Kontext für Entwicklung/KI: siehe [`CLAUDE.md`](CLAUDE.md).

## Befehle

```bash
npm run dev          # Dev-Server (--host, Port 5173)
npm run build        # Produktions-Build
npm run preview      # Build lokal testen (Port 4173)
npm run lint         # ESLint
npm test             # Unit-Tests (Vitest)
npm run build:pages  # Build für GitHub Pages
npm run build:native # Build für die Android-App
npm run cap:android  # Android Studio öffnen
```
