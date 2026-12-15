# Speeky-Tester – Projektkontext für Claude Code

Offline-fähige **PWA zur Lautsprecher-Prüfung**. Die App misst über das Gerätemikrofon,
ob ein **extern abgespielter** Hochfrequenz-Testton (typ. 17–22 kHz, für Menschen meist
unhörbar) messbar ist, und protokolliert die Pegel. Der Ton wird **nicht** von der App
erzeugt – eine externe PA-Anlage spielt ihn ab; die App hört nur zu.

**UI-Sprachen:** Englisch und Deutsch (Umschalter im Header). Fallback: Englisch.
Browser-Sprache `de*` → initial Deutsch. Code/Bezeichner: Englisch.

## Stack

- **Vite 8 + React 19 + TypeScript** (strict, `tsc -b` im Build)
- **Dexie 4** über IndexedDB (`src/db/index.ts`) – gesamte Persistenz, kein Backend
- **Web Audio API** (`AnalyserNode`, FFT) für die Messung
- **vite-plugin-pwa** (`registerType: autoUpdate`, Workbox) – offline nach erstem Laden
- **Export:** jsPDF + jspdf-autotable (PDF), `docx` (Word), SheetJS/`xlsx` (Excel-Export + XLS-Import), PapaParse (CSV)
- **Capacitor 8** (optional) für native Android-Verpackung
- **react-router-dom 7** – Routing mit `basename` aus `import.meta.env.BASE_URL`
- **i18n:** eigene Lösung ohne Library (`src/i18n/`)

Es gibt **kein Backend**. Unit-Tests mit **Vitest** (`npm test`) für Messlogik, CSV und Plan-Erkennung (PDF-Texte, DXF). Alles läuft client-seitig im Browser.

## Befehle

```bash
npm run dev          # Dev-Server mit --host (LAN-Zugriff), Port 5173
npm run build        # tsc -b && vite build
npm run preview      # Prod-Build lokal testen, Port 4173
npm run lint         # ESLint
npm test             # Vitest (Unit-Tests)
npm run build:pages  # Build für GitHub Pages (= build, Base /Speeky-Tester/)
npm run build:native # Build mit Base / (--mode native) für Capacitor
npm run cap:android  # build:native + cap sync + Android Studio öffnen
```

`vite.config.ts` setzt `base` aus `process.env.BASE_PATH` (Default `/Speeky-Tester/`).

**Deployment:** Push auf `main` → GitHub-Workflow (`.github/workflows/deploy-pages.yml`)
baut und veröffentlicht auf Branch `gh-pages` → https://huberion.github.io/Speeky-Tester/

## Architektur / Verzeichnisse

```
src/
  audio/analyzer.ts           AudioAnalyzer, FFT, SPL-Kalibrierung, formatFrequencyBand
  db/index.ts                 Dexie-Schema v4, Migrationen, CRUD
  types/index.ts              Zentrale Typen (Datenmodell)
  hooks/useSession.ts         Aktive Prüfung + Projekt (localStorage-Pointer)
  i18n/
    translations.ts           Alle UI-/Export-Strings EN + DE
    core.ts                   translate, useT, tGlobal, fmtDateTime, localeFor
    LanguageProvider.tsx      React-Provider + Sprachpersistenz
  pages/
    DashboardPage.tsx         Projekt-Startseite: Projekt, Prüfungen, Fortschritt, Berichte
    SpeakersPage.tsx          Lautsprecherliste des Projekts
    PlanPage.tsx              Plan anzeigen, importieren, Lautsprecher setzen, Vermerk-Export
    MeasurePage.tsx           Listen- und Ad-hoc-Messung (?speaker=ID, ?mode=adhoc)
    ProtocolPage.tsx          Messprotokoll der Prüfung + Export
    MaintenancePage.tsx       Instandhaltungsprotokoll ausfüllen (/maintenance)
    SettingsPage.tsx          Defaults, SPL-Kalibrierung, Datensicherung
  components/
    Layout.tsx                Navigation + Sprachumschalter
    ImportModal.tsx           CSV/XLS-Import (projektgebunden)
    PlanImportModal.tsx       Plan-Import: Datei → Präfix/Symbole → Vorschau → Import
    PlanViewer.tsx            PDF-Canvas / DXF-SVG mit Zoom und Markern
    ProjectModal.tsx | ProjectSwitchModal.tsx | ReportsList.tsx | ExportSection.tsx
  import/csvXls.ts            Parsen, Spalten-Mapping, Demo-Vorlagen, Duplikat-Warnung
  export/
    buildExportData.ts        Export-Daten aggregieren
    pdf.ts | docx.ts | csv.ts | xlsx.ts   liefern jeweils einen Blob (build*)
  plans/
    detect.ts                 Bezeichnungen finden (Präfix-Regex, Muster), labelKey, Auto-Nummerierung
    symbols.ts                Symbolsuche in PDF-Vektordaten („Ähnliche Symbole suchen“)
    rooms.ts                  Raumstempel / Ortsnamen als Standort
  maintenance/
    model.ts                  Instandhaltungsprotokoll: Zeilen, Messergebnisse übernehmen
    pdfForm.ts                PDF-Formular ausfüllen / auslesen (pdf-lib)
    report.ts                 Protokoll + Anlagen erzeugen und als Bericht speichern
    pdf.ts                    pdf.js (lazy): öffnen, Seite zeichnen, Texte mit Position
    dxf.ts                    DXF → SVG + Blöcke/Attribute/Texte, Kandidaten
    importPlan.ts             Datei analysieren, Lautsprecher anlegen/verknüpfen
    stamp.ts                  Prüfvermerk: PDF via pdf-lib, DXF via SVG → jsPDF/svg2pdf
    exportPlan.ts             Marker-Status je Lautsprecher, Plan-Bericht speichern
  lib/
    measurementDisplay.ts     Ad-hoc vs. Listen-Anzeige, Export-Präfix
    reports.ts                Tabellen-Berichte erzeugen, speichern, herunterladen
    backup.ts                 Sicherung (dexie-export-import) herunterladen/einspielen
    projectTransfer.ts        einzelnes Projekt als Datei weitergeben / importieren
    storage.ts                navigator.storage.persist / estimate
    download.ts               downloadBlob, safeFilename, formatDateDmy (TT.MM.JJJJ)
    nextSpeaker.ts            nächster ungeprüfter Lautsprecher (räumlich)
```

Routing in `src/App.tsx`. Das **Dashboard** ist die Projekt-Startseite (Projekt wechseln/anlegen,
Prüfungen, Berichte). Lautsprecher gehören zum **Projekt**, Messungen zur **Prüfung**.

## Mehrsprachigkeit (i18n)

- **Standardsprache:** Englisch. Deutsch umschaltbar im Header.
- Persistenz: `localStorage` Key `lang`. Initial: gespeicherte Sprache, sonst Browser (`de*` → Deutsch).
- **Komponenten:** `const { t, lang, setLang } = useT();` → `t('bereich.key', { var })`
- **Außerhalb React** (db, export, lib): `tGlobal('key')`, `fmtDateTime()`, `fmtDateNow()`, `localeFor()`
- **Neue Strings:** immer in `translations.ts` unter `resources.en` **und** `resources.de` eintragen.
- **Keine hardcodierten UI-Strings** in Komponenten/Exporten – fehlende Keys fallen auf EN, dann Key-String zurück.
- Ad-hoc-Defaults: `measure.adhocUnlabeled`, Export-Präfix: `doc.adhocPrefix` via `formatAdhocExportName()`.

## Datenmodell (Dexie, DB-Name `speeky-tester`, **Version 4**)

Tabellen: `projects`, `speakers`, `sessions`, `measurements`, `plans`, `reports`, `calibration`, `appSettings`.
Typen in `src/types/index.ts`. Im Code heißt eine Prüfung weiterhin `TestSession`/`session`.

| Entität | Beschreibung |
|---------|--------------|
| **Project** | Objekt/Gebäude: `name`, `site?`. Enthält Lautsprecher, Pläne, Prüfungen, Berichte |
| **Speaker** | Gehört zu einem **Projekt** (`projectId`): `name`, `location`, `note?`, `position?` (`planId`, `page`, `x`, `y` normiert 0..1, Ursprung oben links). `sessionId` nur noch Altbestand |
| **TestSession** (Prüfung) | Gehört zu einem Projekt, eingefrorene `settings` (Frequenz, Toleranz, SNR-Schwelle, Dauer) aus `appSettings` |
| **Measurement** | Ergebnis einer Prüfung. Entweder `speakerId` (Liste) **oder** Ad-hoc (`adhocLabel?`, `adhocLocation?`) |
| **Plan** | Originaldatei als `Blob` (`kind` `pdf`/`dxf`), bei DXF zusätzlich gerendertes `svg`, `pageCount` |
| **Report** | Gespeicherter Export (`kind` pdf/docx/xlsx/csv/plan/maintenance) als `Blob`, zu Projekt + Prüfung |
| **Calibration** | Optionaler SPL-Offset (Singleton) |
| **AppSettings** | Globale Defaults (Singleton) |

### Konventionen

- **Aktive Prüfung:** ID in `localStorage` (`activeSessionId`); das Projekt ergibt sich daraus. `ensureDefaultSession()` legt bei Bedarf Projekt + Prüfung an. `activateProject(id)` aktiviert die neueste Prüfung des Projekts.
- **`deleteProject(id)`:** löscht kaskadierend Prüfungen, Messungen, Lautsprecher, Pläne und Berichte (Transaktion).
- **`deleteSession(id)`:** löscht Messungen und Berichte der Prüfung; Lautsprecher und Pläne bleiben.
- **`deleteSpeaker(id)`:** löscht auch die Messungen dieses Lautsprechers. Ältere verwaiste Messungen zeigt `getMeasurementDisplay` als „(gelöschter Lautsprecher)“.
- **`deletePlan(id)`:** entfernt die `position` der Lautsprecher auf diesem Plan, Lautsprecher bleiben.
- **Migration v3→v4:** Jede bestehende Sitzung wird ein eigenes Projekt (Name = Sitzungsname), ihre Lautsprecher wandern dorthin.
- **Migration v2→v3:** Neue Messlogik → alte SPL-Kalibrierung wird gelöscht. Alte Messungen bleiben, ihre dB-Werte sind nach der alten (falschen) Rechnung entstanden.
- **Migration v1→v2:** Globale Lautsprecher werden der aktiven/ersten Sitzung zugeordnet. Bei Schema-Änderungen `version()` erhöhen + `upgrade()`.
- **Upsert pro Lautsprecher:** `addMeasurement()` überschreibt existierende Messung für `[sessionId+speakerId]`. Ad-hoc-Messungen werden immer neu angelegt.
- **Datumsangaben** im Plan-Vermerk und in Dateinamen ohne Uhrzeit (`formatDateDmy`).
- **Defaults:** 19000 Hz, ±50 Hz Toleranz, Pass-SNR 6 dB, Dauer 5000 ms (`DEFAULT_SETTINGS` in `db/index.ts` – bei Änderung alle Stellen prüfen).

### Wichtige DB-Funktionen

```text
getAllProjects / getProject / createProject(name, site?, copyFromProjectId?) / updateProject / deleteProject
getSpeakersForProject(projectId) / getSpeakersForSession(sessionId) / setSpeakerPosition
getSessionsForProject(projectId) / createSession(projectId, name?) / deleteSession(id)
getMeasurementsForSession(sessionId) / addMeasurement / updateMeasurement / deleteMeasurement
getPlansForProject / addPlan / deletePlan
addReport / getReportsForProject / deleteReport
activateProject(projectId) / ensureDefaultSession()
getAppSettings / saveAppSettings / getCalibration / saveCalibration / clearCalibration
```

## Pläne (`src/plans/`)

- **Formate:** PDF (pdf.js, lazy geladen) und DXF (dxf-parser + eigener ATTRIB-Scanner). **DWG** wird nicht gelesen (einzige Bibliothek LibreDWG ist GPL) → Hinweis, als PDF/DXF speichern.
- **Beschriftungs-Muster (PDF):** `findLabelPatterns` gruppiert Texte nach Aufbau (`textShape`: Leerraum weg, Ziffern → `#`), nur Gruppen mit ≥ 2 verschiedenen Werten; Muster mit dem Präfix sind vorausgewählt. Echte Pläne nutzen z. B. `Ba/E-1/EA/LS/4/1/13` – das einfache Präfix-Regex findet so etwas nicht.
- **Symbolsuche (PDF, `symbols.ts`):** Operatorliste von pdf.js → Teilpfade (CAD fasst viele Symbole in einen Pfad, daher Teilung an jedem moveTo) → gleichfarbige Teile zu Gruppen ≤ 10 pt (nächste Nachbarn zuerst, damit gestrichelte Leitungen nicht alles verketten) → ähnlich = gleiche Farbe, Größe ±30 % (auch 90° gedreht), ähnliche Teilezahl. Farbige Teile haben Vorrang vor grauen (Grundriss, als Striche gezeichnete Schrift). `unclaimedMatches` ordnet vorhandenen Lautsprechern je ein Symbol bis 12 pt zu.
- **Erkennung:** Präfix(e) aus dem Import-Dialog (Default `LS`, localStorage `planLabelPrefix`), Regex `buildLabelRegex`. `labelKey()` macht `LS-01`, `ls 1`, `LS_001` gleich → bestehende Lautsprecher werden verknüpft statt dupliziert. In PDFs zerlegte Texte („LS-“ + „03“) werden in `labelsFromTexts` zusammengefügt.
- **Auto-Nummerierung** (`assignAutoNames`): Lesereihenfolge, weiter nach der höchsten vorhandenen Nummer, Stellenzahl wie die vorhandenen (`numberDigits`, sonst 3). Gezählt werden nur einfache Namen wie `LS-012`, nicht `LS3.6.11` oder `…/LS/4/1/13`.
- **Vermerk** (`stamp.ts`): „LS-03 · geprüft am TT.MM.JJJJ“ unter dem Punkt, Farbe nach Status, Legende unten links. PDF: pdf-lib zeichnet in die Originalseite (berücksichtigt Seitendrehung über die pdf.js-Viewport-Matrix). DXF: SVG + Marker → jsPDF/svg2pdf.

## Instandhaltungsprotokoll (`src/maintenance/`)

- Füllt das PDF-Formular „Instandhaltungsprotokoll für Beschallungsanlagen V2.2023“ per pdf-lib (`pdfForm.ts`). Feldnamen fest verdrahtet: Kopf (`EquipmentNumber`, `SiteNameAndNumber` …), Zeilen `1..18` (`{n}TestedState`, `{n}Comment`, `{n}ExecutionModeCustomer/Specialist`, `{n}Done`; Zeile 11 hat `Battery`/`Ah`, 17/18 `1Activity`/`2Activity`), Mängel `L1..L6*`, Hinweise `H1..H6*`, `Offer`, `PoweredOff`, `change battery`, `ExpertName`, `CustomerPersonName`, `SignedDate`.
- **J/N/NV** und **K/F** werden nach **Position** (x) zugeordnet, nicht nach Namen: Im Original heißt das Feld unter „K“ `…ResponsibleSpecialist`.
- Alle bekannten Felder werden gesetzt oder geleert, alte Unterschriften (`/V`, `/AP`) entfernt → ein ausgefülltes Vorjahres-PDF taugt als Vorlage. Text wird auf WinAnsi gefiltert (`winAnsiSafe`).
- Daten: Vorlage in `AppSettings.maintenanceTemplate`, Kopfdaten in `Project.maintenance`, Protokoll in `TestSession.maintenance` (keine Indizes → keine Schema-Version nötig). `saveAppSettings` führt zusammen, damit die Vorlage nicht verloren geht.
- `model.ts`: `applyMeasurements` (Zeile 2 + Mängel je Lautsprecher ohne Funktion), `protocolFromPrevious` (Vorschlag aus letzter Prüfung, ohne „behoben“), `fitToRows` (6 Zeilen).
- Bericht: `report.ts` → `Report.kind = 'maintenance'`, Anlagen per `copyPages` (Messprotokoll-PDF, `buildStampedPlan`).

## Orientierung beim Messen

- **Ortsnamen** (`plans/rooms.ts`): `findRoomStamps` erkennt Raumstempel (Fläche `148.20m2` + Raumnummer `A.03.02.01` + Name in der Nähe; der Name ist der Text neben der Nummer, nicht der Bodenbelag neben der Fläche). `nearestPlaceName` nimmt den nächsten Stempel, sonst den nächsten „ortsartigen“ Text. Ergebnis landet als `location` („bei Lobby (A.03.02.01) · Plan“) beim Import, beim Antippen und bei der Symbolsuche.
- **Nächster Lautsprecher** (`lib/nextSpeaker.ts`): nächstgelegener ungeprüfter auf derselben Planseite, dann gleicher Plan, dann Listenreihenfolge.
- **Planausschnitt** (`components/PlanSnippet.tsx`): zeichnet nur den sichtbaren Ausschnitt (`renderPdfWindow`, pdf.js-Viewport mit Offset) – wenig Speicher, wichtig auf dem iPhone.
- **Vom Plan messen:** `/measure?speaker=ID&from=plan` → nach dem Speichern `/plan?speaker=NÄCHSTER&measured=ID` (Ergebnis-Hinweis, Plan zoomt und zentriert über `PlanViewer.focus`).

## iPhone / ältere Browser

- pdf.js wird als **`legacy`-Build** geladen (die normale Ausgabe setzt die neuesten Browser voraus).
- Keine Regex-Lookbehinds `(?<…)` (Safari erst ab 16.4), kein `color-mix()` in CSS.

## Datensicherung

- `main.tsx` ruft `navigator.storage.persist()` auf. Ohne Schutz löscht Safari IndexedDB nicht installierter Seiten nach 7 Tagen – vermutliche Ursache „Messungen weg“.
- `lib/backup.ts`: Export/Import der ganzen DB inkl. Blobs (dexie-export-import). Wiederherstellen ersetzt alle Daten.
- `lib/projectTransfer.ts`: **ein** Projekt als Datei weitergeben (`type: 'speeky-tester/project'`, `version` 1; Pläne base64). Import legt ein neues Projekt an (neue IDs, Verweise Plan/Lautsprecher/Prüfung/Messung/Mängel umgeschrieben, Name bei Gleichheit „(2)“). Wiedererkennung über `Project.uid` (geräteübergreifend, beim Export nachgetragen; Altdateien: `createdAt` + Name): `findSameProject` → Dialog „aktualisieren“ (`replaceProject`: Inhalt ersetzen, Projekt-ID und Berichte bleiben, Berichte per Prüfungs-`createdAt` umgehängt) oder „Kopie“ (`importProject(file, true)`, neue `uid`). DB-Test mit `fake-indexeddb`. Berichte werden nicht mitgegeben. Am Touch-Gerät `navigator.share`, sonst Download. Daten bleiben nur auf den Geräten – Vorgabe: Kundendaten nur auf verwalteten Firmengeräten, kein Server.

## Messlogik (`src/audio/analyzer.ts`)

- `FFT_SIZE = 8192`. Mikrofon **ohne** `echoCancellation`/`noiseSuppression`/`autoGainControl`.
- **Daten:** `getFloatFrequencyData` (echte dB-Werte). Plus `SINE_CORRECTION_DB` (≈ +13,6 dB für Blackman-Fenster + einseitiges Spektrum), damit ein Sinus in dBFS angezeigt wird. **Nicht** `getByteFrequencyData` verwenden – das ist schon dB-skaliert und war früher doppelt logarithmiert.
- Die reine Rechnung steckt in `analyzeSpectrum()` (ohne Web Audio, getestet in `analyzer.test.ts`).
- **Pegel:** stärkster Bin im Zielband `frequencyHz ± toleranceHz` – unabhängig von der Toleranzbreite.
- **Rauschboden:** Median der Bins neben dem Band (4 Bins Abstand wegen Fenster-Leakage, je Seite mind. 16 Bins).
- **SNR** = `levelDbfs − noiseFloorDbfs`. **Erkannt:** `snrDb ≥ DETECTION_SNR_DB` (6 dB).
- **`measure()`:** ~50 ms Polling über `durationMs`; Ergebnis aus dem **über die Leistung gemittelten Spektrum** (`SpectrumAverager`) – Rauschen mittelt sich heraus, reines Rauschen ergibt SNR ≈ 0–2 dB. `peakDbfs` = lautester Frame, `avgDbfs` = Leistungsmittel der Frames. Abbrechbar per `AbortSignal`.
- **Status (`classifyResult`):** `inconclusive` wenn Band über Nyquist; `pass` wenn erkannt und `snrDb ≥ passSnrThreshold`; `inconclusive` wenn nicht erkannt und `snrDb < 3`; sonst `fail`.
- **SPL:** `applySplCalibration()` addiert Offset; ohne Kalibrierung `levelDbSpl` = `undefined`.

## Messablauf UI (`pages/MeasurePage.tsx`)

Zwei Modi: **`list`** (Lautsprecher aus der Projektliste) und **`adhoc`** (Schnellmessung).
Phasen: `select → countdown (3 s) → measuring → result`.

Nach Speichern im Listen-Modus: automatisch nächster ungetesteter Lautsprecher.
`AudioAnalyzer` in `useRef`, beim Unmount `stop()`.

URL-Parameter: `/measure?mode=adhoc` für direkten Ad-hoc-Start.

## Import / Export

**Import** (`import/csvXls.ts`):
- Spalten `name`, `location`, optional `note` (DE/EN-Header werden erraten)
- `downloadDemoCsv()` / `downloadDemoXlsx()` – lokalisierte Vorlagen
- Import immer ins **aktuelle Projekt** (`ImportModal` erhält `projectId`)

**Export** (`export/`):
- Formate: PDF, Word, Excel, CSV und Plan mit Prüfvermerk; jeder Export wird als `Report` gespeichert (`lib/reports.ts`)
- Sprache der Export-Texte folgt `tGlobal()` / aktueller UI-Sprache
- Ad-hoc-Einträge: `[Ad-hoc]`-Präfix via `formatAdhocExportName()`

## Wichtige Stolpersteine

| Thema | Detail |
|-------|--------|
| Mikrofon | Braucht **HTTPS** oder `localhost`. LAN-IP (`http://192.168.x.x`) → iOS blockiert Messung |
| Ultraschall | Viele Mikrofone filtern >18–20 kHz – kein Software-Bug |
| iOS | Mikrofon nur bei aktiver App |
| Routing | Default-Base `/Speeky-Tester/` – Router-`basename` aus `BASE_URL` |
| PWA-Cache | Nach Deploy ggf. hart neu laden |
| Bundle | ~1,6 MB JS (SheetJS) – für Feld-PWA akzeptabel |

## CSV/XLS-Import

`guessColumnMapping()` erkennt u. a. `name`/`bezeichnung`/`lautsprecher`, `standort`/`location`/`raum`, `notiz`/`note`.
Zeilen ohne `name` werden verworfen. `findDuplicateWarnings()` warnt bei Name+Standort-Dubletten (Import trotzdem möglich).

## Speaker Copy (`SpeakersPage.handleCopy`)

Kopiert Lautsprecher im selben Projekt mit suffix `(Copy)` / `(Kopie)` – lokalisiert via `speakers.copySuffix`.
Nummerierung bei mehrfachen Kopien: `(Copy 2)`, `(Copy 3)` … Regex strippt vorhandene Suffixe vor Neuberechnung.

## Was bei Änderungen beachten

1. Neue UI-Texte → `translations.ts` (EN + DE)
2. Datenmodell-Änderung → Dexie `version()` + Migration
3. Default-Werte → `DEFAULT_SETTINGS` in `db/index.ts` und ggf. `SettingsPage`
4. Export-Spalten → `doc.col.*` Keys + alle vier Export-Module
5. README und diese Datei bei größeren Features aktualisieren
