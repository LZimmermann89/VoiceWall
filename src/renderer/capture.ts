/**
 * Audio-Aufnahme im versteckten Capture-Fenster (nur Web-Audio, keine
 * Node-/Electron-APIs). Liefert 16-bit-PCM-Chunks (16 kHz mono) per
 * Preload-Bruecke an den Main-Prozess.
 *
 * Ablauf:
 * 1. getUserMedia mono, DSP-Filter bewusst aus (bessere Whisper-Genauigkeit).
 * 2. AudioContext mit angeforderten 16 kHz; erzwingt das OS 48 kHz, wird im
 *    Hauptthread defensiv per linearer Interpolation resampled.
 * 3. Ein AudioWorklet (als Blob-URL geladen, file://-Falle umgangen) schiebt
 *    Float32-Chunks ca. alle 100 ms an den Hauptthread.
 * 4. Hauptthread: resamplen (falls noetig), Float32 -> Int16 (Clamping), per
 *    Bruecke an den Main-Prozess. Nichts wird auf Platte geschrieben.
 * 5. Stopp: Der Worklet gibt erst seinen angefangenen Block heraus, dann geht
 *    das Mikrofon zu und der Stopp wird bestaetigt. So fehlt die letzte Silbe
 *    nicht, wenn beim letzten Wort schon gestoppt wird.
 */
import { float32ToInt16, resampleLinear, TARGET_SAMPLE_RATE } from '../shared/pcm';

const capture = window.voicewallCapture;

/**
 * Worklet-Quelltext als String. Er akkumuliert Float32-Frames und postet ca.
 * alle 100 ms einen zusammenhaengenden Block an den Hauptthread. Auf jede
 * Nachricht hin gibt er den angefangenen Block heraus, dahinter `null` als
 * Endezeichen. Laeuft im AudioWorkletGlobalScope, wo `sampleRate` und
 * `registerProcessor` global sind.
 */
const workletSource = `
class PcmCollector extends AudioWorkletProcessor {
  constructor() {
    super();
    // Ca. 100 ms pro Block (bei ctx-Abtastrate, nicht zwingend 16 kHz).
    this.blockSize = Math.max(1, Math.round(sampleRate * 0.1));
    this.buffer = new Float32Array(this.blockSize);
    this.offset = 0;
    this.port.onmessage = () => {
      if (this.offset > 0) {
        this.port.postMessage(this.buffer.slice(0, this.offset));
        this.offset = 0;
      }
      this.port.postMessage(null);
    };
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) {
      return true;
    }
    const channel = input[0];
    if (!channel) {
      return true;
    }
    for (let i = 0; i < channel.length; i += 1) {
      this.buffer[this.offset] = channel[i];
      this.offset += 1;
      if (this.offset >= this.blockSize) {
        // Kopie posten, damit der interne Puffer weiter genutzt werden kann.
        this.port.postMessage(this.buffer.slice(0, this.offset));
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('pcm-collector', PcmCollector);
`;

interface CaptureRuntime {
  stream: MediaStream;
  context: AudioContext;
  node: AudioWorkletNode;
  source: MediaStreamAudioSourceNode;
  blobUrl: string;
  /** Laeuft, sobald der Worklet seinen Rest herausgegeben hat. */
  restIstDa: Promise<void>;
}

/** So lange darf der Worklet fuer seinen Rest brauchen; es sind Millisekunden. */
const REST_FRIST_MS = 500;

let runtime: CaptureRuntime | null = null;
/**
 * Kennung des Starts, der gerade das Mikrofon oeffnet. Ein Stopp loescht sie:
 * getUserMedia laesst sich nicht abbrechen, der Start prueft deshalb nach jedem
 * Warten, ob er noch gilt, und gibt das Mikrofon sonst sofort wieder frei.
 */
let laufenderStart: symbol | null = null;

/** Mikrofon, Audio-Kontext und Worklet-URL freigeben. */
async function gibFrei(
  stream: MediaStream | null,
  context: AudioContext | null,
  blobUrl: string | null,
): Promise<void> {
  for (const track of stream?.getTracks() ?? []) {
    track.stop();
  }
  if (blobUrl !== null) {
    URL.revokeObjectURL(blobUrl);
  }
  await context?.close();
}

async function startCapture(): Promise<void> {
  if (runtime !== null) {
    // Laeuft schon (Testaufnahme); wer dazukommt, wartet auch auf die Meldung.
    capture.reportStarted();
    return;
  }
  if (laufenderStart !== null) {
    return;
  }
  const start = Symbol('aufnahmestart');
  laufenderStart = start;
  const ueberholt = (): boolean => laufenderStart !== start;
  let stream: MediaStream | null = null;
  let context: AudioContext | null = null;
  let blobUrl: string | null = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });

    if (ueberholt()) {
      await gibFrei(stream, context, blobUrl);
      return;
    }

    context = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });
    const contextRate = context.sampleRate;

    // AudioWorklet-Modul als Blob-URL laden (umgeht die file://-Falle).
    const blob = new Blob([workletSource], { type: 'application/javascript' });
    blobUrl = URL.createObjectURL(blob);
    await context.audioWorklet.addModule(blobUrl);
    if (ueberholt()) {
      await gibFrei(stream, context, blobUrl);
      return;
    }

    const source = context.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(context, 'pcm-collector');

    let meldeRest = (): void => undefined;
    const restIstDa = new Promise<void>((erledigt) => {
      meldeRest = erledigt;
    });
    node.port.onmessage = (event: MessageEvent<Float32Array | null>): void => {
      const frame = event.data;
      if (frame === null) {
        meldeRest();
        return;
      }
      // Defensiv resamplen, falls das OS nicht 16 kHz geliefert hat.
      const resampled =
        contextRate === TARGET_SAMPLE_RATE
          ? frame
          : resampleLinear(frame, contextRate, TARGET_SAMPLE_RATE);
      const int16 = float32ToInt16(resampled);
      // In einen frischen ArrayBuffer kopieren (definitiv ArrayBuffer, nicht
      // SharedArrayBuffer) und an den Main-Prozess uebergeben.
      const payload = new ArrayBuffer(int16.byteLength);
      new Int16Array(payload).set(int16);
      capture.sendPcm(payload);
    };

    source.connect(node);
    // Der Worklet muss laufen; eine Ausgabe an die Lautsprecher ist unnoetig
    // und wird bewusst nicht verbunden (kein node.connect(context.destination)).
    const active: CaptureRuntime = { stream, context, node, source, blobUrl, restIstDa };
    runtime = active;
    for (const track of stream.getTracks()) {
      // Kommt nur, wenn das Geraet wegfaellt, nicht beim eigenen Stopp.
      track.onended = (): void => {
        void meldeVerlust(active);
      };
    }
    capture.reportStarted();
  } catch (error) {
    // Nach einem Stopp interessiert der Fehler niemanden mehr. Sonst nur das
    // technische DETAIL senden: die nutzersichtbare Meldung baut der
    // Main-Prozess aus dem Text-Katalog in der aktuellen UI-Sprache
    // (orchestrator.ts, Kanal capture:error).
    if (!ueberholt()) {
      capture.reportError(error instanceof Error ? error.message : String(error));
    }
    await gibFrei(stream, context, blobUrl);
  } finally {
    if (!ueberholt()) {
      laufenderStart = null;
    }
  }
}

/** Holt den letzten Ton ab und schliesst dann das Mikrofon. */
async function beende(active: CaptureRuntime): Promise<void> {
  active.node.port.postMessage('rest');
  await Promise.race([
    active.restIstDa,
    new Promise((abgelaufen) => setTimeout(abgelaufen, REST_FRIST_MS)),
  ]);
  active.source.disconnect();
  active.node.disconnect();
  active.node.port.onmessage = null;
  await gibFrei(active.stream, active.context, active.blobUrl);
}

/** Beantwortet jeden Stopp, auch wenn nichts lief: Der Main-Prozess wartet. */
async function stopCapture(): Promise<void> {
  laufenderStart = null;
  const active = runtime;
  runtime = null;
  try {
    if (active !== null) {
      await beende(active);
    }
  } finally {
    capture.reportStopped();
  }
}

/** Das Mikrofon ist weg. Was bis dahin gesprochen wurde, zaehlt noch. */
async function meldeVerlust(active: CaptureRuntime): Promise<void> {
  if (runtime !== active) {
    return;
  }
  runtime = null;
  try {
    await beende(active);
  } finally {
    capture.reportLost();
  }
}

capture.onStart(() => {
  void startCapture();
});
capture.onStop(() => {
  void stopCapture();
});
