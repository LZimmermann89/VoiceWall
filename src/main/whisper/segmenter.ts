/**
 * Kernlogik der Sprachsegmentierung und Transkription, entkoppelt vom
 * Prozessmodell. Sowohl der utilityProcess-Worker als auch der lokale
 * Integrationstest nutzen genau diese Funktionen; nur das Prozessdrumherum
 * (utilityProcess vs. direkter Node-Aufruf) unterscheidet sich.
 *
 * Die harte Anti-Halluzinations-Regel lebt hier: transkribiert wird nur, wenn
 * der Silero-VAD Sprache erkennt. Stille/Geraeusch liefert bewusst keinen Text.
 */
import type {
  TranscribeResult,
  VadOptions,
  VadSegment,
  WhisperContext,
  WhisperVadContext,
} from '@fugood/whisper.node';
import { TARGET_SAMPLE_RATE } from '../../shared/pcm';
import type { DictationLanguage } from '../../shared/schema';
import type { Wort } from './naht';

/**
 * Kontext einer Transkription: Diktatsprache (fest uebergeben,
 * keine automatische Spracherkennung; Default 'de') und optionaler
 * Initial-Prompt aus dem Fach-Woerterbuch (Stufe 1).
 */
export interface TranscriptionContext {
  readonly language?: DictationLanguage;
  readonly prompt?: string;
}

export interface VadTuning {
  readonly threshold: number;
  readonly minSpeechDurationMs: number;
  readonly minSilenceDurationMs: number;
  readonly maxSpeechDurationS: number;
}

export interface SegmentOutcome {
  /** Erkannte VAD-Segmente (t0/t1 in Centisekunden). */
  readonly speechSegments: VadSegment[];
  /** True, wenn Sprache erkannt und transkribiert wurde. */
  readonly hadSpeech: boolean;
  /** Transkript (leer, wenn keine Sprache). */
  readonly text: string;
  /** Reine Transkriptionsdauer in ms. */
  readonly durationMs: number;
  /** Dauer des verarbeiteten Audios in ms. */
  readonly audioMs: number;
}

/** Polster, das der VAD vor und hinter jeden Sprachabschnitt legt. */
export const VAD_RAND_MS = 30;

/**
 * Feine Erkennung fuer den Schnitt bei Hoechstlaenge (siehe schnitt.ts): auch
 * kurze Pausen, und kurze Woerter gelten als Sprache statt als Teil der Pause.
 */
export function feinesTuning(tuning: VadTuning): VadTuning {
  return { ...tuning, minSpeechDurationMs: 32, minSilenceDurationMs: 100 };
}

function toVadOptions(tuning: VadTuning): VadOptions {
  return {
    threshold: tuning.threshold,
    minSpeechDurationMs: tuning.minSpeechDurationMs,
    minSilenceDurationMs: tuning.minSilenceDurationMs,
    maxSpeechDurationS: tuning.maxSpeechDurationS,
    speechPadMs: VAD_RAND_MS,
  };
}

/** Fuehrt die reine VAD-Erkennung aus (ohne Transkription). */
export async function detectSpeech(
  vad: WhisperVadContext,
  pcm: ArrayBuffer,
  tuning: VadTuning,
): Promise<VadSegment[]> {
  return vad.detectSpeechData(pcm, toVadOptions(tuning));
}

/**
 * Transkribiert einen bereits als Sprache erkannten PCM-Bereich. Diese Funktion
 * ist die EINZIGE Stelle im Code, die transcribeData aufruft: die VAD-Schleuse
 * (transcribeWithVadGate) und beide Wege des kontinuierlichen Workers gehen
 * hier durch. So gibt es nur eine Optionskonstruktion und keine Pfade, die
 * auseinanderlaufen koennen. `mitZeiten` liefert zusaetzlich Zeiten je Token,
 * am Text aendert das nichts.
 *
 * Der Puffer wird bewusst NICHT auf den Sprachbereich zugeschnitten. Ein
 * VAD-basierter Zuschnitt der Rand-Stille wurde gemessen (WER-Messstand,
 * npm run wer) und verwarf sich selbst: Er verschlechterte die WER (0.105 gegen
 * 0.085) und war nicht schneller. whisper.cpp verarbeitet die Stille selbst gut,
 * ein Zuschnitt riskiert nur Wortraender. Deshalb geht der volle Puffer an das
 * Modell.
 */
async function transkribiere(
  whisper: WhisperContext,
  pcm: ArrayBuffer,
  context: TranscriptionContext | undefined,
  mitZeiten: boolean,
): Promise<{ ergebnis: TranscribeResult; durationMs: number }> {
  const prompt = context?.prompt;
  const started = Date.now();
  const { promise } = whisper.transcribeData(pcm, {
    language: context?.language ?? 'de',
    temperature: 0,
    ...(prompt === undefined || prompt.length === 0 ? {} : { prompt }),
    ...(mitZeiten ? { tokenTimestamps: true, maxLen: 1 } : {}),
  });
  const ergebnis = await promise;
  return { ergebnis, durationMs: Date.now() - started };
}

/** Text eines bereits als Sprache erkannten PCM-Bereichs. */
export async function transcribeSpeech(
  whisper: WhisperContext,
  pcm: ArrayBuffer,
  context?: TranscriptionContext,
): Promise<{ text: string; durationMs: number }> {
  const { ergebnis, durationMs } = await transkribiere(whisper, pcm, context, false);
  // Nur den primitiven Text uebernehmen, nie das Napi-Ergebnisobjekt.
  return { text: ergebnis.result.trim(), durationMs };
}

/** Wie transcribeSpeech, liefert den Text aber wortweise mit Zeiten. */
export async function transcribeWoerter(
  whisper: WhisperContext,
  pcm: ArrayBuffer,
  context?: TranscriptionContext,
): Promise<{ woerter: Wort[]; durationMs: number }> {
  const { ergebnis, durationMs } = await transkribiere(whisper, pcm, context, true);
  return { woerter: alsWoerter(ergebnis), durationMs };
}

/** Setzt die Token (t0/t1 in Millisekunden) zu Woertern zusammen. */
export function alsWoerter({
  result,
  segments,
}: Pick<TranscribeResult, 'result' | 'segments'>): Wort[] {
  const woerter: Wort[] = [];
  for (const { text, t0, t1 } of segments) {
    const letztes = woerter.at(-1);
    if (text.trim() === '') {
      continue;
    }
    if (letztes === undefined || /^\s/.test(text)) {
      woerter.push({ text: text.trim(), beginn: t0 / 1000, ende: t1 / 1000 });
    } else {
      woerter[woerter.length - 1] = {
        text: letztes.text + text.trim(),
        beginn: letztes.beginn,
        ende: t1 / 1000,
      };
    }
  }
  // Ein seltenes Zeichen kann ueber zwei Token verteilt sein und ist dann in
  // beiden unlesbar. Der Gesamttext ist immer heil.
  const heil = result.trim().split(/\s+/);
  return heil.length === woerter.length
    ? woerter.map((wort, index) => ({ ...wort, text: heil[index] ?? wort.text }))
    : woerter;
}

/**
 * VAD-Schleuse plus Transkription. Findet der VAD keine Sprache, wird nicht
 * transkribiert und hadSpeech=false zurueckgegeben (kein Halluzinationstext).
 *
 * `context` traegt die Diktatsprache (fest, Default 'de') und den optionalen
 * Initial-Prompt aus dem Fach-Woerterbuch (Stufe 1). Beides wird NUR an
 * transcribeData gereicht, NIE an den VAD: die Anti-Halluzinations-Schleuse
 * entscheidet vor und unabhaengig davon, Stille erzeugt auch mit gesetztem
 * Prompt keinen Text.
 */
export async function transcribeWithVadGate(
  whisper: WhisperContext,
  vad: WhisperVadContext,
  pcm: ArrayBuffer,
  tuning: VadTuning,
  context?: TranscriptionContext,
): Promise<SegmentOutcome> {
  const audioMs = (pcm.byteLength / 2 / TARGET_SAMPLE_RATE) * 1000;
  const speechSegments = await detectSpeech(vad, pcm, tuning);
  if (speechSegments.length === 0) {
    return { speechSegments, hadSpeech: false, text: '', durationMs: 0, audioMs };
  }
  const { text, durationMs } = await transcribeSpeech(whisper, pcm, context);
  return { speechSegments, hadSpeech: true, text, durationMs, audioMs };
}
