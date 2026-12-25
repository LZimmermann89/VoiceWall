/**
 * Wo darf ein fortlaufendes Diktat geschnitten werden? Reine Rechnung auf den
 * Sprachabschnitten des VAD, ohne Modell pruefbar. Fuer Rede ohne Pause siehe
 * naht.ts.
 *
 * Alle Angaben in Sekunden ab Pufferanfang.
 */
import type { VadSegment } from '@fugood/whisper.node';
import { VAD_RAND_MS, type VadTuning } from './segmenter';

/** Anteil der verlangten Stille, der noch zum abgeschlossenen Segment gehoert. */
const ANTEIL_NACHLAUF = 0.7;
/** Ab hier beginnt der hintere Teil des Fensters, in dem bevorzugt geschnitten wird. */
const HINTERER_TEIL = 0.6;
/**
 * Ab hier gilt eine Luecke als Sprechpause. Kuerzere liegen oft mitten im Satz,
 * und einen so abgebrochenen Satz ergaenzt das Modell gern mit eigenen Worten.
 */
const MIN_PAUSE_S = 0.3;

/** Summe der erkannten Sprache in Millisekunden. */
export function sprachdauerMs(abschnitte: readonly VadSegment[]): number {
  return abschnitte.reduce((summe, { t0, t1 }) => summe + (t1 - t0) * 10, 0);
}

/**
 * Ende des ersten abgeschlossenen Sprachsegments: Sprache, danach die verlangte
 * Stille. Der Schnitt liegt innerhalb der Stille, damit der Anfang des naechsten
 * Wortes nicht mehr zu diesem Segment gehoert. Ohne solche Pause null.
 */
export function findeSegmentende(
  dauer: number,
  abschnitte: readonly VadSegment[],
  tuning: VadTuning,
): number | null {
  const verlangt = tuning.minSilenceDurationMs / 1000;
  for (const [index, { t1 }] of abschnitte.entries()) {
    const ende = t1 / 100;
    const naechster = abschnitte[index + 1];
    // Zwischen zwei Abschnitten verkuerzt das Polster beider Seiten die Stille.
    const stille =
      naechster === undefined ? dauer - ende : naechster.t0 / 100 - ende + (2 * VAD_RAND_MS) / 1000;
    if (
      stille >= verlangt &&
      sprachdauerMs(abschnitte.slice(0, index + 1)) >= tuning.minSpeechDurationMs
    ) {
      return ende + ANTEIL_NACHLAUF * verlangt;
    }
  }
  return null;
}

/**
 * Beste Sprechpause, wenn die Hoechstlaenge erreicht ist: die laengste im
 * hinteren Teil, sonst die laengste im ganzen Fenster. Der Schnitt liegt in
 * ihrer Mitte; ohne Pause null. `abschnitte` stammt aus der feinen Erkennung.
 */
export function besteSprechpause(
  dauer: number,
  abschnitte: readonly VadSegment[],
  tuning: VadTuning,
): number | null {
  // Folgt hinter dem Schnitt noch Sprache, muss es genug sein: Endet das Diktat
  // gleich danach, hielte der VAD einen kuerzeren Rest fuer ein Geraeusch.
  const spaetestens = dauer - (2 * tuning.minSpeechDurationMs) / 1000;
  const pausen = abschnitte
    .map(({ t1 }, index) => {
      const naechster = abschnitte[index + 1];
      return { von: t1 / 100, bis: naechster === undefined ? dauer : naechster.t0 / 100 };
    })
    .filter(({ von, bis }) => bis - von >= MIN_PAUSE_S && (bis <= spaetestens || bis === dauer))
    .sort((a, b) => b.bis - b.von - (a.bis - a.von));
  const pause = pausen.find(({ von }) => von >= HINTERER_TEIL * dauer) ?? pausen[0];
  return pause === undefined ? null : (pause.von + pause.bis) / 2;
}
