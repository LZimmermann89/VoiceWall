/**
 * Ablauf-Tests des Sprachpuffers ohne Modell: Alles, was während einer
 * laufenden Erkennung oder Transkription gesprochen wird, muss im nächsten
 * Segment ankommen. Jeder Chunk trägt eine eigene Zahl als Kennung; am Ende
 * muss jede Kennung genau einmal verschriftet sein.
 */
import { describe, expect, it } from 'vitest';
import { Sprachpuffer } from '../../src/main/whisper/sprachpuffer';
import { TARGET_SAMPLE_RATE } from '../../src/shared/pcm';

const CHUNK_SAMPLES = TARGET_SAMPLE_RATE / 10;
const TUNING = {
  threshold: 0.5,
  minSpeechDurationMs: 200,
  minSilenceDurationMs: 200,
  maxSpeechDurationS: 2,
} as const;

/** 100 ms Ton mit einer Kennung; 0 steht für Stille. */
function ton(kennung: number): ArrayBuffer {
  return new Int16Array(CHUNK_SAMPLES).fill(kennung).buffer;
}

function kennungen(pcm: ArrayBuffer): number[] {
  const samples = new Int16Array(pcm);
  const out: number[] = [];
  for (let i = 0; i < samples.length; i += CHUNK_SAMPLES) {
    const wert = samples[i] ?? 0;
    if (wert !== 0) {
      out.push(wert);
    }
  }
  return out;
}

function aufbau(waehrendTranskription?: (lauf: number) => void, waehrendErkennung?: () => void) {
  const texte: number[][] = [];
  const fehler: unknown[] = [];
  let kette: Promise<void> = Promise.resolve();
  let laeufe = 0;
  const einreihen = (aufgabe: () => Promise<void>): void => {
    kette = kette.then(aufgabe).catch((error: unknown) => {
      fehler.push(error);
    });
  };
  const puffer = new Sprachpuffer(einreihen, {
    tuning: TUNING,
    detectSpeech: async (pcm) => {
      waehrendErkennung?.();
      await Promise.resolve();
      const samples = new Int16Array(pcm);
      let erster = -1;
      let letzter = -1;
      for (let i = 0; i < samples.length; i += CHUNK_SAMPLES) {
        if (samples[i] !== 0) {
          erster = erster === -1 ? i : erster;
          letzter = i + CHUNK_SAMPLES;
        }
      }
      // t0/t1 in Centisekunden.
      const cs = (sample: number): number => (sample / TARGET_SAMPLE_RATE) * 100;
      return erster === -1 ? [] : [{ t0: cs(erster), t1: cs(letzter) }];
    },
    transcribe: async (pcm) => {
      laeufe += 1;
      waehrendTranskription?.(laeufe);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { text: kennungen(pcm).join(' '), durationMs: 5 };
    },
    onTranscript: ({ text }) => {
      texte.push(text.split(' ').map(Number));
    },
    onSilence: () => undefined,
  });
  const fertig = async (): Promise<void> => {
    let vorher: Promise<void> | null = null;
    while (vorher !== kette) {
      vorher = kette;
      await kette;
    }
  };
  const flush = (): void => {
    puffer.flush(
      (pcm) => {
        const rest = kennungen(pcm);
        if (rest.length > 0) {
          texte.push(rest);
        }
        return Promise.resolve();
      },
      () => undefined,
    );
  };
  return { puffer, texte, fehler, fertig, flush };
}

describe('Sprachpuffer', () => {
  it('behält Ton, der während der Transkription nach einer Sprechpause eintrifft', async () => {
    const t = aufbau((lauf) => {
      if (lauf === 1) {
        for (const k of [4, 5, 6]) t.puffer.push(ton(k));
      }
    });
    for (const k of [1, 2, 3, 0, 0]) t.puffer.push(ton(k));
    await t.fertig();
    t.flush();
    await t.fertig();
    expect(t.fehler).toEqual([]);
    expect(t.texte).toEqual([
      [1, 2, 3],
      [4, 5, 6],
    ]);
  });

  it('verliert beim Schnitt nach der Höchstlänge kein Stück', async () => {
    const t = aufbau((lauf) => {
      if (lauf === 1) {
        for (let k = 21; k <= 33; k += 1) t.puffer.push(ton(k));
      }
    });
    for (let k = 1; k <= 20; k += 1) t.puffer.push(ton(k));
    await t.fertig();
    t.flush();
    await t.fertig();
    expect(t.texte.flat()).toEqual(Array.from({ length: 33 }, (_, i) => i + 1));
  });

  it('behält Ton, der während der Spracherkennung in langer Stille eintrifft', async () => {
    let erkennungen = 0;
    const t = aufbau(undefined, () => {
      erkennungen += 1;
      // Letzte Prüfung vor dem Verwerfen der überlangen Stille (20 Chunks).
      if (erkennungen === 17) {
        for (const k of [7, 8, 9]) t.puffer.push(ton(k));
      }
    });
    for (let i = 0; i < 20; i += 1) t.puffer.push(ton(0));
    await t.fertig();
    t.flush();
    await t.fertig();
    expect(t.texte).toEqual([[7, 8, 9]]);
  });

  it('reset verwirft nur, was vorher kam, auch wenn gerade transkribiert wird', async () => {
    const t = aufbau((lauf) => {
      if (lauf === 1) {
        t.puffer.push(ton(4));
        t.puffer.reset();
        for (const k of [5, 6]) t.puffer.push(ton(k));
      }
    });
    for (const k of [1, 2, 3, 0, 0]) t.puffer.push(ton(k));
    await t.fertig();
    t.flush();
    await t.fertig();
    expect(t.texte).toEqual([
      [1, 2, 3],
      [5, 6],
    ]);
  });

  it('flush nimmt keinen Ton mit, der erst danach eintrifft', async () => {
    const t = aufbau();
    for (const k of [1, 2]) t.puffer.push(ton(k));
    t.flush();
    for (const k of [3, 4]) t.puffer.push(ton(k));
    t.flush();
    await t.fertig();
    expect(t.texte).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });
});
