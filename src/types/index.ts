export type MeasurementStatus = 'pass' | 'fail' | 'inconclusive';

export interface SessionSettings {
  defaultFrequency: number;
  frequencyToleranceHz: number;
  passSnrThreshold: number;
  defaultDurationMs: number;
}

/** Projekt = Objekt/Gebäude. Enthält Lautsprecher, Pläne, Prüfungen und Berichte. */
export interface Project {
  id?: number;
  name: string;
  site?: string;
  createdAt: string;
  /**
   * Geräteübergreifende Kennung: bleibt beim Weitergeben als Datei gleich, damit ein
   * zurückgegebenes Projekt wiedererkannt und aktualisiert werden kann (kein Index).
   */
  uid?: string;
  /** Kopfdaten für das Instandhaltungsprotokoll (Equipment-Nr., Adresse, Ansprechpartner …). */
  maintenance?: MaintenanceHeader;
}

export interface MaintenanceHeader {
  equipmentNumber?: string;
  contractNumber?: string;
  siteNumber?: string;
  /** Zweite Zeile „Firma / Objekt“ (die erste ist der Projektname). */
  siteName2?: string;
  street?: string;
  city?: string;
  contactName?: string;
  phone?: string;
  mail?: string;
  panelType?: string;
}

/** Geprüft: J = ja/in Ordnung, N = nein/Mangel, NV = nicht vorhanden. */
export type CheckState = 'J' | 'N' | 'NV';

/** Eine Zeile „Durchgeführte Tätigkeiten“ im Instandhaltungsprotokoll. */
export interface MaintenanceRow {
  state?: CheckState;
  comment?: string;
  /** Mängelbehebung durch Kunde / Fachfirma, behoben. */
  customer?: boolean;
  specialist?: boolean;
  done?: boolean;
  /** Nur für die freien Zeilen 17 und 18: Bezeichnung der Tätigkeit. */
  activity?: string;
}

export interface MaintenanceDefect {
  id: string;
  text: string;
  /** Gesetzt, wenn der Mangel aus einer Messung stammt (Lautsprecher ohne Funktion). */
  speakerId?: number;
  responsibleSpecialist?: boolean;
  responsibleCustomer?: boolean;
  executionMaintenance?: boolean;
  executionDirectLabor?: boolean;
  fromLast?: string;
}

/** Ausgefülltes Instandhaltungsprotokoll einer Prüfung. */
export interface MaintenanceProtocol {
  /** Datum der Prüfung (ISO, ohne Uhrzeit relevant). */
  date: string;
  measures: { maintenance: boolean; service: boolean; inspection: boolean };
  /** Schlüssel '1'..'18' wie im Formular. */
  rows: Record<string, MaintenanceRow>;
  battery?: string;
  ah?: string;
  defects: MaintenanceDefect[];
  hints: string[];
  offer?: 'yes' | 'no';
  poweredOff?: string;
  nextBatteryChange?: string;
  expertName?: string;
  customerName?: string;
  appendMeasurements: boolean;
  appendPlans: boolean;
}

/** Position eines Lautsprechers auf einem Plan (normalisiert 0..1, Ursprung oben links). */
export interface SpeakerPosition {
  planId: number;
  page: number;
  x: number;
  y: number;
}

export interface Speaker {
  id?: number;
  projectId: number;
  /** Nur noch für Altdaten (vor Projekten gehörten Lautsprecher zu einer Sitzung). */
  sessionId?: number;
  name: string;
  location: string;
  note?: string;
  position?: SpeakerPosition;
  createdAt: string;
}

/** Prüfung (früher „Sitzung“): ein Prüftermin innerhalb eines Projekts. */
export interface TestSession {
  id?: number;
  projectId: number;
  name: string;
  /** Altdaten – der Standort liegt jetzt am Projekt. */
  site?: string;
  createdAt: string;
  settings: SessionSettings;
  maintenance?: MaintenanceProtocol;
}

export type PlanKind = 'pdf' | 'dxf';

export interface Plan {
  id?: number;
  projectId: number;
  name: string;
  kind: PlanKind;
  /** Originaldatei (PDF bzw. DXF). */
  file: Blob;
  /** Für DXF: vorberechnete SVG-Darstellung. */
  svg?: string;
  pageCount: number;
  createdAt: string;
}

export type ReportKind = 'pdf' | 'docx' | 'xlsx' | 'csv' | 'plan' | 'maintenance';

/** Gespeicherter Bericht – damit erzeugte Exporte später wieder auffindbar sind. */
export interface Report {
  id?: number;
  projectId: number;
  sessionId: number;
  kind: ReportKind;
  filename: string;
  blob: Blob;
  createdAt: string;
}

export interface Measurement {
  id?: number;
  sessionId: number;
  speakerId?: number;
  adhocLabel?: string;
  adhocLocation?: string;
  frequencyHz: number;
  frequencyToleranceHz?: number;
  durationMs: number;
  timestamp: string;
  detected: boolean;
  levelDbfs: number;
  noiseFloorDbfs: number;
  snrDb: number;
  peakDbfs: number;
  avgDbfs: number;
  levelDbSpl?: number;
  status: MeasurementStatus;
  notes?: string;
  deviceInfo: string;
}

export interface Calibration {
  id?: number;
  offsetDbSpl: number;
  referenceDbfs: number;
  referenceDbSpl: number;
  updatedAt: string;
}

export type ThemePreference = 'system' | 'light' | 'dark';

export interface AppSettings {
  id?: number;
  defaultFrequency: number;
  frequencyToleranceHz: number;
  passSnrThreshold: number;
  defaultDurationMs: number;
  theme?: ThemePreference;
  /** Leeres (oder altes ausgefülltes) Instandhaltungsprotokoll als PDF-Formular. */
  maintenanceTemplate?: Blob;
  maintenanceTemplateName?: string;
  /** „Name Fachperson in Blockschrift“ – Vorschlag für neue Protokolle. */
  expertName?: string;
}

export interface LiveFrame {
  levelDbfs: number;
  noiseFloorDbfs: number;
  snrDb: number;
  detected: boolean;
  spectrum: number[];
}

export interface MeasurementResult {
  detected: boolean;
  levelDbfs: number;
  noiseFloorDbfs: number;
  snrDb: number;
  peakDbfs: number;
  avgDbfs: number;
  levelDbSpl?: number;
  status: MeasurementStatus;
}

export interface ExportRow {
  speakerName: string;
  location: string;
  frequencyHz: number;
  frequencyToleranceHz: number;
  detected: boolean;
  levelDbfs: number;
  noiseFloorDbfs: number;
  snrDb: number;
  peakDbfs: number;
  avgDbfs: number;
  levelDbSpl?: number;
  status: MeasurementStatus;
  timestamp: string;
  notes: string;
}

export interface ExportData {
  projectId: number;
  projectName: string;
  sessionName: string;
  sessionSite?: string;
  exportDate: string;
  totalSpeakers: number;
  passCount: number;
  failCount: number;
  inconclusiveCount: number;
  calibrationActive: boolean;
  deviceInfo: string;
  appVersion: string;
  rows: ExportRow[];
}
