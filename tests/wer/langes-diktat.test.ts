/**
 * Ein Diktat von mehreren Minuten am Stueck durch dieselbe Kette wie in der
 * App: Chunks von 100 ms, Sprechpausen, eine lange Pause mittendrin und eine
 * Strecke ganz ohne Pause, die zwischen zwei Woertern geteilt werden muss. Am
 * Ende wird gezaehlt, ob Woerter fehlen, doppelt oder falsch sind.
 *
 * Vorgelesen wird der Text von der Computerstimme des Mac ("say"), der Test
 * laeuft deshalb nur dort und nur mit vorhandenen Modellen: `npm run wer`,
 * vor jeder Veroeffentlichung.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
  feinesTuning,
  transcribeSpeech,
  transcribeWithVadGate,
  transcribeWoerter,
  type VadTuning,
} from '../../src/main/whisper/segmenter';
import { Sprachpuffer } from '../../src/main/whisper/sprachpuffer';
import { berechneWer, normalisiereInhaltlich } from '../../src/shared/wer';
import {
  loadWavPcm,
  modelsAvailable,
  sileroModelPath,
  whisperModelPath,
} from '../integration/model-fixtures';

const SAY = '/usr/bin/say';
const TUNING: VadTuning = {
  threshold: 0.5,
  minSpeechDurationMs: 250,
  minSilenceDurationMs: 500,
  maxSpeechDurationS: 25,
};
/** 100 ms bei 16 kHz und 16 Bit. */
const CHUNK_BYTES = 3200;
/** Hoechstens so viele Woerter duerfen fehlen, doppelt oder falsch sein. */
const HOECHSTE_FEHLERRATE = 0.05;

const ABSAETZE = [
  `Heute Morgen war ich im Lager und habe mir den Wareneingang angesehen. Die Kisten standen quer im
   Gang, und niemand wusste, wem sie gehören. Ich möchte, dass jede Lieferung am selben Tag geprüft wird.
   Fehlt ein Lieferschein, ruft das Büro sofort beim Lieferanten an.`,
  `Für den Messestand brauchen wir zwei Tische, einen Bildschirm und genug Verlängerungskabel. Die
   Broschüren liegen schon bereit, nur die Preisliste fehlt noch. Bitte schreibt mir bis Donnerstag, wer
   von euch mitkommt und wer lieber in der Werkstatt bleibt.`,
  // Ohne jedes Satzzeichen: Die Stimme macht hier keine Pause.
  `Wenn der Kunde am Telefon sagt dass seine Maschine steht dann fragen wir zuerst nach der Seriennummer
   und danach nach dem Fehler auf der Anzeige und wir schreiben beides sofort in den Auftrag weil sonst am
   nächsten Morgen wieder jemand anrufen muss um dieselben Fragen noch einmal zu stellen und genau das
   ärgert die Leute am meisten denn sie haben ihre Geschichte schon erzählt und wollen jetzt hören wann
   endlich jemand kommt und was die Reparatur ungefähr kosten wird und ob sie in der Zwischenzeit eine
   andere Maschine benutzen können damit die Arbeit nicht liegen bleibt.`,
  `Zum Schluss noch etwas zur Ausbildung. Unser neuer Lehrling lernt schnell, aber er traut sich nicht zu
   fragen. Setzt euch einmal in der Woche eine halbe Stunde mit ihm zusammen und zeigt ihm, worauf es
   ankommt. Wer gut erklärt, spart sich später viel Ärger. Vielen Dank und bis morgen.`,
];

describe.skipIf(!modelsAvailable || !existsSync(SAY))('Langes Diktat', () => {
  let whisper: WhisperContext;
  let vad: WhisperVadContext;
  let ordner: string;

  beforeAll(async () => {
    ordner = mkdtempSync(join(tmpdir(), 'voicewall-lang-'));
    whisper = await initWhisper({ filePath: whisperModelPath, useGpu: true });
    vad = await initWhisperVad({ filePath: sileroModelPath, useGpu: false, nThreads: 1 });
  });

  afterAll(async () => {
    await whisper.release();
    await vad.release();
    rmSync(ordner, { recursive: true, force: true });
  });

  it('kommt vollstaendig an, ohne fehlende und ohne doppelte Woerter', async () => {
    // Zweimal hintereinander: gut drei Minuten.
    const absaetze = [...ABSAETZE, ...ABSAETZE].map((absatz) => absatz.replace(/\s+/g, ' '));
    const wav = join(ordner, 'diktat.wav');
    execFileSync(SAY, [
      '-v',
      'Anna',
      '-r',
      '165',
      '--data-format=LEI16@16000',
      '-o',
      wav,
      absaetze.join(' [[slnc 4000]] '),
    ]);
    const pcm = loadWavPcm(wav);

    const texte: string[] = [];
    let verluste = 0;
    let kette: Promise<void> = Promise.resolve();
    const puffer = new Sprachpuffer(
      (aufgabe) => {
        kette = kette.then(aufgabe);
      },
      {
        tuning: TUNING,
        detectSpeech: (ton, fein) => detectSpeech(vad, ton, fein ? feinesTuning(TUNING) : TUNING),
        transcribe: (ton) => transcribeSpeech(whisper, ton),
        transcribeWoerter: (ton) => transcribeWoerter(whisper, ton),
        onTranscript: (stueck) => texte.push(stueck.text),
        onSilence: () => undefined,
        onVerlust: () => {
          verluste += 1;
        },
      },
    );
    const beginn = Date.now();
    for (let i = 0; i < pcm.byteLength; i += CHUNK_BYTES) {
      puffer.push(pcm.slice(i, i + CHUNK_BYTES));
      // Zehnmal so schnell wie gesprochen: Die Erkennung geraet in Rueckstand.
      await new Promise((weiter) => setTimeout(weiter, 10));
    }
    await new Promise<void>((fertig) => {
      puffer.flush(async (rest, bereinige) => {
        const ergebnis = await transcribeWithVadGate(whisper, vad, rest, TUNING);
        if (ergebnis.hadSpeech) {
          texte.push(bereinige(ergebnis.text));
        }
      }, fertig);
    });
    await kette;

    const wer = berechneWer(
      normalisiereInhaltlich(absaetze.join(' ')),
      normalisiereInhaltlich(texte.join(' ')),
    );
    const tonSekunden = pcm.byteLength / 2 / 16_000;
    console.log(
      `Langes Diktat: ${tonSekunden.toFixed(0)} s Ton in ${texte.length.toString()} Teilen, ` +
        `${((Date.now() - beginn) / 1000).toFixed(0)} s Rechenzeit, Fehlerrate ${(wer.wer * 100).toFixed(1)} %`,
    );
    expect(tonSekunden).toBeGreaterThan(120);
    expect(verluste).toBe(0);
    expect(texte.length).toBeGreaterThan(absaetze.length);
    expect(wer.wer, texte.join('\n')).toBeLessThanOrEqual(HOECHSTE_FEHLERRATE);
  });
});
