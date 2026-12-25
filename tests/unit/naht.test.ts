/**
 * Text über einen Schnitt im Redefluss hinweg: Das nächste Fenster liest rund
 * eine Sekunde noch einmal, davon darf nichts doppelt im Text landen und nichts
 * verloren gehen. Die Beispiele stammen aus Läufen mit dem echten Modell.
 */
import { describe, expect, it } from 'vitest';
import { ohneVorlauf, teileFenster, type Wort } from '../../src/main/whisper/naht';
import { alsWoerter } from '../../src/main/whisper/segmenter';

const naht = (vorher: string, danach: string) => ({
  vorher: vorher.split(' '),
  danach: danach === '' ? [] : danach.split(' '),
});

/** Wörter zu je einer halben Sekunde. */
const reihe = (anzahl: number): Wort[] =>
  Array.from({ length: anzahl }, (_, i) => ({
    text: `w${String(i)}`,
    beginn: i / 2,
    ende: (i + 1) / 2,
  }));

describe('ohneVorlauf', () => {
  it.each([
    [
      'andere Satzzeichen und Großschreibung',
      naht('seine Leitungen vor dem Verputzen verlegen', 'kann. Danach ging es'),
      'vor dem Verputzen verlegen kann, danach ging es um',
      'kann, danach ging es um',
    ],
    [
      'angeschnittenes erstes Wort',
      naht('Einkauf meldet sich bis', 'Mittwoch mit den aktuellen'),
      'Er feldet sich bis Mittwoch mit den aktuellen Preisen',
      'Mittwoch mit den aktuellen Preisen',
    ],
    [
      'Vorlauf ohne ein doppeltes Wort',
      naht('direkt an der Maschine', 'stattfinden, damit fehlerhafte Teile'),
      'stattfinden, damit fehlerhafte Teile sofort',
      'stattfinden, damit fehlerhafte Teile sofort',
    ],
    [
      'gewollte Wiederholung',
      naht('das war sehr', 'sehr gut'),
      'war sehr sehr gut gemacht',
      'sehr gut gemacht',
    ],
    [
      'hinter dem Schnitt anders gelesen',
      naht('nach dem Essen haben wir', 'fest gelegt dass jeder'),
      'Essen haben wir festgelegt, dass jeder',
      'festgelegt, dass jeder',
    ],
    ['nur schon Gelesenes', naht('und damit war alles', ''), 'war alles', ''],
    [
      'nur ein gleiches Wort: lieber doppelt als weg',
      naht('Wir kommen am Montag und', 'bringen alles mit'),
      'und ganz andere Worte',
      'und ganz andere Worte',
    ],
  ])('%s', (_name, uebergang, text, erwartet) => {
    expect(ohneVorlauf(text, uebergang)).toBe(erwartet);
  });
});

describe('teileFenster', () => {
  it('übernimmt den Text mit Abstand zum Ende und behält eine Sekunde Vorlauf', () => {
    const geteilt = teileFenster(reihe(50), 25);
    expect(geteilt.text.split(' ')).toHaveLength(44);
    expect(geteilt.schnitt).toBe(21);
    expect(geteilt.naht?.vorher.at(-1)).toBe('w43');
    expect(geteilt.naht?.danach).toEqual(['w44', 'w45', 'w46', 'w47']);
  });

  it('beginnt der Text erst spät im Fenster, fehlt nichts davon', () => {
    const geteilt = teileFenster([{ text: 'Hallo', beginn: 21.8, ende: 22.4 }], 25);
    expect(geteilt.text).toBe('');
    expect(geteilt.schnitt).toBeCloseTo(20.8);
  });

  it('erkennt das Modell nichts, bleiben die letzten Sekunden im Puffer', () => {
    expect(teileFenster([], 25)).toMatchObject({ text: '', schnitt: 21 });
  });

  it('mit unbrauchbaren Zeiten geht es ohne Textverlust weiter', () => {
    const woerter = reihe(3).map((wort) => ({ ...wort, beginn: 0, ende: 25 }));
    expect(teileFenster(woerter, 25)).toEqual({ text: 'w0 w1 w2', schnitt: 25, naht: null });
  });
});

describe('alsWoerter', () => {
  const token = (text: string, t0: number, t1: number) => ({ text, t0, t1 });

  it('setzt Token samt Satzzeichen zu Wörtern zusammen', () => {
    expect(
      alsWoerter({
        result: ' Elektriker, ja',
        segments: [
          token(' Elekt', 0, 300),
          token('riker', 300, 700),
          token(',', 700, 700),
          token(' ja', 700, 900),
          token('', 900, 900),
        ],
      }),
    ).toEqual([
      { text: 'Elektriker,', beginn: 0, ende: 0.7 },
      { text: 'ja', beginn: 0.7, ende: 0.9 },
    ]);
  });

  it('heilt Zeichen, die über zwei Token verteilt sind', () => {
    expect(
      alsWoerter({
        result: ' Smørrebrød bitte',
        segments: [
          token(' Sm\uFFFD', 0, 200),
          token('\uFFFDrrebrød', 200, 600),
          token(' bitte', 600, 900),
        ],
      }).map(({ text }) => text),
    ).toEqual(['Smørrebrød', 'bitte']);
  });
});
