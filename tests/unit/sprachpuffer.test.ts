/**
 * Ablauf-Tests des Sprachpuffers ohne Modell: Alles, was während einer
 * laufenden Erkennung oder Transkription gesprochen wird, muss im nächsten
 * Segment ankommen. Jeder Chunk trägt eine eigene Zahl als Kennung; am Ende
 * muss jede Kennung genau einmal verschriftet sein. Der zweite Teil prüft bei
 * langen Diktaten, wo geschnitten wird und ob jedes Wort genau einmal ankommt.
 */
import type { VadSegment } from '@fugood/whisper.node';
import { describe, expect, it } from 'vitest';
import type { Wort } from '../../src/main/whisper/naht';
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

function aufbau(
  waehrendTranskription?: (lauf: number) => void,
  waehrendErkennung?: (pcm: ArrayBuffer) => void,
) {
  const texte: number[][] = [];
  const fehler: unknown[] = [];
  let kette: Promise<void> = Promise.resolve();
  let laeufe = 0;
  const einreihen = (aufgabe: () => Promise<void>): void => {
    kette = kette.then(aufgabe).catch((error: unknown) => {
      fehler.push(error);
    });
  };
  const verschrifte = async (pcm: ArrayBuffer): Promise<number[]> => {
    laeufe += 1;
    waehrendTranskription?.(laeufe);
    await new Promise((resolve) => setTimeout(resolve, 5));
    return kennungen(pcm);
  };
  const puffer = new Sprachpuffer(einreihen, {
    tuning: TUNING,
    detectSpeech: async (pcm) => {
      waehrendErkennung?.(pcm);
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
    transcribe: async (pcm) => ({ text: (await verschrifte(pcm)).join(' '), durationMs: 5 }),
    transcribeWoerter: async (pcm) => ({
      woerter: (await verschrifte(pcm)).map((kennung, i) => ({
        text: String(kennung),
        beginn: i / 10,
        ende: (i + 1) / 10,
      })),
      durationMs: 5,
    }),
    onTranscript: ({ text }) => {
      texte.push(text.split(' ').map(Number));
    },
    onSilence: () => undefined,
    onVerlust: () => undefined,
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
    let eingetroffen = false;
    const t = aufbau(undefined, (pcm) => {
      // Letzte Prüfung vor dem Verwerfen der überlangen Stille.
      if (!eingetroffen && pcm.byteLength / 2 >= TUNING.maxSpeechDurationS * TARGET_SAMPLE_RATE) {
        eingetroffen = true;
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

/** Vorgaben der App, siehe DEFAULT_ENGINE_TUNING. */
const APP_TUNING = {
  threshold: 0.5,
  minSpeechDurationMs: 250,
  minSilenceDurationMs: 500,
  maxSpeechDurationS: 25,
} as const;
const LAUT = 8000;
const LEISE = 400;
const sekunden = (pcm: ArrayBuffer): number => pcm.byteLength / 2 / TARGET_SAMPLE_RATE;

/**
 * Baut Ton aus Abschnitten [Dauer in Sekunden, Lautstärke]. Der letzte Wert
 * jedes 10-ms-Rasters trägt dessen laufende Nummer, damit sich nachzählen
 * lässt, ob jedes Stück genau einmal verschriftet wurde.
 */
const RASTER = TARGET_SAMPLE_RATE / 100;
function baueTon(...abschnitte: readonly (readonly [number, number])[]): ArrayBuffer {
  const laengen = abschnitte.map(([dauer]) => Math.round(dauer * 100) * RASTER);
  const ton = new Int16Array(laengen.reduce((a, b) => a + b, 0));
  let start = 0;
  abschnitte.forEach(([, pegel], index) => {
    const laenge = laengen[index] ?? 0;
    for (let i = 0; i < laenge; i += 1) {
      ton[start + i] = i % 2 === 0 ? pegel : -pegel;
    }
    start += laenge;
  });
  for (let i = RASTER - 1, nummer = 1; i < ton.length; i += RASTER, nummer += 1) {
    ton[i] = nummer;
  }
  return ton.buffer;
}

/** Nummern der enthaltenen 10-ms-Raster; `ab` ist der Abstand zum Raster. */
function rasterNummern(pcm: ArrayBuffer, startSample: number): number[] {
  const samples = new Int16Array(pcm);
  const nummern: number[] = [];
  const ab = (RASTER - 1 - (startSample % RASTER) + RASTER) % RASTER;
  for (let i = ab; i < samples.length; i += RASTER) {
    nummern.push(samples[i] ?? 0);
  }
  return nummern;
}

/**
 * Nachbildung des VAD: Sprache ist, was laut ist. Pausen und Sprachstücke
 * unter der Mindestdauer fallen weg wie beim echten Modell.
 */
function erkenneSprache(pcm: ArrayBuffer, minPause: number, minSprache: number): VadSegment[] {
  const samples = new Int16Array(pcm);
  const roh: VadSegment[] = [];
  for (let cs = 0; cs < samples.length / RASTER; cs += 1) {
    if (Math.abs(samples[cs * RASTER] ?? 0) < LEISE) {
      continue;
    }
    const letzter = roh.at(-1);
    if (letzter !== undefined && (cs - letzter.t1) * 10 < minPause) {
      letzter.t1 = cs + 1;
    } else {
      roh.push({ t0: cs, t1: cs + 1 });
    }
  }
  return roh.filter(({ t0, t1 }) => (t1 - t0) * 10 >= minSprache);
}

/** Dauer eines Wortes der nachgebildeten Verschriftung in 10-ms-Rastern. */
const WORT = 47;

/**
 * Nachbildung der Verschriftung: Alle 0,47 Sekunden ein Wort `w<Nummer>`. Ist
 * es nur teilweise im Ton, liest sie wie das echte Modell etwas anderes.
 */
function lies(pcm: ArrayBuffer): Wort[] {
  const samples = new Int16Array(pcm);
  const nummerAn = (i: number): number => samples[i] ?? 0;
  let ab = 0;
  while (
    nummerAn(ab + RASTER) !== nummerAn(ab) + 1 ||
    nummerAn(ab + 2 * RASTER) !== nummerAn(ab) + 2
  ) {
    ab += 1;
  }
  const erstes = nummerAn(ab) - 1;
  const letztes = erstes + Math.floor((samples.length - ab - 1) / RASTER);
  const woerter: Wort[] = [];
  for (let wort = Math.floor(erstes / WORT); wort * WORT <= letztes; wort += 1) {
    const von = Math.max(wort * WORT, erstes);
    const bis = Math.min((wort + 1) * WORT, letztes + 1);
    if (bis - von >= WORT / 3) {
      woerter.push({
        text: bis - von === WORT ? `w${String(wort)}` : `Bruchstück${String(wort)}`,
        beginn: (von - erstes) / 100,
        ende: (bis - erstes) / 100,
      });
    }
  }
  return woerter;
}

const istNull = (pcm: ArrayBuffer): boolean =>
  Buffer.from(pcm).equals(Buffer.alloc(pcm.byteLength));

/** Schickt Ton in 100-ms-Chunks durch den Puffer; `stau` reiht alle auf einmal ein. */
async function diktiere(
  ton: ArrayBuffer,
  optionen: {
    stau?: boolean;
    /** Kürzestes Sprachstück, das die Erkennung meldet (Millisekunden). */
    minSprache?: number;
    transcribe?: (lauf: number) => Promise<void>;
  } = {},
) {
  const segmente: ArrayBuffer[] = [];
  const texte: string[] = [];
  const verschrifte = async (pcm: ArrayBuffer): Promise<Wort[]> => {
    laeufe += 1;
    uebergebe(pcm);
    await optionen.transcribe?.(laeufe);
    segmente.push(pcm.slice(0));
    return lies(pcm);
  };
  const alsText = (woerter: Wort[]): string => woerter.map(({ text }) => text).join(' ');
  const laengenDerErkennung: number[] = [];
  const roheChunks: ArrayBuffer[] = [];
  let allesGenullt = true;
  // Jede übergebene Kopie muss genullt sein, sobald die nächste kommt.
  let zuletzt = new ArrayBuffer(0);
  const uebergebe = (pcm: ArrayBuffer): void => {
    allesGenullt &&= pcm === zuletzt || istNull(zuletzt);
    zuletzt = pcm;
  };
  let verluste = 0;
  let laeufe = 0;
  let kette: Promise<void> = Promise.resolve();
  const puffer = new Sprachpuffer(
    (aufgabe) => {
      kette = kette.then(aufgabe).catch(() => undefined);
    },
    {
      tuning: APP_TUNING,
      detectSpeech: (pcm, fein) => {
        laengenDerErkennung.push(sekunden(pcm));
        uebergebe(pcm);
        return Promise.resolve(
          fein
            ? erkenneSprache(pcm, 100, 32)
            : erkenneSprache(pcm, 500, optionen.minSprache ?? 250),
        );
      },
      transcribe: async (pcm) => ({ text: alsText(await verschrifte(pcm)), durationMs: 1 }),
      transcribeWoerter: async (pcm) => ({ woerter: await verschrifte(pcm), durationMs: 1 }),
      onTranscript: ({ text }) => {
        texte.push(text);
      },
      onSilence: () => undefined,
      onVerlust: () => {
        verluste += 1;
      },
    },
  );
  for (let i = 0; i < ton.byteLength; i += CHUNK_SAMPLES * 2) {
    const chunk = ton.slice(i, i + CHUNK_SAMPLES * 2);
    roheChunks.push(chunk);
    puffer.push(chunk);
    if (optionen.stau !== true) {
      await kette;
    }
  }
  await kette;
  const vorFlush = segmente.length;
  puffer.flush(
    async (pcm, bereinige) => {
      texte.push(bereinige(alsText(await verschrifte(pcm))));
    },
    () => undefined,
  );
  await kette;
  allesGenullt &&= [zuletzt, ...roheChunks].every(istNull);
  return {
    segmente,
    texte,
    vorFlush,
    laengenDerErkennung,
    verluste,
    allesGenullt,
  };
}

/** Jedes 10-ms-Stück des Tons ist genau einmal und in Reihenfolge angekommen. */
function erwarteLueckenlos(ton: ArrayBuffer, segmente: readonly ArrayBuffer[]): void {
  let start = 0;
  const nummern: number[] = [];
  for (const segment of segmente) {
    nummern.push(...rasterNummern(segment, start));
    start += segment.byteLength / 2;
  }
  expect(start, 'Abtastwerte insgesamt').toBe(ton.byteLength / 2);
  expect(nummern).toEqual(rasterNummern(ton, 0));
}

/** Zeitpunkte der Schnitte in Sekunden ab Diktatbeginn. */
function schnitte(segmente: readonly ArrayBuffer[]): number[] {
  let start = 0;
  return segmente.slice(0, -1).map((segment) => (start += sekunden(segment)));
}

describe('Sprachpuffer an der Höchstlänge', () => {
  it('schneidet in der längsten Pause im hinteren Teil statt mitten im Wort', async () => {
    const ton = baueTon(
      [4, LAUT],
      [0.45, 0],
      [13, LAUT],
      [0.32, 0],
      [3, LAUT],
      [0.4, 0],
      [9, LAUT],
    );
    const { segmente, allesGenullt } = await diktiere(ton);
    const [erster] = schnitte(segmente);
    expect(erster).toBeGreaterThan(20.77);
    expect(erster).toBeLessThan(21.17);
    erwarteLueckenlos(ton, segmente);
    expect(allesGenullt).toBe(true);
  });

  it('nimmt eine Pause im vorderen Teil, wenn hinten keine ist', async () => {
    const ton = baueTon([8, LAUT], [0.4, 0], [22, LAUT]);
    const { segmente } = await diktiere(ton);
    const [erster] = schnitte(segmente);
    expect(erster).toBeGreaterThan(8);
    expect(erster).toBeLessThan(8.4);
    erwarteLueckenlos(ton, segmente);
  });

  it('Rede ohne Pause: jedes Wort genau einmal, keines zerschnitten', async () => {
    const anzahl = 260;
    const ton = baueTon([(anzahl * WORT) / 100, LAUT]);
    for (const stau of [false, true]) {
      const { segmente, texte, laengenDerErkennung, allesGenullt } = await diktiere(ton, { stau });
      expect(texte.join(' ').split(' ')).toEqual(
        Array.from({ length: anzahl }, (_, i) => `w${String(i)}`),
      );
      expect(Math.max(...segmente.map(sekunden))).toBeLessThanOrEqual(25.1);
      expect(Math.max(...laengenDerErkennung)).toBeLessThanOrEqual(25.1);
      // Der Vorlauf je Schnitt darf die Arbeit nicht aufblähen.
      expect(segmente.length).toBeLessThanOrEqual(6);
      expect(allesGenullt).toBe(true);
    }
  });

  it('lange Stille, dann Sprache kurz vor der Grenze: der Puffer wächst nicht weiter', async () => {
    // 100 ms Sprache reichen nicht für ein Segment, auch wenn die Erkennung sie meldet.
    const ton = baueTon([24.9, 0], [0.1, LAUT], [60, 0], [3, LAUT], [1, 0]);
    const { segmente, laengenDerErkennung } = await diktiere(ton, { minSprache: 0 });
    expect(Math.max(...laengenDerErkennung)).toBeLessThanOrEqual(25.1);
    expect(segmente.reduce((s, segment) => s + sekunden(segment), 0)).toBeLessThan(30);
  });

  it('beginnt das Diktat nach langer Stille, fehlt vom ersten Wort nichts', async () => {
    const ton = baueTon([24.85, 0], [6, LAUT], [0.7, 0]);
    const { segmente, vorFlush } = await diktiere(ton);
    expect(vorFlush).toBe(1);
    // Gesprochen wird ab Raster 2486; jedes davon muss genau einmal vorkommen.
    const samples = new Int16Array(segmente[0] ?? new ArrayBuffer(0));
    expect(samples.filter((wert) => wert === LAUT)).toHaveLength((6 * TARGET_SAMPLE_RATE) / 2);
  });

  it('Pausen zwischen Sätzen trennen im Stau an denselben Stellen wie ohne Stau', async () => {
    const saetze = Array.from({ length: 6 }, () => [
      [3, LAUT],
      [0.3, 0],
      [2, LAUT],
      [0.8, 0],
    ]).flat() as [number, number][];
    const ton = baueTon(...saetze);
    const laufend = await diktiere(ton);
    const gestaut = await diktiere(ton, { stau: true });
    expect(laufend.vorFlush).toBe(6);
    expect(gestaut.vorFlush).toBe(6);
    const grenzen = schnitte(gestaut.segmente);
    schnitte(laufend.segmente).forEach((grenze, index) => {
      expect(Math.abs(grenze - (grenzen[index] ?? 0))).toBeLessThan(0.11);
    });
    erwarteLueckenlos(ton, gestaut.segmente);
    erwarteLueckenlos(ton, laufend.segmente);
  });

  it('spart im Stau die Erkennung je Chunk ein', async () => {
    const ton = baueTon([24, LAUT]);
    const laufend = await diktiere(ton);
    const gestaut = await diktiere(ton, { stau: true });
    expect(laufend.laengenDerErkennung.length).toBeGreaterThan(200);
    expect(gestaut.laengenDerErkennung).toHaveLength(1);
  });

  it('scheitert ein Abschnitt einmal, wird er wiederholt', async () => {
    const ton = baueTon([(60 * WORT) / 100, LAUT]);
    const { texte, verluste } = await diktiere(ton, {
      transcribe: (lauf) => (lauf === 1 ? Promise.reject(new Error('voll')) : Promise.resolve()),
    });
    expect(verluste).toBe(0);
    expect(texte.join(' ').split(' ')).toEqual(
      Array.from({ length: 60 }, (_, i) => `w${String(i)}`),
    );
  });

  it('scheitert die Erkennung dauerhaft, wird der Verlust gemeldet und der Puffer geleert', async () => {
    const { verluste, laengenDerErkennung, allesGenullt } = await diktiere(baueTon([60, LAUT]), {
      transcribe: () => Promise.reject(new Error('voll')),
    });
    expect(verluste).toBeGreaterThan(0);
    expect(Math.max(...laengenDerErkennung)).toBeLessThanOrEqual(25.1);
    expect(allesGenullt).toBe(true);
  });
});

describe('Sprachpuffer: Rückstand', () => {
  it('zählt wartenden, gepufferten und gerade verschrifteten Ton', async () => {
    const gemessen: number[] = [];
    const t = aufbau(() => {
      gemessen.push(t.puffer.rueckstandMs());
    });
    expect(t.puffer.rueckstandMs()).toBe(0);
    for (const k of [1, 2, 3, 0, 0]) t.puffer.push(ton(k));
    expect(t.puffer.rueckstandMs(), 'alles wartet noch').toBe(500);
    await t.fertig();
    expect(gemessen[0], 'in Arbeit').toBeGreaterThanOrEqual(300);
    for (const k of [4, 5]) t.puffer.push(ton(k));
    t.flush();
    await t.fertig();
    expect(t.puffer.rueckstandMs()).toBe(0);
  });
});

describe('Sprachpuffer verwerfen', () => {
  it('nullt sofort auch wartende Chunks und liefert keinen Text mehr', async () => {
    const chunks: Int16Array[] = [];
    let mitgehoert: Int16Array | undefined;
    const t = aufbau(
      (lauf) => {
        if (lauf !== 1) {
          return;
        }
        for (const k of [4, 5]) {
          const chunk = ton(k);
          chunks.push(new Int16Array(chunk));
          t.puffer.push(chunk);
        }
        t.puffer.verwerfen();
        expect(chunks.every((chunk) => chunk.every((wert) => wert === 0))).toBe(true);
      },
      (pcm) => {
        mitgehoert = new Int16Array(pcm);
      },
    );
    for (const k of [1, 2, 3, 0, 0]) t.puffer.push(ton(k));
    await t.fertig();
    t.flush();
    await t.fertig();
    expect(t.fehler).toEqual([]);
    expect(t.texte).toEqual([]);
    expect(mitgehoert?.every((wert) => wert === 0)).toBe(true);
    // Danach arbeitet der Puffer normal weiter.
    for (const k of [6, 7, 8, 0, 0]) t.puffer.push(ton(k));
    t.flush();
    await t.fertig();
    expect(t.texte).toEqual([[6, 7, 8]]);
  });
});
