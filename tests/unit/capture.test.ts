/**
 * Aufnahmefenster: Ein Stopp gilt auch, solange das Mikrofon noch geoeffnet
 * wird. getUserMedia braucht Zeit (beim ersten Mal wartet es auf die Antwort
 * im Berechtigungsdialog); ein Stopp in dieser Spanne darf nicht verpuffen,
 * sonst laeuft das Mikrofon danach an und bleibt offen. Laeuft die Aufnahme,
 * kommt beim Stopp auch der letzte Ton noch an, bevor er bestaetigt wird.
 *
 * Geladen wird das echte src/renderer/capture.ts samt seinem Worklet, ersetzt
 * sind die Browser-Schnittstellen und die Preload-Bruecke.
 */
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Laedt das Modul ohne DOM-Typen (die Testumgebung ist auf Node typisiert). */
const MODUL = join(import.meta.dirname, '../../src/renderer/capture.ts');

interface Mikrofon {
  offen: boolean;
  erlaube: () => void;
  /** Das Geraet faellt weg (abgezogen, ausgeschaltet). */
  falleWeg: () => void;
}

/** Eine Seite einer Nachrichtenverbindung zwischen Worklet und Fenster. */
interface Anschluss {
  onmessage: ((ereignis: { data: unknown }) => void) | null;
  postMessage: (data: unknown) => void;
}

interface Prozessor {
  readonly port: Anschluss;
  process: (eingaenge: Float32Array[][]) => boolean;
}

function verbinde(): [Anschluss, Anschluss] {
  const seite = (gegenueber: () => Anschluss): Anschluss => ({
    onmessage: null,
    postMessage: (data) => {
      queueMicrotask(() => gegenueber().onmessage?.({ data }));
    },
  });
  const links: Anschluss = seite(() => rechts);
  const rechts: Anschluss = seite(() => links);
  return [links, rechts];
}

describe('Aufnahmefenster', () => {
  let start: () => void;
  let stopp: () => void;
  let mikrofone: Mikrofon[];
  let kontexte: { offen: boolean }[];
  let prozessoren: Prozessor[];
  let workletFehler: Error | null;
  /** Das Worklet haengt und antwortet auf nichts mehr. */
  let workletHaengt: boolean;
  let gesendet: number[];
  const bruecke = {
    sendPcm: vi.fn((pcm: ArrayBuffer) => {
      gesendet.push(pcm.byteLength / 2);
    }),
    reportError: vi.fn(),
    reportStarted: vi.fn(),
    reportStopped: vi.fn(),
    reportLost: vi.fn(),
  };

  /** Laesst die angestossenen Promise-Ketten auslaufen. */
  const ruhe = (): Promise<void> => new Promise((weiter) => setTimeout(weiter, 5));
  const offen = (): number => mikrofone.filter((mikrofon) => mikrofon.offen).length;
  const nimmAuf = async (): Promise<void> => {
    start();
    mikrofone.at(-1)?.erlaube();
    await ruhe();
  };
  const sprich = (abtastwerte: number): void => {
    prozessoren.at(-1)?.process([[new Float32Array(abtastwerte)]]);
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    mikrofone = [];
    kontexte = [];
    prozessoren = [];
    workletFehler = null;
    workletHaengt = false;
    gesendet = [];
    vi.stubGlobal('window', {
      voicewallCapture: {
        ...bruecke,
        onStart: (rueckruf: () => void) => {
          start = rueckruf;
        },
        onStop: (rueckruf: () => void) => {
          stopp = rueckruf;
        },
      },
    });
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: () =>
          new Promise((erteilt) => {
            const spur = {
              onended: null as (() => void) | null,
              stop: () => {
                mikrofon.offen = false;
              },
            };
            const mikrofon: Mikrofon = {
              offen: false,
              erlaube: () => {
                mikrofon.offen = true;
                erteilt({ getTracks: () => [spur] });
              },
              falleWeg: () => {
                spur.onended?.();
              },
            };
            mikrofone.push(mikrofon);
          }),
      },
    });
    let workletQuelle: Blob | null = null;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((quelle) => {
      workletQuelle = quelle;
      return 'blob:worklet';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    let Klasse: (new () => Prozessor) | null = null;
    let naechsterAnschluss: Anschluss | null = null;
    vi.stubGlobal(
      'AudioContext',
      class {
        offen = true;
        sampleRate = 16_000;
        audioWorklet = {
          addModule: async (): Promise<void> => {
            if (workletFehler !== null) {
              throw workletFehler;
            }
            runInNewContext((await workletQuelle?.text()) ?? '', {
              sampleRate: 16_000,
              Float32Array,
              AudioWorkletProcessor: class {
                port = naechsterAnschluss;
              },
              registerProcessor: (_name: string, klasse: new () => Prozessor) => {
                Klasse = klasse;
              },
            });
          },
        };
        constructor() {
          kontexte.push(this);
        }
        createMediaStreamSource = (): object => ({
          connect: (): void => undefined,
          disconnect: (): void => undefined,
        });
        close = (): Promise<void> => {
          this.offen = false;
          return Promise.resolve();
        };
      },
    );
    vi.stubGlobal(
      'AudioWorkletNode',
      class {
        port: Anschluss;
        constructor() {
          const [fenster, worklet] = verbinde();
          this.port = fenster;
          // Der Basisklasse des Worklets steht ihr Anschluss schon im Konstruktor zu.
          naechsterAnschluss = worklet;
          if (Klasse !== null) {
            const prozessor = new Klasse();
            if (workletHaengt) {
              prozessor.port.onmessage = null;
            }
            prozessoren.push(prozessor);
          }
        }
        disconnect = (): void => undefined;
      },
    );
    await import(MODUL);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('nimmt auf und gibt beim Stopp alles frei', async () => {
    await nimmAuf();
    expect(bruecke.reportStarted).toHaveBeenCalledOnce();
    sprich(1600);
    await ruhe();
    expect(gesendet).toEqual([1600]);
    stopp();
    await ruhe();
    expect(offen()).toBe(0);
    expect(kontexte.some((kontext) => kontext.offen)).toBe(false);
    expect(bruecke.reportStopped).toHaveBeenCalledOnce();
  });

  it('Stopp mitten im Wort: der angefangene Block kommt noch an, dann die Bestaetigung', async () => {
    await nimmAuf();
    sprich(1600 + 700);
    stopp();
    expect(bruecke.reportStopped, 'zu frueh bestaetigt').not.toHaveBeenCalled();
    await ruhe();
    expect(gesendet).toEqual([1600, 700]);
    expect(bruecke.reportStopped).toHaveBeenCalledOnce();
    expect(bruecke.sendPcm.mock.invocationCallOrder.at(-1)).toBeLessThan(
      bruecke.reportStopped.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('ein haengendes Worklet haelt den Stopp nicht auf', async () => {
    workletHaengt = true;
    await nimmAuf();
    stopp();
    await vi.waitFor(
      () => {
        expect(bruecke.reportStopped).toHaveBeenCalledOnce();
      },
      { timeout: 5000 },
    );
    expect(offen()).toBe(0);
  });

  it('Stopp ohne Aufnahme wird ebenfalls bestaetigt', async () => {
    stopp();
    await ruhe();
    expect(bruecke.reportStopped).toHaveBeenCalledOnce();
    expect(gesendet).toEqual([]);
  });

  it('Mikrofon faellt weg: der letzte Ton kommt an, dann die Meldung', async () => {
    await nimmAuf();
    sprich(500);
    mikrofone[0]?.falleWeg();
    await ruhe();
    expect(gesendet).toEqual([500]);
    expect(bruecke.reportLost).toHaveBeenCalledOnce();
    expect(kontexte.some((kontext) => kontext.offen)).toBe(false);
    // Die naechste Aufnahme oeffnet das Mikrofon neu.
    await nimmAuf();
    expect(bruecke.reportStarted).toHaveBeenCalledTimes(2);
  });

  it('nach dem Stopp zaehlt ein wegfallendes Mikrofon nicht mehr', async () => {
    await nimmAuf();
    stopp();
    mikrofone[0]?.falleWeg();
    await ruhe();
    expect(bruecke.reportLost).not.toHaveBeenCalled();
  });

  it('Stopp, waehrend das Mikrofon noch geoeffnet wird: es geht gleich wieder zu', async () => {
    start();
    stopp();
    mikrofone[0]?.erlaube();
    await ruhe();
    expect(offen(), 'offene Mikrofone').toBe(0);
    expect(kontexte.some((kontext) => kontext.offen)).toBe(false);
    expect(bruecke.reportStarted).not.toHaveBeenCalled();
    expect(bruecke.reportError).not.toHaveBeenCalled();
  });

  it('Start, Stopp, Start: nur die zweite Aufnahme laeuft', async () => {
    start();
    stopp();
    start();
    expect(mikrofone).toHaveLength(2);
    mikrofone[1]?.erlaube();
    mikrofone[0]?.erlaube();
    await ruhe();
    expect(mikrofone.map((mikrofon) => mikrofon.offen)).toEqual([false, true]);
    expect(bruecke.reportStarted).toHaveBeenCalledOnce();
    stopp();
    await ruhe();
    expect(offen()).toBe(0);
  });

  it('ein weiterer Start oeffnet kein zweites Mikrofon, meldet aber das offene', async () => {
    start();
    start();
    mikrofone[0]?.erlaube();
    await ruhe();
    expect(bruecke.reportStarted).toHaveBeenCalledOnce();
    start();
    expect(mikrofone).toHaveLength(1);
    expect(bruecke.reportStarted).toHaveBeenCalledTimes(2);
  });

  it('Fehler nach dem Oeffnen: das Mikrofon bleibt nicht offen', async () => {
    workletFehler = new Error('Worklet nicht ladbar');
    start();
    mikrofone[0]?.erlaube();
    await ruhe();
    expect(bruecke.reportError).toHaveBeenCalledExactlyOnceWith('Worklet nicht ladbar');
    expect(offen(), 'offene Mikrofone').toBe(0);
    expect(kontexte.some((kontext) => kontext.offen)).toBe(false);
  });
});
