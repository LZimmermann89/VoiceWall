/**
 * Whisper-Engine als Electron-utilityProcess-Entry.
 *
 * Verortung: Whisper und Silero-VAD laufen hier im isolierten
 * utilityProcess, nie im Main-Prozess und nie im Renderer. Ein
 * nativer Absturz reisst so nur dieses Kind mit, der Main-Prozess ueberlebt
 * und startet die Engine neu (siehe engine-manager.ts).
 *
 * Aufgaben:
 * - Modell und VAD einmalig laden, im RAM halten.
 * - Kontinuierlichen PCM-Strom akkumulieren und per Silero-VAD das Sprachende
 *   erkennen (Endpointing, siehe sprachpuffer.ts). Abgeschlossene Segmente an
 *   transcribeData geben.
 * - Stille erzeugt keinen Text (Anti-Halluzination).
 * - Nach jedem verarbeiteten Segment das Roh-PCM aktiv nullen.
 * - Wartet der Main-Prozess auf den Abschluss, Lebenszeichen senden, solange
 *   gerechnet wird (siehe fortschritt.ts).
 *
 * Codier-Regel: von Napi-Rueckgaben werden nur primitive Felder (Text-String)
 * ueber die Prozessgrenze geschickt, nie das ganze Objekt.
 */
import {
  addNativeLogListener,
  initWhisper,
  initWhisperVad,
  toggleNativeLog,
  type WhisperContext,
  type WhisperVadContext,
} from '@fugood/whisper.node';
import { KATALOGE } from '../../shared/i18n';
import type { DictationLanguage, UiLanguage } from '../../shared/schema';
import { Fortschrittsmelder } from './fortschritt';
import { workerCommandSchema, type WorkerCommand, type WorkerEvent } from './protocol';
import {
  detectSpeech,
  feinesTuning,
  transcribeSpeech,
  transcribeWithVadGate,
  transcribeWoerter,
  type TranscriptionContext,
  type VadTuning,
} from './segmenter';
import { Sprachpuffer } from './sprachpuffer';

// Electron stellt im utilityProcess `process.parentPort` bereit. Minimal und
// typsicher gekapselt, um kein `any` zu benoetigen.
interface ParentPortLike {
  on(event: 'message', listener: (messageEvent: { data: unknown }) => void): void;
  postMessage(message: WorkerEvent): void;
}
const parentPort = (process as unknown as { parentPort: ParentPortLike }).parentPort;

function send(event: WorkerEvent): void {
  parentPort.postMessage(event);
}

interface EngineState {
  whisper: WhisperContext;
  vad: WhisperVadContext;
  tuning: VadTuning;
  puffer: Sprachpuffer;
}

let state: EngineState | null = null;

/**
 * Diktat-Kontext (Stufe 1), gesetzt per `set-context`:
 * Initial-Prompt aus dem Fach-Woerterbuch und feste Diktatsprache der
 * aktiven Firma. Beides beeinflusst NUR transcribeData; die VAD-Schleuse
 * (Anti-Halluzination) laeuft davor und unabhaengig davon. Das geladene
 * Modell passt der EngineManager zur Sprache an (Neustart bei Wechsel).
 */
let initialPrompt: string | null = null;
let dictationLanguage: DictationLanguage = 'de';

/**
 * Sprache der Oberflaeche: reist mit `init` und `set-context`
 * mit und waehlt die wenigen nutzersichtbaren Fehlertexte dieses Workers
 * aus dem geteilten Katalog. Default Deutsch.
 */
let uiLanguage: UiLanguage = 'de';

/** Serialisiert die Verarbeitung, damit Segmente nicht ueberlappen. */
let processing: Promise<void> = Promise.resolve();

/** Nummer der Aufnahme, deren Audio gerade verarbeitet wird. */
let sitzung = 0;

const fortschritt = new Fortschrittsmelder(
  () => {
    const { user, system } = process.cpuUsage();
    return (user + system) / 1000;
  },
  () => {
    send({ type: 'fortschritt', restMs: state?.puffer.rueckstandMs() ?? 0 });
  },
);

/** Aktueller Diktat-Kontext fuer den naechsten transcribeData-Aufruf. */
function kontext(): TranscriptionContext {
  return {
    language: dictationLanguage,
    ...(initialPrompt === null ? {} : { prompt: initialPrompt }),
  };
}

/**
 * Verarbeitet ein vollstaendiges Segment (VAD-Schleuse + Transkription), mit
 * `requestId` als Einmal-Transkription, sonst als Rest der laufenden Aufnahme.
 */
async function processSegment(
  active: EngineState,
  pcm: ArrayBuffer,
  requestId?: string,
  bereinige: (text: string) => string = (text) => text,
): Promise<void> {
  const outcome = await transcribeWithVadGate(
    active.whisper,
    active.vad,
    pcm,
    active.tuning,
    kontext(),
  );
  const text = bereinige(outcome.text);
  // Eine Einmal-Transkription beantwortet ihre Anfrage auch mit leerem Text.
  if (!outcome.hadSpeech || (requestId === undefined && text.length === 0)) {
    send(requestId === undefined ? { type: 'silence' } : { type: 'silence', requestId });
    return;
  }
  send({
    type: 'transcript',
    text,
    durationMs: outcome.durationMs,
    audioMs: outcome.audioMs,
    ...(requestId === undefined ? { sitzung } : { requestId }),
  });
}

/** Sprachpuffer des kontinuierlichen Modus, verdrahtet mit VAD und Whisper. */
function createSprachpuffer(
  whisper: WhisperContext,
  vad: WhisperVadContext,
  tuning: VadTuning,
): Sprachpuffer {
  return new Sprachpuffer(enqueue, {
    tuning,
    detectSpeech: (pcm, fein) => detectSpeech(vad, pcm, fein ? feinesTuning(tuning) : tuning),
    transcribe: (pcm) => transcribeSpeech(whisper, pcm, kontext()),
    transcribeWoerter: (pcm) => transcribeWoerter(whisper, pcm, kontext()),
    onTranscript: (transcript) => {
      send({ type: 'transcript', ...transcript, sitzung });
    },
    onSilence: () => {
      send({ type: 'silence' });
    },
    onVerlust: () => {
      send({ type: 'verlust', sitzung });
    },
  });
}

function enqueue(task: () => Promise<void>): void {
  processing = processing.then(task).catch((error: unknown) => {
    send({
      type: 'transcribe-error',
      message: error instanceof Error ? error.message : String(error),
    });
  });
}

async function handleInit(command: Extract<WorkerCommand, { type: 'init' }>): Promise<void> {
  try {
    addNativeLogListener((level, text) => {
      send({ type: 'log', level, text });
    });
    await toggleNativeLog(true);

    const whisper = await initWhisper({
      filePath: command.whisperModelPath,
      useGpu: command.useGpu,
    });
    const vad = await initWhisperVad({
      filePath: command.sileroModelPath,
      useGpu: false,
      // Das Modell ist winzig: Mehrere Faeden verbringen die Zeit mit Warten
      // aufeinander und bremsen auf einem ausgelasteten Rechner alles aus.
      nThreads: 1,
    });
    const tuning: VadTuning = {
      threshold: command.vadThreshold,
      minSpeechDurationMs: command.minSpeechDurationMs,
      minSilenceDurationMs: command.minSilenceDurationMs,
      maxSpeechDurationS: command.maxSpeechDurationS,
    };
    state = { whisper, vad, tuning, puffer: createSprachpuffer(whisper, vad, tuning) };
    send({ type: 'ready' });
  } catch (error) {
    send({ type: 'init-error', message: error instanceof Error ? error.message : String(error) });
  }
}

function handleCommand(command: WorkerCommand): void {
  switch (command.type) {
    case 'init':
      if (command.uiLanguage !== undefined) {
        uiLanguage = command.uiLanguage;
      }
      enqueue(() => handleInit(command));
      return;
    case 'audio-chunk':
      state?.puffer.push(command.pcm);
      return;
    case 'flush': {
      const active = state;
      const requestId = command.requestId;
      if (active === null) {
        // Auch ohne Engine deterministisch antworten, damit ein wartender
        // Aufrufer (Hotkey-Stop) nie haengt.
        if (requestId !== undefined) {
          send({ type: 'flush-done', requestId });
        }
        return;
      }
      if (requestId !== undefined) {
        fortschritt.beginne();
      }
      active.puffer.flush(
        (pcm, bereinige) => processSegment(active, pcm, undefined, bereinige),
        () => {
          // Nach der Segmentverarbeitung melden: alle Transkript-/Silence-
          // Events des Flushs sind zu diesem Zeitpunkt bereits gesendet.
          if (requestId !== undefined) {
            fortschritt.beende();
            send({ type: 'flush-done', requestId });
          }
        },
      );
      return;
    }
    case 'reset':
      state?.puffer.reset();
      enqueue(() => {
        sitzung = command.sitzung;
        return Promise.resolve();
      });
      return;
    case 'verwerfen':
      state?.puffer.verwerfen();
      return;
    case 'set-context':
      // In der Verarbeitungskette setzen, damit ein laufendes Segment noch
      // mit dem bisherigen Kontext abgeschlossen wird (deterministisch).
      // Die UI-Sprache wirkt sofort (betrifft nur Fehlertexte).
      if (command.uiLanguage !== undefined) {
        uiLanguage = command.uiLanguage;
      }
      enqueue(() => {
        initialPrompt = command.prompt;
        dictationLanguage = command.language;
        return Promise.resolve();
      });
      return;
    case 'segment': {
      const active = state;
      if (active === null) {
        send({
          type: 'transcribe-error',
          message: KATALOGE[uiLanguage].main.engine.nichtBereit,
          requestId: command.requestId,
        });
        return;
      }
      enqueue(() => processSegment(active, command.pcm, command.requestId));
      return;
    }
    case 'shutdown':
      state?.puffer.verwerfen();
      enqueue(async () => {
        if (state !== null) {
          await state.whisper.release();
          await state.vad.release();
          state = null;
        }
        setTimeout(() => process.exit(0), 50);
      });
      return;
  }
}

parentPort.on('message', (messageEvent) => {
  const parsed = workerCommandSchema.safeParse(messageEvent.data);
  if (!parsed.success) {
    send({
      type: 'transcribe-error',
      message: KATALOGE[uiLanguage].main.engine.ungueltigeNachricht(parsed.error.message),
    });
    return;
  }
  handleCommand(parsed.data);
});
