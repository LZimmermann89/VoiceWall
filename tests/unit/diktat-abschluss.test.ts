/**
 * Abschluss eines Diktats, wenn die Erkennung hinterherhinkt: Nach dem Stopp
 * wird gewartet, solange die Engine rechnet. Bleibt sie stehen oder stuerzt sie
 * ab, kommt der erkannte Teil an und der Nutzer erfaehrt, dass etwas fehlt. Was
 * verspaetet eintrifft, gehoert nie zum naechsten Diktat.
 *
 * Geprueft wird mit dem echten FlowController, dem echten Orchestrator und der
 * echten Engine-Verwaltung; die Uhr laeuft im Zeitraffer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultGlobalConfig } from '../../src/shared/config';
import type { CompanyManager } from '../../src/main/storage/companies';
import type { AppStatus } from '../../src/shared/schema';
import type { OverlayStatePayload } from '../../src/shared/types';
import { EREIGNIS, setzeAttrappeZurueck, zustand, type EngineProzess } from './electron-attrappe';

vi.mock('electron', async () => (await import('./electron-attrappe')).electron);

const eingefuegt: string[] = [];
vi.mock('../../src/main/paste/index', () => ({
  createPasteAdapter: () => ({
    ok: true,
    value: {
      id: 'attrappe',
      paste: () => {
        eingefuegt.push(zustand.zwischenablage);
        return Promise.resolve({ ok: true, value: undefined });
      },
    },
  }),
}));

const { baueDiktat, ruhe } = await import('./diktat-aufbau');
const { IpcChannel } = await import('../../src/main/ipc/channels');
const { texte } = await import('../../src/main/i18n');

const NOTIZ_KUERZEL = 'CommandOrControl+Alt+N';
const SEKUNDE = 1000;

describe('Abschluss eines Diktats bei langsamer Erkennung', () => {
  let aufbau: Awaited<ReturnType<typeof baueDiktat>>;
  let notizen: string[];

  /** waitFor stellt die angehaltene Uhr bei jedem Versuch etwas weiter. */
  const warte = (pruefung: () => void | Promise<void>): Promise<void> =>
    vi.waitFor(pruefung, { timeout: 10_000, interval: 20 });
  const status = (): Promise<AppStatus> => aufbau.orchestrator.getStatus();
  const letztesOverlay = (): OverlayStatePayload | undefined =>
    zustand.overlay.at(-1) as OverlayStatePayload | undefined;
  const engine = (): EngineProzess => {
    const letzte = zustand.engines.at(-1);
    if (letzte === undefined) {
      throw new Error('Es laeuft keine Engine.');
    }
    return letzte;
  };
  const druecke = (kuerzel = defaultGlobalConfig().hotkey.accelerator): void => {
    zustand.kuerzel.get(kuerzel)?.();
  };
  const nimmAuf = async (kuerzel?: string): Promise<void> => {
    druecke(kuerzel);
    await warte(() => {
      expect(letztesOverlay()?.kind).toBe('recording');
    });
  };
  /** Stoppt die Aufnahme und wartet, bis der Abschluss bei der Engine liegt. */
  const stoppe = async (kuerzel?: string): Promise<void> => {
    const vorher = engine().befehle.filter((art) => art === 'flush').length;
    druecke(kuerzel);
    await warte(() => {
      expect(engine().befehle.filter((art) => art === 'flush')).toHaveLength(vorher + 1);
    });
  };
  const vergehen = (sekunden: number): Promise<unknown> =>
    vi.advanceTimersByTimeAsync(sekunden * SEKUNDE);
  const warteAufRuhe = (): Promise<void> =>
    warte(async () => {
      expect((await status()).flowState).toBe('idle');
    });
  /** Ein vollstaendiges Diktat, das nichts Fremdes enthalten darf. */
  const erwarteSauberesDiktat = async (spaet?: () => void): Promise<void> => {
    eingefuegt.length = 0;
    zustand.abschlussWartet = false;
    druecke();
    spaet?.();
    await warte(() => {
      expect(letztesOverlay()?.kind).toBe('recording');
    });
    spaet?.();
    engine().verschriftet('Das ist neu.');
    druecke();
    await warteAufRuhe();
    expect(eingefuegt).toEqual(['Das ist neu.']);
    expect(letztesOverlay()?.kind).toBe('done');
  };

  beforeEach(async () => {
    setzeAttrappeZurueck();
    eingefuegt.length = 0;
    notizen = [];
    zustand.abschlussWartet = true;
    const companies = {
      isAutoSaveEnabled: () => Promise.resolve(false),
      activeSprache: () => Promise.resolve('de'),
      activeErsetzungen: () => Promise.resolve([]),
      saveDictate: ({ text }: { text: string }) => {
        notizen.push(text);
        return Promise.resolve({ ok: true });
      },
    } as unknown as CompanyManager;
    aufbau = await baueDiktat({ notizKuerzel: NOTIZ_KUERZEL, companies });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(async () => {
    vi.useRealTimers();
    await aufbau.abbauen();
  });

  it('wartet minutenlang, solange die Engine rechnet, und uebergibt den ganzen Text', async () => {
    await nimmAuf();
    engine().verschriftet('Der Anfang');
    await stoppe();
    for (let sekunde = 0; sekunde < 400; sekunde += 1) {
      await vergehen(1);
      engine().rechnet();
    }
    expect((await status()).flowState).toBe('transcribing');
    expect(eingefuegt).toEqual([]);
    engine().verschriftet('und das Ende.');
    engine().abgeschlossen();
    await warteAufRuhe();
    expect(eingefuegt).toEqual(['Der Anfang und das Ende.']);
    expect(letztesOverlay()?.kind).toBe('done');
    expect(zustand.trayEintrag).toBe(texte().tray.diktatStarten);
    expect((await status()).lastError).toBeNull();
  });

  it('Stillstand: der erkannte Teil kommt an, die Meldung nennt das fehlende Ende', async () => {
    await nimmAuf();
    engine().verschriftet('Der Anfang.');
    await stoppe();
    const alte = engine();
    const alteSitzung = alte.sitzung;
    await vergehen(119);
    expect(eingefuegt).toEqual([]);
    await vergehen(2);
    await warteAufRuhe();
    expect(eingefuegt).toEqual(['Der Anfang.']);
    expect(letztesOverlay()).toMatchObject({
      kind: 'error',
      message: texte().flow.overlayUnvollstaendig(true),
    });
    const danach = await status();
    expect(danach.lastError).toBe(texte().flow.unvollstaendig(true));
    expect(danach.lastTranscript).toBe('Der Anfang.');
    await warte(() => {
      expect(alte.beendet).toBe(true);
    });
    await erwarteSauberesDiktat(() => {
      alte.verschriftet('Verspätetes Ende.', alteSitzung);
    });
    expect(zustand.engines).toHaveLength(2);
  });

  it('Stillstand ohne erkannten Text: nichts eingefuegt, keine falsche Stille-Meldung', async () => {
    await nimmAuf();
    await stoppe();
    await vergehen(121);
    await warteAufRuhe();
    expect(eingefuegt).toEqual([]);
    expect(letztesOverlay()).toMatchObject({
      kind: 'no-speech',
      message: texte().flow.overlayNichtsErkannt,
    });
    expect((await status()).lastError).toBe(texte().flow.unvollstaendig(true));
  });

  it('Absturz waehrend des Wartens: der erkannte Teil kommt an, mit Meldung', async () => {
    await nimmAuf();
    engine().verschriftet('Der Anfang.');
    await stoppe();
    engine().abgestuerzt();
    await warteAufRuhe();
    expect(eingefuegt).toEqual(['Der Anfang.']);
    expect(letztesOverlay()).toMatchObject({
      kind: 'error',
      message: texte().flow.overlayUnvollstaendig(true),
    });
    await erwarteSauberesDiktat();
  });

  it.each([
    [
      'Absturz',
      () => {
        engine().abgestuerzt();
      },
    ],
    [
      'gescheiterter Abschnitt',
      () => {
        engine().verliert();
      },
    ],
  ])('%s waehrend der Aufnahme: die Meldung nennt die Luecke', async (_name, luecke) => {
    zustand.abschlussWartet = false;
    await nimmAuf();
    engine().verschriftet('Der Anfang.');
    luecke();
    await ruheEcht();
    engine().verschriftet('Der Schluss.');
    await stoppe();
    await warteAufRuhe();
    expect(eingefuegt).toEqual(['Der Anfang. Der Schluss.']);
    expect(letztesOverlay()?.message).toBe(texte().flow.overlayUnvollstaendig(false));
    expect((await status()).lastError).toBe(texte().flow.unvollstaendig(false));
    await erwarteSauberesDiktat();
  });

  it('Schnellnotiz bei Stillstand: der erkannte Teil ist gespeichert, mit Meldung', async () => {
    await nimmAuf(NOTIZ_KUERZEL);
    engine().verschriftet('Rueckruf bei Frau Weber.');
    await stoppe(NOTIZ_KUERZEL);
    await vergehen(121);
    await warteAufRuhe();
    expect(notizen).toEqual(['Rueckruf bei Frau Weber.']);
    expect(eingefuegt).toEqual([]);
    expect(letztesOverlay()?.message).toBe(texte().flow.overlayUnvollstaendig(true));
  });

  it('langes Warten: Hinweis im Overlay, der naechste Druck bricht ab', async () => {
    await nimmAuf();
    engine().verschriftet('Der Anfang.');
    await stoppe();
    const alte = engine();
    // Ein versehentlicher zweiter Druck gleich nach dem Stopp bleibt folgenlos.
    druecke();
    expect((await status()).flowState).toBe('transcribing');
    expect(letztesOverlay()).toMatchObject({ kind: 'transcribing', message: null });

    await vergehen(6);
    expect(letztesOverlay()).toMatchObject({
      kind: 'transcribing',
      message: texte().flow.overlayErkennungDauert,
    });
    expect(zustand.trayEintrag).toBe(texte().tray.erkennungAbbrechen);

    druecke();
    await warteAufRuhe();
    expect(eingefuegt).toEqual([]);
    expect(zustand.trayEintrag).toBe(texte().tray.diktatStarten);
    expect(letztesOverlay()).toMatchObject({
      kind: 'error',
      message: texte().flow.overlayErkennungAbgebrochen,
    });
    zustand.ipc.get(IpcChannel.OverlayCopyLast)?.(EREIGNIS);
    await warte(() => {
      expect(zustand.zwischenablage).toBe('Der Anfang.');
    });

    // Der laufende Rechenschritt ist nicht anhaltbar: die Engine wird ersetzt.
    const alteSitzung = alte.sitzung;
    await erwarteSauberesDiktat(() => {
      alte.verschriftet('Verspätetes Ende.', alteSitzung);
    });
    expect(alte.beendet).toBe(true);
  });

  it('Abbruch, bevor etwas erkannt ist: Meldung ohne Kopieren-Knopf', async () => {
    await nimmAuf();
    await stoppe();
    await vergehen(6);
    druecke();
    await warteAufRuhe();
    expect(letztesOverlay()).toMatchObject({
      kind: 'no-speech',
      message: texte().flow.overlayNichtsErkannt,
    });
    await erwarteSauberesDiktat();
  });

  it.each(['lock-screen', 'suspend'] as const)(
    '%s waehrend des Wartens: verworfen, der spaete Rest bleibt draussen',
    async (ereignis) => {
      await nimmAuf();
      engine().verschriftet('Geheimer Anfang.');
      await stoppe();
      const alteSitzung = engine().sitzung;
      zustand.energie.get(ereignis)?.();
      await warteAufRuhe();
      expect(engine().befehle).toContain('verwerfen');
      expect(eingefuegt).toEqual([]);
      await erwarteSauberesDiktat(() => {
        engine().verschriftet('Geheimer Rest.', alteSitzung);
      });
      expect(zustand.hauptfenster).toMatchObject([
        { text: 'Geheimer Anfang.' },
        { text: 'Das ist neu.' },
      ]);
      expect(zustand.engines).toHaveLength(1);
    },
  );

  it('der Rest einer Testaufnahme landet nicht im Diktat', async () => {
    const ueberIpc = (kanal: string): unknown => zustand.handler.get(kanal)?.(EREIGNIS);
    await ueberIpc(IpcChannel.StartDictation);
    await ueberIpc(IpcChannel.StopDictation);
    const testSitzung = engine().sitzung;
    await erwarteSauberesDiktat(() => {
      engine().verschriftet('Rest der Testaufnahme.', testSitzung);
    });
  });

  it('eine Testaufnahme waehrend des Wartens nimmt dem Diktat nichts weg', async () => {
    await nimmAuf();
    await stoppe();
    const sitzung = engine().sitzung;
    await zustand.handler.get(IpcChannel.StartDictation)?.(EREIGNIS);
    engine().verschriftet('Der ganze Text.', sitzung);
    engine().verschriftet('Testaufnahme.');
    engine().abgeschlossen();
    await warteAufRuhe();
    expect(eingefuegt).toEqual(['Der ganze Text.']);
  });

  it('App beenden waehrend des Wartens: es wird nichts mehr eingefuegt', async () => {
    await nimmAuf();
    engine().verschriftet('Der Anfang.');
    await stoppe();
    const alte = engine();
    const anzeigen = zustand.overlay.length;
    aufbau.controller.shutdown();
    const ende = aufbau.orchestrator.shutdown();
    await vergehen(1);
    await ende;
    vi.useRealTimers();
    await ruhe();
    expect(alte.beendet).toBe(true);
    expect(eingefuegt).toEqual([]);
    expect(zustand.zwischenablage).toBe('VORHER');
    expect(zustand.overlay).toHaveLength(anzeigen);
    expect(zustand.engines).toHaveLength(1);
  });
});

/** Echte Atempause fuer Dateizugriffe, unabhaengig von der angehaltenen Uhr. */
function ruheEcht(): Promise<void> {
  return new Promise((weiter) => setImmediate(weiter));
}
