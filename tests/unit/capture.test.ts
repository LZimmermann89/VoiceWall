/**
 * Aufnahmefenster: Ein Stopp gilt auch, solange das Mikrofon noch geoeffnet
 * wird. getUserMedia braucht Zeit (beim ersten Mal wartet es auf die Antwort
 * im Berechtigungsdialog); ein Stopp in dieser Spanne darf nicht verpuffen,
 * sonst laeuft das Mikrofon danach an und bleibt offen.
 *
 * Geladen wird das echte src/renderer/capture.ts, ersetzt sind die
 * Browser-Schnittstellen und die Preload-Bruecke.
 */
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Laedt das Modul ohne DOM-Typen (die Testumgebung ist auf Node typisiert). */
const MODUL = join(import.meta.dirname, '../../src/renderer/capture.ts');

interface Mikrofon {
  offen: boolean;
  erlaube: () => void;
}

describe('Aufnahmefenster', () => {
  let start: () => void;
  let stopp: () => void;
  let mikrofone: Mikrofon[];
  let kontexte: { offen: boolean }[];
  let knoten: { port: { onmessage: ((ereignis: { data: Float32Array }) => void) | null } }[];
  let workletFehler: Error | null;
  const bruecke = { sendPcm: vi.fn(), reportError: vi.fn(), reportStarted: vi.fn() };

  /** Laesst die angestossenen Promise-Ketten auslaufen. */
  const ruhe = (): Promise<void> => new Promise((weiter) => setTimeout(weiter, 5));
  const offen = (): number => mikrofone.filter((mikrofon) => mikrofon.offen).length;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    mikrofone = [];
    kontexte = [];
    knoten = [];
    workletFehler = null;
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
            const mikrofon: Mikrofon = {
              offen: false,
              erlaube: () => {
                mikrofon.offen = true;
                erteilt({
                  getTracks: () => [
                    {
                      stop: () => {
                        mikrofon.offen = false;
                      },
                    },
                  ],
                });
              },
            };
            mikrofone.push(mikrofon);
          }),
      },
    });
    vi.stubGlobal(
      'AudioContext',
      class {
        offen = true;
        sampleRate = 16_000;
        audioWorklet = {
          addModule: (): Promise<void> =>
            workletFehler === null ? Promise.resolve() : Promise.reject(workletFehler),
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
        port = { onmessage: null };
        constructor() {
          knoten.push(this);
        }
        disconnect = (): void => undefined;
      },
    );
    await import(MODUL);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('nimmt auf und gibt beim Stopp alles frei', async () => {
    start();
    mikrofone[0]?.erlaube();
    await ruhe();
    expect(bruecke.reportStarted).toHaveBeenCalledOnce();
    knoten[0]?.port.onmessage?.({ data: new Float32Array(1600) });
    expect(bruecke.sendPcm).toHaveBeenCalledOnce();
    stopp();
    await ruhe();
    expect(offen()).toBe(0);
    expect(kontexte.some((kontext) => kontext.offen)).toBe(false);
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

  it('doppelter Start oeffnet das Mikrofon nur einmal', async () => {
    start();
    start();
    mikrofone[0]?.erlaube();
    await ruhe();
    start();
    expect(mikrofone).toHaveLength(1);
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
