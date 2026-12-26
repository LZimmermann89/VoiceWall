/**
 * Zentrale Steuerung des STT-Kernpfads im Main-Prozess.
 *
 * Bindet zusammen: Einwilligung, OS-Mikrofonberechtigung, Modell-Praesenz und
 * -Download, Whisper-utilityProcess, das versteckte Capture-Fenster und die
 * Status-/Event-Kommunikation mit dem Hauptfenster.
 *
 * Datenfluss Aufnahme:
 *   Capture-Fenster (PCM) --IPC--> hier: RMS berechnen (Pegel), den PCM-Chunk an
 *   die Engine uebergeben. Die Engine macht VAD-Endpointing und Transkription.
 *   Ergebnis kommt als Event zurueck und geht an das Hauptfenster.
 *
 * Kein Audio auf Platte: PCM existiert nur als ArrayBuffer im RAM. Der Main-
 * Prozess haelt selbst keinen Audiopuffer; nur die Engine akkumuliert das
 * laufende Segment und nullt es nach jeder Transkription.
 */
import { app, BrowserWindow, ipcMain, type IpcMainEvent } from 'electron';
import { z } from 'zod';
import {
  dictationLanguageSchema,
  modelIdSchema,
  type AccessibilityState,
  type AppStatus,
  type AufbereitungConfig,
  type DictationFlowStateView,
  type DictationLanguage,
  type HotkeyStatus,
  type NotizHotkeyStatus,
  type MicrophoneState,
  type ModelDetailsResult,
  type UiLanguage,
} from '../../shared/schema';
import { createCaptureWindow } from '../audio/capture-window';
import { rmsFromInt16 } from '../../shared/pcm';
import {
  CONSENT_TEXT_VERSION,
  isConsentCurrent,
  readConsent,
  recordConsent,
} from '../consent/consent-store';
import { readGlobalConfig } from '../config/config-store';
import { texte } from '../i18n';
import { IpcChannel } from '../ipc/channels';
import type { Logger } from '../log/logger';
import {
  ALL_MODEL_DESCRIPTORS,
  MODEL_CATALOG,
  modelLabelFor,
  whisperDescriptorForLanguage,
  type ModelId,
  type WhisperModelChoice,
} from '../model/model-catalog';
import {
  ensureModel,
  getModelStatuses,
  removeModelFile,
  type SourceFallbackInfo,
} from '../model/model-store';
import { ensureMicrophoneAccess } from '../permission/microphone';
import {
  DEFAULT_ENGINE_TUNING,
  WhisperEngineManager,
  type DictationContext,
  type TranscriptEvent,
} from '../whisper/engine-manager';

export interface OrchestratorDeps {
  readonly userDataPath: string;
  readonly logger: Logger;
  /** Liefert das Hauptfenster fuer Status-/Event-Versand. */
  readonly getMainWindow: () => BrowserWindow | null;
  /** Aktiviert den Dev-/Test-PCM-Injektionskanal. */
  readonly enableTestIpc: boolean;
  /** GPU nutzen (macOS Metal). */
  readonly useGpu: boolean;
}

/**
 * Statusanteile des systemweiten Diktats. Liefert der FlowController per
 * Provider; solange keiner registriert ist, gelten neutrale Defaults.
 */
export interface FlowStatus {
  readonly flowState: DictationFlowStateView;
  readonly hotkey: HotkeyStatus;
  /** Optionaler Schnellnotiz-Hotkey (Diktat nur speichern). */
  readonly notizHotkey: NotizHotkeyStatus;
  readonly accessibility: AccessibilityState;
  readonly lastTranscript: string | null;
  readonly clipboardRestoreEnabled: boolean;
  /** Schalter der Textaufbereitung (Stufe 1, globale Konfig). */
  readonly aufbereitung: AufbereitungConfig;
  /** Sprache der Oberflaeche (globale Konfig). */
  readonly uiLanguage: UiLanguage;
}

const DEFAULT_FLOW_STATUS: FlowStatus = {
  flowState: 'idle',
  hotkey: { accelerator: '', registered: false },
  notizHotkey: { accelerator: null, registered: false },
  accessibility: 'not-applicable',
  lastTranscript: null,
  clipboardRestoreEnabled: true,
  aufbereitung: {
    zeichensetzung: true,
    fuellwoerterEntfernen: true,
    wortdopplungenEntfernen: false,
    sprachkommandos: false,
    zielanwendung: false,
    zielanwendungStarten: false,
    mailbefehl: false,
  },
  uiLanguage: 'de',
};

/**
 * So lange darf die Engine beim Abschluss ohne jedes Lebenszeichen sein, bis
 * sie als haengend gilt. Solange sie rechnet, wird unbegrenzt gewartet.
 */
const STILLSTAND_MS = 120_000;

/**
 * Ausgang eines Diktats: vollstaendig verschriftet, das Ende fehlt oder
 * unterwegs ging ein Stueck verloren (z. B. Engine-Absturz bei der Aufnahme).
 */
export type DiktatAbschluss = 'vollstaendig' | 'ende-fehlt' | 'stueck-fehlt';

/**
 * Was der Nutzer waehrend eines Diktats sofort erfahren muss. Gemeldet wird nur
 * bei laufendem Diktat, nie bei einer Testaufnahme.
 */
export type DiktatEreignis =
  /** Das Mikrofon ist offen, ab jetzt zaehlt jedes Wort. */
  | { readonly art: 'aufnahme-laeuft' }
  /** Das Mikrofon liess sich nicht oeffnen. */
  | { readonly art: 'mikrofon-fehler'; readonly meldung: string }
  /** Das Mikrofon ist mitten in der Aufnahme weggefallen. */
  | { readonly art: 'mikrofon-weg' }
  /** Die Erkennung ist abgestuerzt; bis `erkennung-bereit` geht Ton verloren. */
  | { readonly art: 'erkennung-neustart' }
  | { readonly art: 'erkennung-bereit' }
  /** Die Erkennung laesst sich nicht wieder starten. */
  | { readonly art: 'erkennung-ausgefallen' }
  /** So viel Ton ist nach dem Stopp noch zu verschriften. */
  | { readonly art: 'rueckstand'; readonly restMs: number };

/**
 * So lange darf das Aufnahmefenster fuer seinen letzten Ton brauchen. Es
 * antwortet in Millisekunden; die Frist greift nur, wenn es haengt.
 */
const STOPP_BESTAETIGUNG_MS = 1000;

/**
 * Fehler-DETAILS des Capture-Fensters: nur begrenzte Strings. Das
 * Capture-Fenster sendet nur noch das technische Detail
 * (getUserMedia-Fehlertext); die nutzersichtbare Meldung baut der Main-
 * Prozess aus dem Katalog (UI-Sprache).
 */
const captureErrorSchema = z.string().min(1).max(1000);

export class DictationOrchestrator {
  private consentGranted = false;
  private consentLoaded = false;
  /** Whisper-Modellwahl (globale Konfig; Wizard-Schritt Modell). */
  private modelChoice: WhisperModelChoice = 'q5_0';
  private microphoneState: MicrophoneState = 'not-checked';
  private engineReady = false;
  private dictationActive = false;
  /**
   * Zaehlt bei jedem Stopp, jedem Abbruch und beim Beenden weiter. Ein Start
   * merkt sich den Stand und vergleicht ihn nach jedem Warten: Ist er
   * ueberholt, darf das Mikrofon nicht mehr anlaufen.
   */
  private abbruchZaehler = 0;
  /** Hat das Aufnahmefenster das offene Mikrofon seit dem Start bestaetigt? */
  private aufnahmeBestaetigt = false;
  /** Die App wird beendet: keine Engine und keine Aufnahme mehr starten. */
  private beendet = false;
  private lastError: string | null = null;
  private transcriptListener: ((text: string, audioMs: number) => void) | null = null;
  private ereignisListener: ((ereignis: DiktatEreignis) => void) | null = null;
  /** Wartet auf die Bestaetigung des Aufnahmefensters, dass aller Ton da ist. */
  private stoppBestaetigt: (() => void) | null = null;
  private flowStatusProvider: (() => FlowStatus) | null = null;
  /**
   * Liefert den Diktat-Kontext der aktiven Firma: feste
   * Diktatsprache plus Initial-Prompt des Fach-Woerterbuchs (Stufe 1).
   * Registriert vom Bootstrap (CompanyManager); solange keiner registriert
   * ist, laeuft die Engine auf Deutsch und ohne Prompt.
   */
  private contextProvider: (() => Promise<DictationContext>) | null = null;
  /** Sprache/Modell, mit der die laufende Engine gestartet wurde. */
  private engineLanguage: DictationLanguage | null = null;
  /** Statusmeldung der Engine in der UI-Sprache (z. B. Modellwechsel). */
  private engineHinweis: string | null = null;

  /** Nummer der juengsten Aufnahme (Diktat oder Testaufnahme). */
  private sitzung = 0;
  /**
   * Aufnahme des laufenden Diktats. Nur ihre Texte gehen an den FlowController;
   * was von einer frueheren Aufnahme verspaetet eintrifft, gehoert nicht dazu.
   */
  private diktat: {
    readonly sitzung: number;
    lueckenhaft: boolean;
    endeFehlt: boolean;
  } | null = null;

  private engine: WhisperEngineManager | null = null;
  /** Reiht Start, Tausch und Entladen der Engine hintereinander ein. */
  private engineKette: Promise<unknown> = Promise.resolve();
  private captureWindow: BrowserWindow | null = null;
  /** Laeuft gerade ein Einzel-Download des Modelle-Reiters (seriell)? */
  private modelDownloadActive = false;

  constructor(private readonly deps: OrchestratorDeps) {}

  /**
   * Faengt unerwartete Fehler eines invoke-Handlers ab: geloggt wird lokal,
   * der Renderer erhaelt NUR eine generische Katalog-Meldung (UI-Sprache),
   * nie einen rohen Stacktrace oder interne Pfade.
   */
  private async guarded(
    action: () => Promise<{ ok: true } | { ok: false; message: string }>,
  ): Promise<{ ok: true } | { ok: false; message: string }> {
    try {
      return await action();
    } catch (error) {
      this.deps.logger.error(
        `Unerwarteter interner Fehler in einem IPC-Handler: ${error instanceof Error ? error.message : String(error)}`,
      );
      return { ok: false, message: texte().generisch.internerFehler };
    }
  }

  /** Registriert alle IPC-Handler des STT-Kerns. */
  register(): void {
    ipcMain.handle(IpcChannel.GetStatus, async () => {
      try {
        return await this.getStatus();
      } catch (error) {
        this.deps.logger.error(
          `Statusabruf fehlgeschlagen: ${error instanceof Error ? error.message : String(error)}`,
        );
        // Nie den rohen Fehler an den Renderer geben: bewusst OHNE cause,
        // damit garantiert nichts Internes ueber IPC serialisiert wird.
        // eslint-disable-next-line preserve-caught-error
        throw new Error(texte().generisch.statusFehler);
      }
    });
    ipcMain.handle(IpcChannel.GrantConsent, () => this.guarded(() => this.grantConsent()));
    // Optionaler Sprach-Parameter (Wizard: die Sprache steht fest, bevor die
    // Firma existiert); ohne Parameter gilt die Sprache der aktiven Firma.
    ipcMain.handle(IpcChannel.PrepareModels, (_event, raw: unknown) => {
      const parsed = dictationLanguageSchema.optional().safeParse(raw ?? undefined);
      if (!parsed.success) {
        return Promise.resolve({
          ok: false as const,
          message: texte().stt.ungueltigeDiktatsprache,
        });
      }
      return this.guarded(() => this.prepareModels(parsed.data));
    });
    // Die Knoepfe der Testaufnahme fassen ein laufendes Diktat nicht an: Beide
    // teilen sich ein Mikrofon, "stoppen" schloesse es auch fuer das Diktat.
    ipcMain.handle(IpcChannel.StartDictation, () =>
      this.guarded(() =>
        this.diktat === null
          ? this.startDictation('testaufnahme')
          : Promise.resolve({ ok: false as const, message: texte().stt.diktatLaeuft }),
      ),
    );
    ipcMain.handle(IpcChannel.StopDictation, () =>
      this.guarded(() =>
        this.diktat === null
          ? this.stopDictation()
          : Promise.resolve({ ok: false as const, message: texte().stt.diktatLaeuft }),
      ),
    );

    // Modelle-Reiter: Detailstatus, Einzel-Download, kontrolliertes
    // Loeschen. Eingaben werden per zod validiert; Fehler bleiben Results.
    ipcMain.handle(IpcChannel.ModelDetails, async (): Promise<ModelDetailsResult> => {
      try {
        return await this.modelDetails();
      } catch (error) {
        this.deps.logger.error(
          `Modell-Detailstatus fehlgeschlagen: ${error instanceof Error ? error.message : String(error)}`,
        );
        return { modelle: [] };
      }
    });
    ipcMain.handle(IpcChannel.ModelDownload, (_event, raw: unknown) => {
      const parsed = modelIdSchema.safeParse(raw);
      if (!parsed.success) {
        return Promise.resolve({
          ok: false as const,
          message: texte().modelle.unbekannteKennung,
        });
      }
      return this.guarded(() => this.downloadModelById(parsed.data));
    });
    ipcMain.handle(IpcChannel.ModelDelete, (_event, raw: unknown) => {
      const parsed = modelIdSchema.safeParse(raw);
      if (!parsed.success) {
        return Promise.resolve({
          ok: false as const,
          message: texte().modelle.unbekannteKennung,
        });
      }
      return this.guarded(() => this.deleteModelById(parsed.data));
    });
    // Kontrollierter Neustart: macOS meldet frisch erteilte TCC-Freigaben
    // (Bedienungshilfen) einem laufenden Prozess oft erst nach Neustart.
    ipcMain.handle(IpcChannel.SystemRelaunch, () => {
      app.relaunch();
      // exit(0) statt quit(): keine erneuten Dialoge/Interceptoren im Weg.
      setTimeout(() => {
        app.exit(0);
      }, 150);
      return { ok: true as const };
    });

    // Nachrichten des Capture-Fensters.
    ipcMain.on(IpcChannel.CapturePcm, (_event: IpcMainEvent, pcm: unknown) => {
      const buffer = toArrayBuffer(pcm);
      if (buffer !== null) {
        this.handlePcmChunk(buffer);
      }
    });
    ipcMain.on(IpcChannel.CaptureError, (_event: IpcMainEvent, message: unknown) => {
      // Zod-Schema an der Vertrauensgrenze: nur begrenzte Strings akzeptieren.
      const parsed = captureErrorSchema.safeParse(message);
      if (parsed.success) {
        this.mikrofonAusgefallen(texte().stt.mikrofonZugriffFehler(parsed.data));
      }
    });
    ipcMain.on(IpcChannel.CaptureStarted, () => {
      this.aufnahmeBestaetigt = true;
      this.deps.logger.info('Capture-Fenster meldet: Aufnahme laeuft.');
      this.melde({ art: 'aufnahme-laeuft' });
    });
    ipcMain.on(IpcChannel.CaptureStopped, () => {
      this.stoppBestaetigt?.();
    });
    ipcMain.on(IpcChannel.CaptureLost, () => {
      this.mikrofonAusgefallen(texte().stt.mikrofonWeg);
    });

    if (this.deps.enableTestIpc) {
      // Dev-/Test-only: injiziert ein vollstaendiges PCM-Segment (z. B. aus
      // einem Test-WAV) direkt in die Engine, ohne echtes Mikrofon. Nur aktiv,
      // wenn enableTestIpc gesetzt ist (nie im ausgelieferten Produkt).
      this.deps.logger.warn('Test-IPC-Kanal fuer PCM-Injektion ist AKTIV (nur Dev/Test).');
      ipcMain.handle(IpcChannel.DevInjectPcm, async (_event, pcm: unknown) => {
        const buffer = toArrayBuffer(pcm);
        if (buffer === null) {
          return { ok: false as const, message: texte().stt.keinPcmPuffer };
        }
        return this.guarded(() => this.injectSegment(buffer));
      });
      // Prompt-Beweis: zuletzt an den Worker gesendeter Diktat-Kontext.
      // Nur Dev/Test; Prompt-Inhalte verlassen den Rechner nie und werden
      // weiterhin nie geloggt.
      ipcMain.handle(IpcChannel.DevGetLastContext, () => this.engine?.lastSentContext ?? null);
    }
  }

  private async loadInitialState(): Promise<void> {
    const consent = await readConsent(this.deps.userDataPath);
    this.consentGranted = isConsentCurrent(consent);
    // Modellwahl aus der globalen Konfig (Default Q5_0).
    const config = await readGlobalConfig(this.deps.userDataPath, this.deps.logger);
    this.modelChoice = config.modell;
    this.consentLoaded = true;
  }

  /**
   * Setzt die Whisper-Modellwahl (Wizard/Konfig). Ein Wechsel beendet eine
   * ggf. laufende Engine, damit der naechste Start das gewaehlte Modell
   * laedt. Persistiert wird die Wahl vom FlowController (Konfig-Besitzer).
   */
  async setModelChoice(choice: WhisperModelChoice): Promise<void> {
    if (this.modelChoice === choice) {
      return;
    }
    this.modelChoice = choice;
    await this.nacheinander(() => this.entladeEngine());
    await this.broadcastStatus();
  }

  /**
   * Laeuft eine Aufnahme oder deren Abschluss? Ein Wechsel des Modells
   * beendete die Erkennung und kostete den Text dazwischen.
   */
  get istBeschaeftigt(): boolean {
    return this.diktat !== null || this.dictationActive;
  }

  /** Laedt den persistierten Zustand (Einwilligung) fruehzeitig. */
  async init(): Promise<void> {
    await this.loadInitialState();
  }

  /**
   * True, sobald das Onboarding einmal durchlaufen wurde (Einwilligung
   * erteilt). Steuert das window-all-closed-Verhalten: erst danach lebt die
   * App ohne Fenster weiter (Tray + Hotkey).
   */
  isOnboarded(): boolean {
    return this.consentGranted;
  }

  /**
   * Registriert den zusaetzlichen Transkript-Empfaenger (FlowController).
   * `audioMs` traegt die Audiolaenge des Segments (fuer `dauer_sekunden`
   * beim Diktat-Speichern).
   */
  setTranscriptListener(listener: ((text: string, audioMs: number) => void) | null): void {
    this.transcriptListener = listener;
  }

  /** Registriert den Empfaenger fuer Ereignisse eines laufenden Diktats. */
  setEreignisListener(listener: ((ereignis: DiktatEreignis) => void) | null): void {
    this.ereignisListener = listener;
  }

  private melde(ereignis: DiktatEreignis): void {
    if (this.diktat !== null) {
      this.ereignisListener?.(ereignis);
    }
  }

  /**
   * Das Mikrofon ging nicht auf oder ist weggefallen. Ein Diktat beendet der
   * FlowController, eine Testaufnahme endet hier.
   */
  private mikrofonAusgefallen(meldung: string): void {
    this.setError(meldung);
    if (this.diktat === null) {
      if (this.dictationActive) {
        void this.stopDictation();
      }
      return;
    }
    if (this.aufnahmeBestaetigt) {
      this.diktat.endeFehlt = true;
      this.melde({ art: 'mikrofon-weg' });
    } else {
      this.melde({ art: 'mikrofon-fehler', meldung });
    }
  }

  /** Registriert die Statusanteile des systemweiten Diktats (FlowController). */
  setFlowStatusProvider(provider: (() => FlowStatus) | null): void {
    this.flowStatusProvider = provider;
  }

  /**
   * Registriert den Diktat-Kontext-Lieferanten (Sprache der aktiven Firma
   * plus Fach-Woerterbuch-Prompt, Stufe 1).
   */
  setDictationContextProvider(provider: (() => Promise<DictationContext>) | null): void {
    this.contextProvider = provider;
  }

  /**
   * Loest den aktuellen Diktat-Kontext auf (vor jedem Diktat-Start und vor
   * jeder Test-Injektion, damit Vokabular-Aenderungen, Firmen- und
   * Sprachwechsel sofort greifen). Fehler blockieren das Diktat nie: der
   * Fallback ist Deutsch ohne Prompt; es werden nie Prompt-Inhalte geloggt.
   */
  private async resolveDictationContext(): Promise<DictationContext> {
    try {
      if (this.contextProvider !== null) {
        return await this.contextProvider();
      }
    } catch (error) {
      this.deps.logger.warn(
        `Diktat-Kontext konnte nicht geladen werden, Diktat läuft auf Deutsch ohne Prompt weiter: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return { language: 'de', prompt: null };
  }

  /** Stoesst eine Statusmeldung an das Hauptfenster an (fuer den Controller). */
  notifyStatusChanged(): void {
    void this.broadcastStatus();
  }

  /** Meldet einen Fehler des Diktat-Flows an Log und UI. */
  reportFlowError(message: string): void {
    this.setError(message);
  }

  async getStatus(): Promise<AppStatus> {
    if (!this.consentLoaded) {
      await this.loadInitialState();
    }
    // Status ALLER bekannten Modelle (der Wizard zeigt auch das optionale
    // fp16-Modell und das mehrsprachige EN-Modell); betriebsbereit ist die
    // App, sobald das fuer die AKTIVE Sprache noetige Whisper-Modell plus
    // VAD vorhanden und verifiziert sind.
    const statuses = await getModelStatuses(this.deps.userDataPath, ALL_MODEL_DESCRIPTORS);
    const models = statuses.map((status) => ({
      id: status.descriptor.id,
      // Anzeigename in der UI-Sprache; descriptor.label bleibt das
      // deutsche Log-/Audit-Label (model-manifest.json).
      label: modelLabelFor(status.descriptor.id),
      present: status.present,
      byteSize: status.descriptor.byteSize,
    }));
    const language = (await this.resolveDictationContext()).language;
    const requiredIds = [
      whisperDescriptorForLanguage(language, this.modelChoice).id,
      MODEL_CATALOG.sileroVad.id,
    ];
    const flow = this.flowStatusProvider?.() ?? DEFAULT_FLOW_STATUS;
    return {
      consentGranted: this.consentGranted,
      microphoneState: this.microphoneState,
      models,
      modelChoice: this.modelChoice,
      dictationLanguage: language,
      modelsReady: models
        .filter((model) => requiredIds.includes(model.id))
        .every((model) => model.present),
      engineReady: this.engineReady,
      engineHinweis: this.engineHinweis,
      dictationActive: this.dictationActive,
      lastError: this.lastError,
      flowState: flow.flowState,
      hotkey: flow.hotkey,
      notizHotkey: flow.notizHotkey,
      accessibility: flow.accessibility,
      lastTranscript: flow.lastTranscript,
      clipboardRestoreEnabled: flow.clipboardRestoreEnabled,
      aufbereitung: flow.aufbereitung,
      uiLanguage: flow.uiLanguage,
    };
  }

  /**
   * Meldet den Status an das Hauptfenster. Ein Fehler dabei (z. B. ein nicht
   * schreibbarer Modell-Marker) wird nur geloggt: eine Anzeige darf Start,
   * Stopp oder Abbruch einer Aufnahme nie aufhalten.
   */
  private async broadcastStatus(): Promise<void> {
    try {
      const status = await this.getStatus();
      this.sendToMain(IpcChannel.StatusChanged, status);
    } catch (error) {
      this.deps.logger.error(
        `Statusmeldung fehlgeschlagen: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private sendToMain(channel: string, payload: unknown): void {
    const window = this.deps.getMainWindow();
    if (window !== null && !window.isDestroyed()) {
      window.webContents.send(channel, payload);
    }
  }

  private setError(message: string): void {
    if (this.beendet) {
      // Beim Beenden der App ist etwa ein abgebrochener Engine-Start gewollt.
      this.deps.logger.info(message);
      return;
    }
    this.lastError = message;
    this.deps.logger.error(message);
    this.sendToMain(IpcChannel.DictationError, message);
    void this.broadcastStatus();
  }

  /** Einwilligung erteilen und OS-Mikrofonberechtigung anfragen. */
  async grantConsent(): Promise<{ ok: true } | { ok: false; message: string }> {
    await recordConsent(this.deps.userDataPath);
    this.consentGranted = true;
    this.deps.logger.info(
      `Mikrofon-Einwilligung erteilt (Textversion ${String(CONSENT_TEXT_VERSION)}), Zeitstempel gespeichert.`,
    );

    const access = await ensureMicrophoneAccess(this.deps.logger);
    if (access.ok) {
      this.microphoneState = access.value;
    } else {
      this.microphoneState = access.error.state;
      this.setError(access.error.message);
      await this.broadcastStatus();
      return { ok: false, message: access.error.message };
    }
    await this.broadcastStatus();
    return { ok: true };
  }

  /**
   * Fehlende Modelle laden und Engine starten. Geladen werden NUR die fuer
   * die aktive Diktatsprache noetigen Modelle plus VAD (kein Auto-Download
   * des EN-Modells, solange keine Firma Englisch waehlt). `languageOverride`
   * nutzt der Wizard: dort steht die Sprache fest, BEVOR die Firma existiert.
   */
  /**
   * Betriebslog-Warnung, wenn eine Download-Quelle scheitert und die
   * naechste versucht wird. Nur Host und Fehlerart, nie die volle
   * URL; alle Meta-Felder sind in der Logger-Allowlist freigegeben.
   */
  private sourceFallbackLogger(modelId: ModelId): (info: SourceFallbackInfo) => void {
    return (info) => {
      this.deps.logger.warn('Modell-Download: Quelle fehlgeschlagen, versuche Rueckfallquelle.', {
        modelId,
        source: info.failedHost,
        reason: info.errorKind,
        attempt: info.attempt,
        maxAttempts: info.maxAttempts,
      });
    };
  }

  async prepareModels(
    languageOverride?: DictationLanguage,
  ): Promise<{ ok: true } | { ok: false; message: string }> {
    if (this.istBeschaeftigt) {
      return { ok: false, message: texte().stt.wechselWaehrendAufnahme };
    }
    const language = languageOverride ?? (await this.resolveDictationContext()).language;
    const descriptors = [
      whisperDescriptorForLanguage(language, this.modelChoice),
      MODEL_CATALOG.sileroVad,
    ];
    for (const descriptor of descriptors) {
      const result = await ensureModel(this.deps.userDataPath, descriptor, {
        allowDownload: true,
        onProgress: (progress) => {
          this.sendToMain(IpcChannel.ModelProgress, {
            id: descriptor.id,
            label: modelLabelFor(descriptor.id),
            receivedBytes: progress.receivedBytes,
            totalBytes: progress.totalBytes,
            percent: progress.percent,
          });
        },
        onSourceFallback: this.sourceFallbackLogger(descriptor.id),
      });
      if (!result.ok) {
        this.setError(result.error.message);
        return { ok: false, message: result.error.message };
      }
    }
    this.deps.logger.info('Alle Modelle vorhanden und verifiziert.');
    if (this.diktat !== null || this.dictationActive) {
      // Waehrend des Downloads begann eine Aufnahme; die naechste laedt das Modell.
      return { ok: true };
    }
    const started = await this.ensureEngine(language);
    if (!started.ok) {
      return { ok: false, message: started.message };
    }
    await this.broadcastStatus();
    return { ok: true };
  }

  /**
   * IDs der aktuell zwingend benoetigten Modelle: das Whisper-Modell der
   * aktiven Diktatsprache/Modellwahl plus das VAD-Modell. Diese Modelle
   * sind im Modelle-Reiter nicht loeschbar.
   */
  private async requiredModelIds(): Promise<readonly ModelId[]> {
    const language = (await this.resolveDictationContext()).language;
    return [
      whisperDescriptorForLanguage(language, this.modelChoice).id,
      MODEL_CATALOG.sileroVad.id,
    ];
  }

  /**
   * Detailstatus ALLER Katalog-Modelle fuer den Modelle-Reiter:
   * Anzeigename (UI-Sprache), Groesse und SHA-256 aus dem Katalog,
   * Praesenz-/Integritaetsstatus und die Loeschbarkeits-Regel.
   */
  async modelDetails(): Promise<ModelDetailsResult> {
    const statuses = await getModelStatuses(this.deps.userDataPath, ALL_MODEL_DESCRIPTORS);
    const required = await this.requiredModelIds();
    return {
      modelle: statuses.map((status) => ({
        id: status.descriptor.id,
        label: modelLabelFor(status.descriptor.id),
        byteSize: status.descriptor.byteSize,
        sha256: status.descriptor.sha256,
        present: status.present,
        erforderlich: required.includes(status.descriptor.id),
      })),
    };
  }

  /**
   * Einzel-Download eines Katalog-Modells (Modelle-Reiter). Downloads
   * laufen bewusst seriell (ein Download zur Zeit); der Fortschritt geht
   * ueber den bestehenden ModelProgress-Kanal an den Renderer. Verifiziert
   * wird wie immer gegen die fest hinterlegte SHA-256-Konstante.
   */
  async downloadModelById(id: ModelId): Promise<{ ok: true } | { ok: false; message: string }> {
    const descriptor = ALL_MODEL_DESCRIPTORS.find((entry) => entry.id === id);
    if (descriptor === undefined) {
      return { ok: false, message: texte().modelle.unbekannteKennung };
    }
    if (this.modelDownloadActive) {
      return { ok: false, message: texte().modelle.downloadLaeuftBereits };
    }
    this.modelDownloadActive = true;
    try {
      const result = await ensureModel(this.deps.userDataPath, descriptor, {
        allowDownload: true,
        onProgress: (progress) => {
          this.sendToMain(IpcChannel.ModelProgress, {
            id: descriptor.id,
            label: modelLabelFor(descriptor.id),
            receivedBytes: progress.receivedBytes,
            totalBytes: progress.totalBytes,
            percent: progress.percent,
          });
        },
        onSourceFallback: this.sourceFallbackLogger(descriptor.id),
      });
      if (!result.ok) {
        this.setError(result.error.message);
        return { ok: false, message: result.error.message };
      }
      this.deps.logger.info(`Modell geladen und verifiziert (Modelle-Reiter): ${descriptor.label}`);
      await this.broadcastStatus();
      return { ok: true };
    } finally {
      this.modelDownloadActive = false;
    }
  }

  /**
   * Kontrolliertes Loeschen einer Modelldatei (Modelle-Reiter).
   * Regeln: NIE das Whisper-Modell der aktiven Diktatsprache und NIE das
   * VAD-Modell (erklaerende Meldung). Laeuft die Engine noch mit dem zu
   * loeschenden Modell (z. B. nach einem Sprachwechsel), wird sie vorher
   * geordnet beendet. Der Integritaets-Marker wird mit ausgetragen; ein
   * spaeterer Download verifiziert wieder voll.
   */
  async deleteModelById(id: ModelId): Promise<{ ok: true } | { ok: false; message: string }> {
    const descriptor = ALL_MODEL_DESCRIPTORS.find((entry) => entry.id === id);
    if (descriptor === undefined) {
      return { ok: false, message: texte().modelle.unbekannteKennung };
    }
    const required = await this.requiredModelIds();
    if (required.includes(id)) {
      return { ok: false, message: texte().modelle.loeschenGesperrt(modelLabelFor(id)) };
    }
    if (this.istBeschaeftigt) {
      return { ok: false, message: texte().stt.wechselWaehrendAufnahme };
    }
    await this.nacheinander(async () => {
      if (
        this.engineLanguage !== null &&
        whisperDescriptorForLanguage(this.engineLanguage, this.modelChoice).id === id
      ) {
        await this.entladeEngine();
      }
    });
    const removed = await removeModelFile(this.deps.userDataPath, descriptor);
    if (!removed.ok) {
      return { ok: false, message: removed.error };
    }
    this.deps.logger.info(`Modelldatei geloescht (Modelle-Reiter): ${descriptor.fileName}`);
    await this.broadcastStatus();
    return { ok: true };
  }

  /**
   * Fuehrt Eingriffe an der Engine nacheinander aus. Ohne diese Reihe wuerden
   * zwei Starts kurz hintereinander (mehrfach gedruecktes Kuerzel) zwei
   * Engine-Prozesse laden oder sich gegenseitig die ladende Engine beenden.
   */
  private nacheinander<T>(aktion: () => Promise<T>): Promise<T> {
    const lauf = this.engineKette.then(aktion);
    this.engineKette = lauf.catch(() => undefined);
    return lauf;
  }

  /** Beendet eine laufende Engine geordnet (nur innerhalb der Reihe). */
  private async entladeEngine(): Promise<void> {
    if (this.engine === null) {
      return;
    }
    // Was die Engine noch nicht verschriftet hat, geht mit ihr verloren.
    this.meldeVerlust(null);
    await this.engine.shutdown();
    this.engine = null;
    this.engineReady = false;
    this.engineLanguage = null;
  }

  /** Vermerkt, dass im laufenden Diktat ein Stueck fehlen wird. */
  private meldeVerlust(sitzung: number | null): void {
    if (this.diktat !== null && (sitzung === null || sitzung === this.diktat.sitzung)) {
      this.diktat.lueckenhaft = true;
    }
  }

  private ensureEngine(
    language: DictationLanguage,
  ): Promise<{ ok: true } | { ok: false; message: string }> {
    return this.nacheinander(() => this.stelleEngineBereit(language));
  }

  /**
   * Stellt die Engine fuer die gewuenschte Diktatsprache sicher. Laeuft
   * bereits eine Engine mit dem Modell einer ANDEREN Sprache, wird sie
   * geordnet beendet und mit dem richtigen Modell neu gestartet
   * (Modellwechsel = Engine-Neustart; deutsche Statusmeldung in der UI).
   */
  private async stelleEngineBereit(
    language: DictationLanguage,
  ): Promise<{ ok: true } | { ok: false; message: string }> {
    if (this.engine !== null && this.engine.isReady && this.engineLanguage === language) {
      return { ok: true };
    }
    if (this.engine !== null) {
      if (this.engineLanguage !== null && this.engineLanguage !== language) {
        this.engineHinweis =
          language === 'en' ? texte().stt.sprachwechselEnglisch : texte().stt.sprachwechselDeutsch;
        this.deps.logger.info(
          `Diktatsprache gewechselt (${this.engineLanguage} -> ${language}): Engine wird mit dem passenden Modell neu gestartet.`,
        );
        await this.broadcastStatus();
      }
      // Auch eine abgestuerzte oder nicht ladbare Engine erst beenden, sonst
      // liefe ihr Prozess neben dem neuen weiter.
      await this.entladeEngine();
    }
    const whisperId = whisperDescriptorForLanguage(language, this.modelChoice).id;
    const statuses = await getModelStatuses(this.deps.userDataPath, ALL_MODEL_DESCRIPTORS);
    const whisper = statuses.find((status) => status.descriptor.id === whisperId);
    const silero = statuses.find((status) => status.descriptor.id === 'silero-vad');
    if (whisper === undefined || silero === undefined || !whisper.present || !silero.present) {
      this.engineHinweis = null;
      const message =
        language === 'en' ? texte().stt.modelleFehlenEnglisch : texte().stt.modelleFehlenDeutsch;
      this.setError(message);
      return { ok: false, message };
    }
    if (this.beendet) {
      return { ok: false, message: texte().engine.beendetVorErgebnis };
    }

    this.engine = new WhisperEngineManager(
      {
        whisperModelPath: whisper.path,
        sileroModelPath: silero.path,
        useGpu: this.deps.useGpu,
        minSpeechDurationMs: DEFAULT_ENGINE_TUNING.minSpeechDurationMs,
        minSilenceDurationMs: DEFAULT_ENGINE_TUNING.minSilenceDurationMs,
        maxSpeechDurationS: DEFAULT_ENGINE_TUNING.maxSpeechDurationS,
        vadThreshold: DEFAULT_ENGINE_TUNING.vadThreshold,
      },
      {
        onTranscript: (event) => {
          this.sendToMain(IpcChannel.TranscriptNew, {
            text: event.text,
            durationMs: event.durationMs,
            audioMs: event.audioMs,
          });
          // Der FlowController sammelt Segmente des Hotkey-Diktats.
          if (this.diktat !== null && event.sitzung === this.diktat.sitzung) {
            this.transcriptListener?.(event.text, event.audioMs);
          }
        },
        onVerlust: (sitzung) => {
          this.meldeVerlust(sitzung);
        },
        onNeustart: () => {
          this.melde({ art: 'erkennung-neustart' });
        },
        onWiederBereit: () => {
          this.melde({ art: 'erkennung-bereit' });
        },
        onRueckstand: (restMs) => {
          this.melde({ art: 'rueckstand', restMs });
        },
        onSilence: () => {
          this.deps.logger.debug('VAD: Stille, kein Text erzeugt.');
        },
        onFatal: (message) => {
          this.engineReady = false;
          this.setError(message);
          this.melde({ art: 'erkennung-ausgefallen' });
        },
      },
      this.deps.logger,
    );

    // Wird die Engine waehrend einer Aufnahme ersetzt, setzt sie diese fort.
    this.engine.beginneSitzung(this.sitzung);
    const start = await this.engine.start();
    if (!start.ok) {
      this.engineReady = false;
      this.engineLanguage = null;
      this.engineHinweis = null;
      this.setError(start.error);
      return { ok: false, message: start.error };
    }
    this.engineReady = true;
    this.engineLanguage = language;
    this.engineHinweis = null;
    return { ok: true };
  }

  private ensureCaptureWindow(): BrowserWindow {
    if (this.captureWindow === null || this.captureWindow.isDestroyed()) {
      const fenster = createCaptureWindow();
      this.captureWindow = fenster;
      fenster.on('closed', () => {
        this.captureWindow = null;
      });
      fenster.webContents.on('render-process-gone', () => {
        this.deps.logger.error('Das Aufnahmefenster ist abgestuerzt.');
        // Der naechste Start legt ein neues an.
        fenster.destroy();
        this.stoppBestaetigt?.();
        if (this.dictationActive) {
          this.mikrofonAusgefallen(texte().stt.mikrofonWeg);
        }
      });
    }
    return this.captureWindow;
  }

  /**
   * True, sobald das Mikrofon seit dem letzten Start wirklich offen war. Vorher
   * kann es nichts Aufgenommenes geben.
   */
  get hatAufnahmeBegonnen(): boolean {
    return this.aufnahmeBestaetigt;
  }

  /**
   * Aufnahme starten (Tastenkuerzel oder Testaufnahme im Hauptfenster). Bis die
   * Engine und das Aufnahmefenster geladen sind, koennen Sekunden vergehen.
   * Kommt in dieser Zeit ein Stopp oder Abbruch, bleibt das Mikrofon zu.
   */
  async startDictation(
    zweck: 'diktat' | 'testaufnahme' = 'diktat',
  ): Promise<{ ok: true } | { ok: false; message: string }> {
    if (!this.consentGranted) {
      return { ok: false, message: texte().stt.einwilligungZuerst };
    }
    const stand = this.abbruchZaehler;
    const ueberholt = (): boolean => stand !== this.abbruchZaehler;
    const abgebrochen = { ok: false, message: texte().flow.nichtsAufgenommen } as const;
    if (!this.dictationActive) {
      this.aufnahmeBestaetigt = false;
    }
    // Diktat-Kontext der aktiven Firma: Sprache bestimmt das Modell
    // (Engine-Neustart bei Wechsel), Prompt kommt aus dem Fach-Woerterbuch.
    const context = await this.resolveDictationContext();
    if (ueberholt()) {
      return abgebrochen;
    }
    const engineOk = await this.ensureEngine(context.language);
    if (ueberholt()) {
      return abgebrochen;
    }
    if (!engineOk.ok) {
      return engineOk;
    }
    this.engine?.setContext(context);
    // Eine Testaufnahme, die zu einem laufenden Diktat hinzukommt, hoert dessen
    // Aufnahme mit und nimmt ihm nichts weg.
    if (zweck === 'diktat' || !this.dictationActive) {
      this.sitzung += 1;
      this.engine?.beginneSitzung(this.sitzung);
    }
    if (zweck === 'diktat') {
      this.diktat = { sitzung: this.sitzung, lueckenhaft: false, endeFehlt: false };
    }
    this.lastError = null;

    const window = this.ensureCaptureWindow();
    const sendStart = (): void => {
      if (!ueberholt()) {
        window.webContents.send(IpcChannel.CaptureStart);
      }
    };
    if (window.webContents.isLoading()) {
      window.webContents.once('did-finish-load', sendStart);
    } else {
      sendStart();
    }
    this.dictationActive = true;
    await this.broadcastStatus();
    return ueberholt() && !this.aufnahmeBestaetigt ? abgebrochen : { ok: true };
  }

  /**
   * Schliesst das Mikrofon und macht einen noch ladenden Start ungueltig.
   * Jeder Weg, der eine Aufnahme beendet, geht hier durch.
   */
  private schliesseMikrofon(): void {
    this.abbruchZaehler += 1;
    this.dictationActive = false;
    if (this.captureWindow !== null && !this.captureWindow.isDestroyed()) {
      this.captureWindow.webContents.send(IpcChannel.CaptureStop);
    }
  }

  /**
   * Schliesst das Mikrofon und wartet auf den letzten Ton des Aufnahmefensters.
   * War das Mikrofon nie offen, gibt es keinen.
   */
  private async schliesseMikrofonMitRest(): Promise<void> {
    const fenster = this.captureWindow;
    if (!this.aufnahmeBestaetigt || fenster === null || fenster.isDestroyed()) {
      this.schliesseMikrofon();
      return;
    }
    let frist: NodeJS.Timeout | undefined;
    const bestaetigt = new Promise<void>((erledigt) => {
      this.stoppBestaetigt = erledigt;
      frist = setTimeout(() => {
        this.deps.logger.warn('Das Aufnahmefenster hat den Stopp nicht bestaetigt.');
        erledigt();
      }, STOPP_BESTAETIGUNG_MS);
    });
    this.schliesseMikrofon();
    await bestaetigt;
    clearTimeout(frist);
    this.stoppBestaetigt = null;
  }

  /** Testaufnahme stoppen und letztes Segment verarbeiten. */
  async stopDictation(): Promise<{ ok: true } | { ok: false; message: string }> {
    await this.schliesseMikrofonMitRest();
    // Letztes akkumuliertes Segment verarbeiten.
    this.engine?.flush();
    await this.broadcastStatus();
    return { ok: true };
  }

  /**
   * Hotkey-Stop: Aufnahme beenden und warten, bis die Engine alles verarbeitet
   * hat oder nicht mehr weiterkommt. Alle Transkript-Events sind beim Aufloesen
   * des Promises bereits beim Transkript-Listener angekommen, spaetere gehoeren
   * nicht mehr zu diesem Diktat.
   */
  async stopDictationAndFlush(): Promise<DiktatAbschluss> {
    const diktat = this.diktat;
    await this.schliesseMikrofonMitRest();
    await this.broadcastStatus();
    const ausgang = (await this.engine?.flushAndWait(STILLSTAND_MS)) ?? 'abgebrochen';
    if (this.diktat === diktat) {
      this.diktat = null;
    }
    if (ausgang === 'stillstand') {
      void this.ersetzeEngine();
    }
    if (ausgang !== 'fertig' || diktat?.endeFehlt === true) {
      return 'ende-fehlt';
    }
    return diktat?.lueckenhaft === true ? 'stueck-fehlt' : 'vollstaendig';
  }

  /**
   * Aufnahme abbrechen, ohne zu transkribieren (Sperrbildschirm/Suspend):
   * Capture stoppen, alles Audio in der Engine verwerfen.
   */
  async abortDictation(): Promise<void> {
    this.schliesseMikrofon();
    this.diktat = null;
    this.engine?.verwerfen();
    await this.broadcastStatus();
  }

  /**
   * Beendet die Engine, damit der naechste Start eine frische laedt. Ein
   * laufender Rechenschritt laesst sich nicht anhalten: Er wuerde das naechste
   * Diktat aufhalten, wenn er haengt oder dem Nutzer schon zu lange dauert.
   */
  async ersetzeEngine(): Promise<void> {
    await this.nacheinander(() => this.entladeEngine());
    await this.broadcastStatus();
  }

  private handlePcmChunk(pcm: ArrayBuffer): void {
    // Pegel aus dem Chunk berechnen (fuer die Anzeige).
    const view = new Int16Array(pcm);
    const rms = rmsFromInt16(view);
    this.sendToMain(IpcChannel.AudioLevel, { rms });

    // Den PCM-Chunk an die Engine geben. Sie uebergibt ihn per strukturiertem
    // Klonen an den utilityProcess (keine echte Transfer-Liste fuer ArrayBuffer,
    // siehe engine-manager). Der Main-Prozess selbst haelt kein Rohaudio.
    this.engine?.sendAudioChunk(pcm);
  }

  /**
   * Dev-/Test-Injektion (Kern): transkribiert ein vollstaendiges PCM-Segment
   * mit dem aktuellen Initial-Prompt und liefert das Ergebnis zurueck.
   * Laeuft durch dieselbe VAD-Schleuse: Stille liefert ok(null), auch mit
   * gesetztem Prompt (Anti-Halluzination).
   */
  async transcribeInjectedPcm(
    pcm: ArrayBuffer,
  ): Promise<{ ok: true; transcript: TranscriptEvent | null } | { ok: false; message: string }> {
    const context = await this.resolveDictationContext();
    const engineOk = await this.ensureEngine(context.language);
    if (!engineOk.ok) {
      return engineOk;
    }
    if (this.engine === null) {
      return { ok: false, message: texte().stt.engineNichtVerfuegbar };
    }
    this.engine.setContext(context);
    const result = await this.engine.transcribeSegment(pcm);
    if (!result.ok) {
      this.setError(result.error);
      return { ok: false, message: result.error };
    }
    return { ok: true, transcript: result.value };
  }

  /**
   * Dev-/Test-Injektion: transkribiert ein vollstaendiges PCM-Segment. Laeuft
   * durch dieselbe VAD-Schleuse. Stille erzeugt bewusst keinen Text.
   */
  async injectSegment(pcm: ArrayBuffer): Promise<{ ok: true } | { ok: false; message: string }> {
    const result = await this.transcribeInjectedPcm(pcm);
    if (!result.ok) {
      return result;
    }
    if (result.transcript !== null) {
      this.sendToMain(IpcChannel.TranscriptNew, {
        text: result.transcript.text,
        durationMs: result.transcript.durationMs,
        audioMs: result.transcript.audioMs,
      });
    } else {
      this.deps.logger.info('Injektion: VAD meldete Stille, kein Text erzeugt.');
    }
    return { ok: true };
  }

  /**
   * Geordnetes Herunterfahren: zuerst das Mikrofon schliessen, dann das
   * Engine-Kind beenden. Laeuft ausserhalb der Engine-Reihe, damit eine noch
   * ladende Engine das Beenden nicht aufhaelt.
   */
  async shutdown(): Promise<void> {
    this.beendet = true;
    this.schliesseMikrofon();
    if (this.captureWindow !== null && !this.captureWindow.isDestroyed()) {
      this.captureWindow.destroy();
      this.captureWindow = null;
    }
    await this.entladeEngine();
  }
}

/**
 * Normalisiert ein per IPC empfangenes PCM auf einen frischen ArrayBuffer.
 * Electron liefert je nach Pfad ArrayBuffer, Node-Buffer oder TypedArray; alle
 * werden hier auf genau die relevanten Bytes zugeschnitten.
 */
export function toArrayBuffer(value: unknown): ArrayBuffer | null {
  if (value instanceof ArrayBuffer) {
    return value;
  }
  if (ArrayBuffer.isView(value)) {
    return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer;
  }
  return null;
}
