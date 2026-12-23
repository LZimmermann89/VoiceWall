/**
 * Sprachpuffer des kontinuierlichen Modus: sammelt PCM-Chunks, erkennt per VAD
 * das Ende eines Sprachsegments und gibt es an die Transkription.
 *
 * Reihenfolge-Regel: Jeder Schritt läuft über EINE Warteschlange, auch das
 * Anhängen eines Chunks. Ein Chunk, der während einer laufenden Transkription
 * eintrifft, kommt dadurch erst nach dem Leeren in den Puffer und gehört zum
 * nächsten Segment. Würde er sofort angehängt, ginge er beim Leeren verloren.
 *
 * VAD und Transkription werden hereingereicht, damit der Ablauf ohne Modell
 * prüfbar ist.
 */
import type { VadSegment } from '@fugood/whisper.node';
import { TARGET_SAMPLE_RATE } from '../../shared/pcm';
import { isEndpointReached, type VadTuning } from './segmenter';

export interface SprachpufferAnschluesse {
  readonly tuning: VadTuning;
  readonly detectSpeech: (pcm: ArrayBuffer) => Promise<VadSegment[]>;
  readonly transcribe: (pcm: ArrayBuffer) => Promise<{ text: string; durationMs: number }>;
  readonly onTranscript: (transcript: {
    text: string;
    durationMs: number;
    audioMs: number;
  }) => void;
  readonly onSilence: () => void;
}

/** Reiht eine Aufgabe in die gemeinsame Verarbeitungskette ein. */
export type Einreihen = (aufgabe: () => Promise<void>) => void;

export class Sprachpuffer {
  private chunks: Int16Array[] = [];
  private samples = 0;

  constructor(
    private readonly einreihen: Einreihen,
    private readonly anschluesse: SprachpufferAnschluesse,
  ) {}

  /** Nimmt einen Chunk an und prüft danach, ob ein Segment abgeschlossen ist. */
  push(pcm: ArrayBuffer): void {
    const chunk = new Int16Array(pcm);
    this.einreihen(async () => {
      this.chunks.push(chunk);
      this.samples += chunk.length;
      await this.pruefeSegmentende();
    });
  }

  /** Verarbeitet den Rest des Puffers, unabhängig von einer Sprechpause. */
  flush(verarbeite: (pcm: ArrayBuffer) => Promise<void>, danach: () => void): void {
    this.einreihen(async () => {
      if (this.samples > 0) {
        const pcm = this.kopie();
        this.leeren();
        await verarbeite(pcm);
      }
      danach();
    });
  }

  /** Verwirft alles, was bis zu diesem Aufruf eingegangen ist. */
  reset(): void {
    this.einreihen(() => {
      this.leeren();
      return Promise.resolve();
    });
  }

  /** Nullt die Chunks aktiv und setzt den Puffer zurück. */
  leeren(): void {
    for (const chunk of this.chunks) {
      chunk.fill(0);
    }
    this.chunks = [];
    this.samples = 0;
  }

  private kopie(): ArrayBuffer {
    const combined = new Int16Array(this.samples);
    let offset = 0;
    for (const chunk of this.chunks) {
      combined.set(chunk, offset);
      offset += chunk.length;
    }
    return combined.buffer;
  }

  private async pruefeSegmentende(): Promise<void> {
    if (this.samples === 0) {
      return;
    }
    const { tuning } = this.anschluesse;
    const totalSec = this.samples / TARGET_SAMPLE_RATE;
    const minNeededSec = (tuning.minSpeechDurationMs + tuning.minSilenceDurationMs) / 1000;
    const forceByMaxLength = totalSec >= tuning.maxSpeechDurationS;
    if (totalSec < minNeededSec && !forceByMaxLength) {
      return;
    }

    const pcm = this.kopie();
    const speechSegments = await this.anschluesse.detectSpeech(pcm);
    if (speechSegments.length === 0) {
      // Nur Stille oder Geräusch. Bei Überlänge verwerfen, kein Text.
      if (forceByMaxLength) {
        this.leeren();
      }
      return;
    }

    const { endpoint, enoughSpeech } = isEndpointReached(totalSec, speechSegments, tuning);
    if ((!endpoint && !forceByMaxLength) || !enoughSpeech) {
      return;
    }

    const { text, durationMs } = await this.anschluesse.transcribe(pcm);
    this.leeren();
    if (text.length > 0) {
      this.anschluesse.onTranscript({ text, durationMs, audioMs: totalSec * 1000 });
    } else {
      this.anschluesse.onSilence();
    }
  }
}
