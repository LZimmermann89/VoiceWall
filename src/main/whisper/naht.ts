/**
 * Text ueber eine Schnittstelle mitten im Redefluss hinweg zusammensetzen.
 *
 * Wo ein Wort endet, laesst sich ohne Sprechpause am Ton nicht sicher ablesen:
 * Die leiseste Stelle ist oft der Verschluss eines p, t oder k mitten im Wort.
 * Deshalb liest das Modell das ganze Fenster und liefert je Wort die Zeiten.
 * Uebernommen wird der Text bis zu einem Wort mit Abstand zum Fensterende. Der
 * Ton danach bleibt samt einem kurzen Vorlauf im Puffer, damit das naechste
 * Fenster keinen angeschnittenen Anfang hat. Was der Vorlauf doppelt liefert,
 * faellt beim Abgleich mit den schon gelesenen Woertern weg.
 *
 * Alle Zeiten in Sekunden ab Fensteranfang.
 */

/** Ein erkanntes Wort samt Satzzeichen. */
export interface Wort {
  readonly text: string;
  readonly beginn: number;
  readonly ende: number;
}

/** Die Woerter beiderseits der Schnittstelle, wie das erste Fenster sie las. */
export interface Naht {
  readonly vorher: readonly string[];
  readonly danach: readonly string[];
}

/** Abstand zum Fensterende: Was dort steht, kann angeschnitten sein. */
const RAND_S = 3;
/** Ton vor dem ersten neuen Wort, den das naechste Fenster noch einmal liest. */
const VORLAUF_S = 1;
/** Verglichen wird mit so vielen Woertern hinter der Schnittstelle. */
const VERGLEICH_WOERTER = 4;
/** In einer Sekunde Vorlauf liegen hoechstens so viele Woerter. */
const MAX_VORLAUF_WOERTER = 8;
/** Ein einzelnes gleiches Wort ("und", "die") belegt noch keine Deckung. */
const MIN_TREFFER = 2;

/** Teilt ein Fenster ohne Sprechpause an einer Wortgrenze vor dem Fensterende. */
export function teileFenster(
  woerter: readonly Wort[],
  dauer: number,
): { text: string; schnitt: number; naht: Naht | null } {
  const grenze = dauer - RAND_S;
  const anzahl = woerter.findIndex(({ ende }) => ende > grenze);
  const kopf = anzahl === -1 ? woerter : woerter.slice(0, anzahl);
  const rest = anzahl === -1 ? [] : woerter.slice(anzahl);
  const schnitt = (rest[0]?.beginn ?? grenze) - VORLAUF_S;
  if (schnitt < dauer / 2) {
    // Unbrauchbare Zeiten. Alles uebernehmen, damit es in jedem Fall weitergeht.
    return { text: alsText(woerter), schnitt: dauer, naht: null };
  }
  return {
    text: alsText(kopf),
    schnitt,
    naht: {
      vorher: kopf.slice(-MAX_VORLAUF_WOERTER).map(({ text }) => text),
      danach: rest.slice(0, VERGLEICH_WOERTER).map(({ text }) => text),
    },
  };
}

/**
 * Entfernt am Anfang von `text`, was schon vor der Schnittstelle uebernommen
 * wurde. Ohne eindeutige Deckung bleibt der Text, wie er ist: Ein doppeltes
 * Wort faellt auf, ein fehlendes nicht.
 */
export function ohneVorlauf(text: string, naht: Naht): string {
  const woerter = text.split(/\s+/);
  const vorher = naht.vorher.map(vergleichsform);
  const danach = naht.danach.map(vergleichsform);
  let bester = 0;
  let meiste = MIN_TREFFER - 1;
  // `anzahl` Woerter am Anfang waeren dann doppelt.
  for (let anzahl = 0; anzahl <= Math.min(woerter.length, MAX_VORLAUF_WOERTER); anzahl += 1) {
    const erwartet = [...(anzahl === 0 ? [] : vorher.slice(-anzahl)), ...danach];
    const start = anzahl - Math.min(anzahl, vorher.length);
    const treffer = erwartet.filter(
      (wort, index) => wort !== '' && wort === vergleichsform(woerter[start + index] ?? ''),
    ).length;
    if (treffer > meiste) {
      meiste = treffer;
      bester = anzahl;
    }
  }
  return woerter.slice(bester).join(' ');
}

function alsText(woerter: readonly Wort[]): string {
  return woerter.map(({ text }) => text).join(' ');
}

/** Satzzeichen und Gross-/Kleinschreibung wechseln von Fenster zu Fenster. */
function vergleichsform(wort: string): string {
  return wort.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}
