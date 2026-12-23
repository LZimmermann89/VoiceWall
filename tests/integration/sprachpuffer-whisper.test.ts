/**
 * Fortlaufendes Diktat gegen die echten Modelle: Das Test-WAV wird zweimal
 * gesprochen, mit einer kurzen Pause dazwischen. Der zweite Durchgang kommt an,
 * WÄHREND der erste noch verschriftet wird. Er muss vollständig ankommen.
 * Läuft wie die übrigen Modelltests nur lokal.
 */
import { join } from 'node:path';
import {
  initWhisper,
  initWhisperVad,
  type WhisperContext,
  type WhisperVadContext,
} from '@fugood/whisper.node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  detectSpeech,
  transcribeSpeech,
  transcribeWithVadGate,
  type VadTuning,
} from '../../src/main/whisper/segmenter';
import { Sprachpuffer } from '../../src/main/whisper/sprachpuffer';
import {
  loadWavPcm,
  makeSilencePcm,
  modelsAvailable,
  sileroModelPath,
  whisperModelPath,
} from './model-fixtures';

const TUNING: VadTuning = {
  threshold: 0.5,
  minSpeechDurationMs: 250,
  minSilenceDurationMs: 500,
  maxSpeechDurationS: 25,
};
/** 100 ms bei 16 kHz und 16 Bit. */
const CHUNK_BYTES = 3200;
const wavPath = join(import.meta.dirname, '..', 'fixtures', 'testdiktat-de.wav');

function inChunks(pcm: ArrayBuffer): ArrayBuffer[] {
  const out: ArrayBuffer[] = [];
  for (let i = 0; i < pcm.byteLength; i += CHUNK_BYTES) {
    out.push(pcm.slice(i, i + CHUNK_BYTES));
  }
  return out;
}

const woerter = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

describe.skipIf(!modelsAvailable)('Sprachpuffer mit Whisper (lokal, Modelle vorhanden)', () => {
  let whisper: WhisperContext;
  let vad: WhisperVadContext;

  beforeAll(async () => {
    whisper = await initWhisper({
      filePath: whisperModelPath,
      useGpu: process.platform === 'darwin',
    });
    vad = await initWhisperVad({ filePath: sileroModelPath, useGpu: false, nThreads: 4 });
  });

  afterAll(async () => {
    await whisper.release();
    await vad.release();
  });

  it('verliert nichts, wenn nach der Sprechpause sofort weitergesprochen wird', async () => {
    const einzeln = await transcribeWithVadGate(whisper, vad, loadWavPcm(wavPath), TUNING);
    const texte: string[] = [];
    let kette: Promise<void> = Promise.resolve();
    let zweiterGesendet = false;
    const puffer = new Sprachpuffer(
      (aufgabe) => {
        kette = kette.then(aufgabe);
      },
      {
        tuning: TUNING,
        detectSpeech: (pcm) => detectSpeech(vad, pcm, TUNING),
        transcribe: (pcm) => {
          if (!zweiterGesendet) {
            zweiterGesendet = true;
            inChunks(loadWavPcm(wavPath)).forEach((chunk) => {
              puffer.push(chunk);
            });
          }
          return transcribeSpeech(whisper, pcm);
        },
        onTranscript: ({ text }) => texte.push(text),
        onSilence: () => undefined,
      },
    );

    [...inChunks(loadWavPcm(wavPath)), ...inChunks(makeSilencePcm(0.7))].forEach((chunk) => {
      puffer.push(chunk);
    });
    let vorher: Promise<void> | null = null;
    while (vorher !== kette) {
      vorher = kette;
      await kette;
    }
    puffer.flush(
      async (pcm) => {
        const rest = await transcribeWithVadGate(whisper, vad, pcm, TUNING);
        if (rest.hadSpeech) {
          texte.push(rest.text);
        }
      },
      () => undefined,
    );
    await kette;

    console.log(`[Integration] Einzeln: "${einzeln.text}" | Fortlaufend: "${texte.join(' | ')}"`);
    expect(zweiterGesendet).toBe(true);
    expect(woerter(texte.join(' ')).length).toBeGreaterThanOrEqual(
      woerter(einzeln.text).length * 2 - 1,
    );
  });
});
