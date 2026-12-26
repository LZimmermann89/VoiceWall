/**
 * Main-seitige Aufsicht ueber den Whisper-utilityProcess.
 *
 * Verantwortlich fuer:
 * - Fork des Worker-Entries (out/main/engine.worker.js) mit stdio:'pipe',
 *   damit native whisper.cpp-/ggml-Ausgaben ins Main-Log wandern.
 * - Absturz-Isolation: das `exit`-Event wird ueberwacht; bei unerwartetem
 *   Ende wird die Engine automatisch neu gestartet (max. 3 Versuche), danach
 *   eine Katalog-Fehlermeldung (UI-Sprache) an die UI.
 * - Getypte, zod-validierte Nachrichten in beide Richtungen. PCM geht per
 *   strukturiertem Klonen an den utilityProcess (eine echte Transfer-Liste
 *   gibt es fuer ArrayBuffer hier nicht, siehe Hinweis bei sendAudioChunk).
 */
import { join } from 'node:path';
import { utilityProcess, type UtilityProcess } from 'electron';
import { getUiLanguage, texte } from '../i18n';
import { err, ok, type Result } from '../../shared/result';
import type { DictationLanguage } from '../../shared/schema';
import type { Logger } from '../log/logger';
import { NativeLogRingBuffer, routeNativeOutput } from './native-log';
import { workerEventSchema, type WorkerCommand, type WorkerEvent } from './protocol';

export interface EngineConfig {
  readonly whisperModelPath: string;
  readonly sileroModelPath: string;
  readonly useGpu: boolean;
  readonly minSpeechDurationMs: number;
  readonly minSilenceDurationMs: number;
  readonly maxSpeechDurationS: number;
  readonly vadThreshold: number;
}

export interface TranscriptEvent {
  readonly text: string;
  readonly durationMs: number;
  readonly audioMs: number;
  /** Nummer der Aufnahme, in der der Text gesprochen wurde. */
  readonly sitzung?: number;
}

/**
 * Ausgang eines Abschlusses: alles verarbeitet, die Engine steht still oder sie
 * ist weg (abgestuerzt, beendet) bzw. die Aufnahme wurde verworfen.
 */
export type Abschluss = 'fertig' | 'stillstand' | 'abgebrochen';

/** Diktat-Kontext: feste Sprache plus optionaler Woerterbuch-Prompt. */
export interface DictationContext {
  readonly language: DictationLanguage;
  readonly prompt: string | null;
}

export interface EngineCallbacks {
  /** Ein Segment wurde transkribiert (kontinuierlicher Modus). */
  readonly onTranscript: (event: TranscriptEvent) => void;
  /** VAD hat keine Sprache erkannt (kontinuierlicher Modus). */
  readonly onSilence: () => void;
  /**
   * Audio ging verloren, im Text fehlt ein Stueck: ein Abschnitt der genannten
   * Aufnahme liess sich nicht verschriften, oder die Engine ist abgestuerzt
   * (null: betroffen ist, was gerade lief).
   */
  readonly onVerlust: (sitzung: number | null) => void;
  /** Die Engine ist abgestuerzt und startet neu; bis `onWiederBereit` geht Ton verloren. */
  readonly onNeustart: () => void;
  readonly onWiederBereit: () => void;
  /** Ton, der beim Abschluss einer Aufnahme noch zu verschriften ist. */
  readonly onRueckstand: (restMs: number) => void;
  /** Fataler, nicht mehr behebbarer Engine-Fehler (Katalog-UI-Meldung). */
  readonly onFatal: (message: string) => void;
}

/** Sinnvolle Standardwerte fuer Endpointing/VAD. */
export const DEFAULT_ENGINE_TUNING = {
  minSpeechDurationMs: 250,
  minSilenceDurationMs: 500,
  maxSpeechDurationS: 25,
  vadThreshold: 0.5,
} as const;

const MAX_RESTARTS = 3;
/** Laeuft eine Frist so viel zu spaet ab, lag ein Ruhezustand dazwischen. */
const SCHLAF_TOLERANZ_MS = 10_000;

interface PendingSegment {
  resolve: (result: Result<TranscriptEvent | null, string>) => void;
}

export class WhisperEngineManager {
  private child: UtilityProcess | null = null;
  private ready = false;
  private restarts = 0;
  /**
   * Zuletzt gesetzter Diktat-Kontext (Sprache plus Initial-Prompt,
   * Stufe 1). Wird nach einem Engine-Neustart automatisch erneut
   * gesetzt, damit ein Absturz weder Sprache noch Prompt verliert.
   */
  private lastContext: DictationContext | null = null;
  private shuttingDown = false;
  /** Wartender start()-Aufrufer; bekommt immer genau ein Ergebnis. */
  private startWaiter: ((result: Result<void, string>) => void) | null = null;
  private requestCounter = 0;
  private readonly pending = new Map<string, PendingSegment>();
  /** Wartende flushAndWait-Aufrufer (Hotkey-Stop). */
  private readonly pendingFlushes = new Map<
    string,
    { readonly ende: (ausgang: Abschluss) => void; readonly fortschritt: () => void }
  >();
  /** Laufende Aufnahme; nach einem Engine-Neustart wird sie erneut gesetzt. */
  private sitzung = 0;
  /** Texte aus Aufnahmen bis zu dieser Nummer zaehlen nicht mehr. */
  private verworfenBis = 0;
  private readonly workerPath = join(import.meta.dirname, 'engine.worker.js');
  /**
   * RAM-only-Puffer fuer native whisper.cpp-Zeilen, die die Allowlist nicht
   * passieren: solche Zeilen koennen Transkripttext enthalten und werden
   * deshalb NIE persistiert (siehe native-log.ts).
   */
  private readonly nativeLogBuffer = new NativeLogRingBuffer();

  constructor(
    private readonly config: EngineConfig,
    private readonly callbacks: EngineCallbacks,
    private readonly logger: Logger,
  ) {}

  /**
   * Startet die Engine und wartet, bis das Modell geladen ist. Das Ergebnis
   * kommt in jedem Fall: auch wenn der Prozess beim Laden abstuerzt und erst
   * ein Neustart gelingt oder die Engine waehrend des Ladens beendet wird.
   */
  start(): Promise<Result<void, string>> {
    return new Promise((resolve) => {
      this.startWaiter = resolve;
      this.spawnAndInit();
    });
  }

  /** Meldet das Startergebnis; false, wenn niemand (mehr) darauf wartet. */
  private settleStart(result: Result<void, string>): boolean {
    const waiter = this.startWaiter;
    this.startWaiter = null;
    waiter?.(result);
    return waiter !== null;
  }

  private spawnAndInit(): void {
    this.ready = false;
    const child = utilityProcess.fork(this.workerPath, [], {
      stdio: 'pipe',
      serviceName: 'voicewall-whisper',
    });
    this.child = child;

    // Native Ausgaben laufen durch die Allowlist-Schleuse: nur bekannt
    // unkritische Zeilen erreichen die Logdatei, alles andere bleibt im
    // RAM-Puffer, weil Randfall-Zeilen Transkripttext tragen koennen.
    child.stdout?.on('data', (data: Buffer) => {
      routeNativeOutput(this.logger, this.nativeLogBuffer, 'stdout', data.toString());
    });
    child.stderr?.on('data', (data: Buffer) => {
      routeNativeOutput(this.logger, this.nativeLogBuffer, 'stderr', data.toString());
    });

    child.on('message', (raw: unknown) => {
      const parsed = workerEventSchema.safeParse(raw);
      if (!parsed.success) {
        this.logger.warn(`Ungueltiges Worker-Event verworfen: ${parsed.error.message}`);
        return;
      }
      this.handleEvent(parsed.data);
    });

    child.on('exit', (code: number) => {
      this.handleExit(code);
    });

    this.post({
      type: 'init',
      whisperModelPath: this.config.whisperModelPath,
      sileroModelPath: this.config.sileroModelPath,
      useGpu: this.config.useGpu,
      minSpeechDurationMs: this.config.minSpeechDurationMs,
      minSilenceDurationMs: this.config.minSilenceDurationMs,
      maxSpeechDurationS: this.config.maxSpeechDurationS,
      vadThreshold: this.config.vadThreshold,
      // UI-Sprache fuer die wenigen nutzersichtbaren Worker-Texte.
      uiLanguage: getUiLanguage(),
    });
  }

  private handleEvent(event: WorkerEvent): void {
    switch (event.type) {
      case 'ready':
        this.ready = true;
        this.restarts = 0;
        this.logger.info('Whisper-Engine bereit (Modell geladen).');
        // Diktat-Kontext (Sprache, Prompt) nach (Neu-)Start wieder anlegen.
        if (this.lastContext !== null) {
          this.post({
            type: 'set-context',
            language: this.lastContext.language,
            prompt: this.lastContext.prompt,
            uiLanguage: getUiLanguage(),
          });
        }
        this.post({ type: 'reset', sitzung: this.sitzung });
        if (!this.settleStart(ok(undefined))) {
          this.callbacks.onWiederBereit();
        }
        return;
      case 'init-error':
        this.logger.error(`Engine-Initialisierung fehlgeschlagen: ${event.message}`);
        // Wartet kein Aufrufer (Neustart nach Absturz), direkt an die UI melden.
        if (!this.settleStart(err(event.message))) {
          this.callbacks.onFatal(event.message);
        }
        return;
      case 'transcript': {
        const transcript: TranscriptEvent = {
          text: event.text,
          durationMs: event.durationMs,
          audioMs: event.audioMs,
          ...(event.sitzung === undefined ? {} : { sitzung: event.sitzung }),
        };
        if (event.requestId !== undefined) {
          this.resolvePending(event.requestId, ok(transcript));
        } else if ((event.sitzung ?? 0) > this.verworfenBis) {
          this.meldeFortschritt();
          this.callbacks.onTranscript(transcript);
        }
        return;
      }
      case 'silence':
        this.meldeFortschritt();
        if (event.requestId !== undefined) {
          this.resolvePending(event.requestId, ok(null));
        } else {
          this.callbacks.onSilence();
        }
        return;
      case 'flush-done': {
        this.pendingFlushes.get(event.requestId)?.ende('fertig');
        return;
      }
      case 'fortschritt':
        this.meldeFortschritt();
        this.callbacks.onRueckstand(event.restMs);
        return;
      case 'verlust':
        this.meldeFortschritt();
        this.callbacks.onVerlust(event.sitzung);
        return;
      case 'transcribe-error':
        this.logger.error(`Transkriptionsfehler: ${event.message}`);
        if (event.requestId !== undefined) {
          this.resolvePending(event.requestId, err(event.message));
        }
        return;
      case 'log':
        // Auch Log-Callbacks der nativen Bibliothek passieren die Schleuse.
        routeNativeOutput(this.logger, this.nativeLogBuffer, `native-${event.level}`, event.text);
        return;
    }
  }

  private handleExit(code: number): void {
    this.ready = false;
    // Alle offenen Einmal-Transkriptionen scheitern lassen, nie haengen.
    for (const [requestId] of this.pending) {
      this.resolvePending(requestId, err(texte().engine.beendetVorErgebnis));
    }
    this.brichAbschluesseAb();
    if (this.shuttingDown) {
      this.logger.info('Whisper-Engine planmaessig beendet.');
      return;
    }

    // Nur METADATEN der zurueckgehaltenen nativen Zeilen loggen, nie Inhalt.
    this.logger.warn(`Whisper-Engine unerwartet beendet (Code ${String(code)}).`, {
      code,
      suppressedLines: this.nativeLogBuffer.size,
    });
    this.callbacks.onVerlust(null);
    if (this.restarts >= MAX_RESTARTS) {
      const message = texte().engine.mehrfachAbgestuerzt;
      this.logger.error(message);
      if (!this.settleStart(err(message))) {
        this.callbacks.onFatal(message);
      }
      return;
    }
    this.restarts += 1;
    this.logger.info(
      `Starte Whisper-Engine neu (Versuch ${String(this.restarts)}/${String(MAX_RESTARTS)}).`,
    );
    this.callbacks.onNeustart();
    this.spawnAndInit();
  }

  /** Loest wartende Abschluesse auf; haengen darf ihr Aufrufer nie. */
  private brichAbschluesseAb(): void {
    for (const abschluss of [...this.pendingFlushes.values()]) {
      abschluss.ende('abgebrochen');
    }
  }

  private meldeFortschritt(): void {
    for (const abschluss of this.pendingFlushes.values()) {
      abschluss.fortschritt();
    }
  }

  private resolvePending(requestId: string, result: Result<TranscriptEvent | null, string>): void {
    const entry = this.pending.get(requestId);
    if (entry !== undefined) {
      this.pending.delete(requestId);
      entry.resolve(result);
    }
  }

  private post(command: WorkerCommand): void {
    if (this.child === null) {
      return;
    }
    // Hinweis: Electron-IPC/utilityProcess unterstuetzt in der transfer-Liste
    // nur MessagePortMain, keine ArrayBuffer. PCM wird daher per strukturiertem
    // Klonen uebergeben (Kopie). Bei ca. 100-ms-Chunks unkritisch.
    this.child.postMessage(command);
  }

  /** Kontinuierlicher Modus: PCM-Chunk an die Engine geben. */
  sendAudioChunk(pcm: ArrayBuffer): void {
    if (!this.ready) {
      return;
    }
    this.post({ type: 'audio-chunk', pcm });
  }

  /** Laufendes Segment jetzt verarbeiten (z. B. bei Stop der Aufnahme). */
  flush(): void {
    this.post({ type: 'flush' });
  }

  /**
   * Wie flush(), wartet aber, bis der Worker alles verarbeitet hat (alle
   * Transkript-Events sind dann zugestellt). Solange er rechnet, gibt es keine
   * Frist: Auf einem langsamen Rechner dauert ein langes Diktat Minuten. Erst
   * wenn `stillstandMs` lang kein Lebenszeichen kommt, endet das Warten.
   */
  flushAndWait(stillstandMs: number): Promise<Abschluss> {
    if (!this.ready || this.child === null) {
      return Promise.resolve('abgebrochen');
    }
    this.requestCounter += 1;
    const requestId = `flush-${String(this.requestCounter)}`;
    return new Promise((resolve) => {
      let frist: NodeJS.Timeout | undefined;
      const ende = (ausgang: Abschluss): void => {
        clearTimeout(frist);
        this.pendingFlushes.delete(requestId);
        resolve(ausgang);
      };
      const fortschritt = (): void => {
        clearTimeout(frist);
        const gestellt = Date.now();
        frist = setTimeout(() => {
          if (Date.now() - gestellt > stillstandMs + SCHLAF_TOLERANZ_MS) {
            // Der Rechner hat geschlafen, die Engine also auch: neue Frist.
            fortschritt();
            return;
          }
          this.logger.error(
            `Die Whisper-Engine steht seit ${String(stillstandMs)} ms still, das Warten endet.`,
          );
          ende('stillstand');
        }, stillstandMs);
      };
      fortschritt();
      this.pendingFlushes.set(requestId, { ende, fortschritt });
      this.post({ type: 'flush', requestId });
    });
  }

  /**
   * Neue Aufnahme beginnen. Noch offene Abschluesse frueherer Aufnahmen laufen
   * zu Ende, ihre Texte tragen deren Nummer.
   */
  beginneSitzung(nummer: number): void {
    this.sitzung = nummer;
    this.post({ type: 'reset', sitzung: nummer });
  }

  /** Alles Aufgenommene sofort verwerfen; was noch eintrifft, zaehlt nicht mehr. */
  verwerfen(): void {
    this.verworfenBis = this.sitzung;
    this.post({ type: 'verwerfen' });
    this.brichAbschluesseAb();
  }

  /**
   * Diktat-Kontext (Sprache plus Initial-Prompt des Fach-Woerterbuchs) fuer
   * alle folgenden Transkriptionen setzen; `prompt: null` loescht den
   * Prompt. Es werden NIE Prompt-Inhalte geloggt. Das passende Modell muss
   * bereits geladen sein (Modellwechsel = Neustart, siehe Orchestrator).
   */
  setContext(context: DictationContext): void {
    this.lastContext = context;
    this.post({
      type: 'set-context',
      language: context.language,
      prompt: context.prompt,
      // Sprache reist im Kontext mit: der Worker uebersetzt damit
      // seine eigenen Fehlertexte, auch nach einem Sprachwechsel.
      uiLanguage: getUiLanguage(),
    });
  }

  /**
   * Nur Dev/Test (Prompt-Beweis): der zuletzt an den Worker gesendete
   * Diktat-Kontext (Sprache plus Initial-Prompt). Wird ausschliesslich ueber
   * den Test-IPC-Kanal dev:get-last-context abgefragt, nie im Produkt.
   */
  get lastSentContext(): DictationContext | null {
    return this.lastContext;
  }

  /**
   * Einmal-Transkription eines vollstaendigen PCM-Segments (Dev-/Test-Injekt).
   * Durchlaeuft dieselbe VAD-Schleuse: Stille liefert `ok(null)`.
   */
  transcribeSegment(pcm: ArrayBuffer): Promise<Result<TranscriptEvent | null, string>> {
    if (!this.ready) {
      return Promise.resolve(err(texte().engine.nochNichtBereit));
    }
    this.requestCounter += 1;
    const requestId = `seg-${String(this.requestCounter)}`;
    return new Promise((resolve) => {
      this.pending.set(requestId, { resolve });
      this.post({ type: 'segment', pcm, requestId });
    });
  }

  /** Fährt die Engine geordnet herunter. */
  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    this.settleStart(err(texte().engine.beendetVorErgebnis));
    const child = this.child;
    if (child !== null) {
      this.post({ type: 'shutdown' });
      // Kurze Kulanzzeit fuer sauberes release(), dann hart beenden.
      await new Promise((resolve) => setTimeout(resolve, 200));
      child.kill();
      this.child = null;
    }
  }

  get isReady(): boolean {
    return this.ready;
  }
}
