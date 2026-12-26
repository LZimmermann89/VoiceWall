/**
 * Was ein Diktat unterwegs stoert: Mikrofon oder Erkennung fallen aus, der
 * Rechner sperrt sich, der Nutzer arbeitet inzwischen woanders. In jedem Fall
 * bleibt das Gesprochene erhalten, und das Overlay sagt sofort, was los ist.
 *
 * Geprueft wird mit dem echten FlowController, dem echten Orchestrator und der
 * echten Engine-Verwaltung; die Uhr laeuft im Zeitraffer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultGlobalConfig } from '../../src/shared/config';
import type { CompanyManager, SaveDictateInput } from '../../src/main/storage/companies';
import type { AppStatus } from '../../src/shared/schema';
import type { OverlayStatePayload } from '../../src/shared/types';
import {
  EREIGNIS,
  setzeAttrappeZurueck,
  zustand,
  type EngineProzess,
  type Fenster,
} from './electron-attrappe';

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

const { baueDiktat } = await import('./diktat-aufbau');
const { IpcChannel } = await import('../../src/main/ipc/channels');
const { texte } = await import('../../src/main/i18n');

const NOTIZ_KUERZEL = 'CommandOrControl+Alt+N';
const SEKUNDE = 1000;

describe('Stoerungen waehrend eines Diktats', () => {
  let aufbau: Awaited<ReturnType<typeof baueDiktat>>;
  let gespeichert: SaveDictateInput[];
  let speicherfehler: string | null;
  let vorn: string | null;

  /** waitFor stellt die angehaltene Uhr bei jedem Versuch etwas weiter. */
  const warte = (pruefung: () => void | Promise<void>): Promise<void> =>
    vi.waitFor(pruefung, { timeout: 10_000, interval: 20 });
  const vergehen = (sekunden: number): Promise<unknown> =>
    vi.advanceTimersByTimeAsync(sekunden * SEKUNDE);
  const status = (): Promise<AppStatus> => aufbau.orchestrator.getStatus();
  const flow = async (): Promise<string> => (await status()).flowState;
  const letztesOverlay = (): OverlayStatePayload | undefined =>
    zustand.overlay.at(-1) as OverlayStatePayload | undefined;
  const overlaySichtbar = (): boolean => zustand.overlayFenster?.isVisible() ?? false;
  const engine = (): EngineProzess => {
    const letzte = zustand.engines.at(-1);
    if (letzte === undefined) {
      throw new Error('Es laeuft keine Engine.');
    }
    return letzte;
  };
  const aufnahmefenster = (): Fenster => {
    const letztes = zustand.aufnahmefenster.at(-1);
    if (letztes === undefined) {
      throw new Error('Es gibt kein Aufnahmefenster.');
    }
    return letztes;
  };
  const druecke = (kuerzel = defaultGlobalConfig().hotkey.accelerator): void => {
    zustand.kuerzel.get(kuerzel)?.();
  };
  const energie = (ereignis: 'lock-screen' | 'unlock-screen' | 'suspend'): void => {
    zustand.energie.get(ereignis)?.();
  };
  const ausFenster = (kanal: string, inhalt?: unknown): void => {
    zustand.ipc.get(kanal)?.(EREIGNIS, inhalt);
  };
  const ueberIpc = (kanal: string, inhalt?: unknown): Promise<unknown> =>
    Promise.resolve(zustand.handler.get(kanal)?.(EREIGNIS, inhalt));
  const nimmAuf = async (kuerzel?: string): Promise<void> => {
    druecke(kuerzel);
    await warte(() => {
      expect(letztesOverlay()?.kind).toBe('recording');
    });
  };
  const wartetAufErkennung = async (): Promise<void> => {
    await warte(async () => {
      expect(await flow()).toBe('transcribing');
      expect(engine().befehle.at(-1)).toBe('flush');
    });
  };
  const warteAufRuhe = (): Promise<void> =>
    warte(async () => {
      expect(await flow()).toBe('idle');
    });
  /** Danach geht alles wie immer. */
  const erwarteNormalesDiktat = async (): Promise<void> => {
    zustand.abschlussWartet = false;
    eingefuegt.length = 0;
    await nimmAuf();
    expect(aufnahmefenster().mikrofonOffen).toBe(true);
    engine().verschriftet('Das ist neu.');
    druecke();
    await warteAufRuhe();
    expect(eingefuegt).toEqual(['Das ist neu.']);
    expect(letztesOverlay()).toMatchObject({
      kind: 'done',
      message: texte().flow.overlayTextEingefuegt,
    });
  };

  beforeEach(async () => {
    setzeAttrappeZurueck();
    eingefuegt.length = 0;
    gespeichert = [];
    speicherfehler = null;
    vorn = 'Brief';
    const companies = {
      isAutoSaveEnabled: () => Promise.resolve(true),
      activeSprache: () => Promise.resolve('de'),
      activeErsetzungen: () => Promise.resolve([]),
      saveDictate: (eingabe: SaveDictateInput) => {
        if (speicherfehler !== null) {
          return Promise.resolve({ ok: false, message: speicherfehler });
        }
        gespeichert.push(eingabe);
        return Promise.resolve({ ok: true });
      },
    } as unknown as CompanyManager;
    aufbau = await baueDiktat({
      notizKuerzel: NOTIZ_KUERZEL,
      companies,
      vordergrund: () => Promise.resolve(vorn),
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });

  afterEach(async () => {
    vi.useRealTimers();
    await aufbau.abbauen();
  });

  describe('Mikrofon', () => {
    it('"Ich hoere zu" erscheint erst, wenn das Mikrofon offen ist', async () => {
      zustand.mikrofonWartet = true;
      druecke();
      await warte(() => {
        expect(zustand.aufnahmefenster.at(-1)?.starts).toBe(1);
      });
      await vergehen(3);
      expect(letztesOverlay()).toMatchObject({ kind: 'starting', message: null });
      expect(zustand.trayEintrag).toBe(texte().tray.diktatStarten);
      aufnahmefenster().oeffneMikrofon();
      expect(letztesOverlay()).toMatchObject({ kind: 'recording', message: null });
      expect(zustand.trayEintrag).toBe(texte().tray.diktatStoppen);
    });

    it('der Abschluss wartet auf den letzten Ton', async () => {
      zustand.stoppWartet = true;
      await nimmAuf();
      druecke();
      await vergehen(0.5);
      expect(engine().befehle).not.toContain('flush');
      ausFenster(IpcChannel.CapturePcm, new Int16Array(700).buffer);
      aufnahmefenster().bestaetigeStopp();
      await warteAufRuhe();
      expect(engine().befehle.slice(-2)).toEqual(['audio-chunk', 'flush']);
    });

    it('bleibt die Bestaetigung aus, geht es nach einer Sekunde weiter', async () => {
      zustand.stoppWartet = true;
      await nimmAuf();
      engine().verschriftet('Der Vertrag ist da.');
      druecke();
      await vergehen(1.1);
      await warteAufRuhe();
      expect(eingefuegt).toEqual(['Der Vertrag ist da.']);
    });

    it('geht das Mikrofon nicht auf, steht der Grund sofort im Overlay', async () => {
      zustand.mikrofonWartet = true;
      druecke();
      await warte(() => {
        expect(zustand.aufnahmefenster.at(-1)?.starts).toBe(1);
      });
      ausFenster(IpcChannel.CaptureError, 'Permission denied');
      expect(letztesOverlay()).toMatchObject({
        kind: 'error',
        message: texte().stt.mikrofonZugriffFehler('Permission denied'),
        kopierbar: false,
      });
      await warteAufRuhe();
      zustand.mikrofonWartet = false;
      await erwarteNormalesDiktat();
    });

    it('faellt es unterwegs weg, kommt der Text bis dahin an, mit Vermerk', async () => {
      await nimmAuf();
      engine().verschriftet('Der Anfang.');
      ausFenster(IpcChannel.CaptureLost);
      await warteAufRuhe();
      expect(eingefuegt).toEqual(['Der Anfang.']);
      expect(letztesOverlay()).toMatchObject({
        kind: 'error',
        message: texte().flow.overlayUnvollstaendig('mikrofon'),
      });
      expect(gespeichert).toMatchObject([
        { text: 'Der Anfang.', hinweis: texte().flow.dateiHinweis('mikrofon') },
      ]);
      expect((await status()).lastError).toBe(texte().flow.unvollstaendig('mikrofon'));
      await erwarteNormalesDiktat();
      expect(gespeichert.at(-1)).not.toHaveProperty('hinweis');
    });

    it('faellt es vor dem ersten Wort weg, gibt es nichts zu kopieren', async () => {
      await nimmAuf();
      ausFenster(IpcChannel.CaptureLost);
      await warteAufRuhe();
      expect(eingefuegt).toEqual([]);
      expect(letztesOverlay()).toMatchObject({
        kind: 'error',
        message: texte().stt.mikrofonWeg,
        kopierbar: false,
      });
    });

    it('stuerzt das Aufnahmefenster ab, gilt dasselbe, das naechste Diktat oeffnet ein neues', async () => {
      await nimmAuf();
      engine().verschriftet('Der Anfang.');
      aufnahmefenster().webContents.emit('render-process-gone', {}, { reason: 'crashed' });
      await warteAufRuhe();
      expect(eingefuegt).toEqual(['Der Anfang.']);
      expect(letztesOverlay()?.message).toBe(texte().flow.overlayUnvollstaendig('mikrofon'));
      await erwarteNormalesDiktat();
      expect(zustand.aufnahmefenster).toHaveLength(2);
    });

    it('eine Testaufnahme endet bei einem Ausfall von selbst', async () => {
      await ueberIpc(IpcChannel.StartDictation);
      expect((await status()).dictationActive).toBe(true);
      ausFenster(IpcChannel.CaptureLost);
      await warte(async () => {
        expect((await status()).dictationActive).toBe(false);
      });
      expect((await status()).lastError).toBe(texte().stt.mikrofonWeg);
      expect(zustand.overlay).toEqual([]);
    });

    it('die Knoepfe der Testaufnahme lassen ein laufendes Diktat in Ruhe', async () => {
      await nimmAuf();
      const abgelehnt = { ok: false, message: texte().stt.diktatLaeuft };
      expect(await ueberIpc(IpcChannel.StopDictation)).toEqual(abgelehnt);
      expect(await ueberIpc(IpcChannel.StartDictation)).toEqual(abgelehnt);
      expect(aufnahmefenster().mikrofonOffen).toBe(true);
      zustand.abschlussWartet = true;
      druecke();
      await wartetAufErkennung();
      expect(await ueberIpc(IpcChannel.StartDictation)).toEqual(abgelehnt);
      engine().abgeschlossen();
      await warteAufRuhe();
      expect(await ueberIpc(IpcChannel.StartDictation)).toEqual({ ok: true });
    });
  });

  describe('Erkennung', () => {
    it('Absturz beim Sprechen: sofort im Overlay, am Ende fehlt ein Stueck', async () => {
      await nimmAuf();
      engine().verschriftet('Der Anfang.');
      zustand.engineLaedt = true;
      engine().abgestuerzt();
      expect(letztesOverlay()).toMatchObject({
        kind: 'starting',
        message: texte().flow.overlayErkennungNeustart,
      });
      engine().bereit();
      expect(letztesOverlay()).toMatchObject({
        kind: 'recording',
        message: texte().flow.overlayErkennungWiederDa,
      });
      engine().verschriftet('Der Schluss.');
      druecke();
      await warteAufRuhe();
      expect(eingefuegt).toEqual(['Der Anfang. Der Schluss.']);
      expect(letztesOverlay()?.message).toBe(texte().flow.overlayUnvollstaendig('stueck'));
      expect(gespeichert.at(-1)?.hinweis).toBe(texte().flow.dateiHinweis('stueck'));
    });

    it('startet sie nicht mehr, endet die Aufnahme und der Text kommt an', async () => {
      await nimmAuf();
      engine().verschriftet('Der Anfang.');
      zustand.engineLaedt = true;
      for (let absturz = 0; absturz < 4; absturz += 1) {
        engine().abgestuerzt();
      }
      await warteAufRuhe();
      expect(aufnahmefenster().mikrofonOffen).toBe(false);
      expect(eingefuegt).toEqual(['Der Anfang.']);
      expect(letztesOverlay()?.message).toBe(texte().flow.overlayUnvollstaendig('ende'));
      zustand.engineLaedt = false;
      await erwarteNormalesDiktat();
    });

    it('dauert sie lange, steht im Overlay, wie viel Ton noch offen ist', async () => {
      zustand.abschlussWartet = true;
      await nimmAuf();
      druecke();
      await wartetAufErkennung();
      engine().rechnet(200_000);
      expect(letztesOverlay()).toMatchObject({ kind: 'transcribing', message: null });
      await vergehen(6);
      engine().rechnet(135_000);
      expect(letztesOverlay()?.message).toContain('2:15');
      engine().rechnet(0);
      expect(letztesOverlay()?.message).toBe(texte().flow.overlayErkennungDauert(null));
      engine().abgeschlossen();
      await warteAufRuhe();
      const anzeigen = zustand.overlay.length;
      engine().rechnet(5000);
      expect(zustand.overlay).toHaveLength(anzeigen);
    });

    it('Abbruch: der erkannte Teil ist gespeichert, mit Vermerk', async () => {
      zustand.abschlussWartet = true;
      await nimmAuf();
      engine().verschriftet('Ähm, der Anfang.');
      druecke();
      await wartetAufErkennung();
      await vergehen(6);
      druecke();
      await warteAufRuhe();
      await warte(() => {
        expect(gespeichert).toMatchObject([
          { text: 'Der Anfang.', hinweis: texte().flow.dateiHinweis('abgebrochen') },
        ]);
      });
      expect(eingefuegt).toEqual([]);
      expect((await status()).lastTranscript).toBe('Der Anfang.');
    });

    it('schlaeft der Rechner waehrend des Wartens, gilt die Engine nicht als haengend', async () => {
      zustand.abschlussWartet = true;
      await nimmAuf();
      engine().verschriftet('Der Anfang.');
      druecke();
      await wartetAufErkennung();
      // Die Uhr springt, die Frist laeuft danach sofort ab.
      vi.setSystemTime(Date.now() + 3_600_000);
      await vergehen(121);
      expect(await flow()).toBe('transcribing');
      engine().verschriftet('Der Schluss.');
      engine().abgeschlossen();
      await warteAufRuhe();
      expect(gespeichert).toMatchObject([{ text: 'Der Anfang. Der Schluss.' }]);
      expect(gespeichert[0]).not.toHaveProperty('hinweis');
    });

    it('Modellwechsel bei laufendem Diktat wird abgelehnt und nicht gemerkt', async () => {
      await nimmAuf();
      const abgelehnt = { ok: false, message: texte().stt.wechselWaehrendAufnahme };
      expect(await ueberIpc(IpcChannel.SetModelChoice, 'fp16')).toEqual(abgelehnt);
      expect(await ueberIpc(IpcChannel.PrepareModels, 'en')).toEqual(abgelehnt);
      expect(engine().beendet).toBe(false);
      engine().verschriftet('Der Vertrag ist da.');
      druecke();
      await warteAufRuhe();
      expect(eingefuegt).toEqual(['Der Vertrag ist da.']);
      let antwort: unknown = null;
      void ueberIpc(IpcChannel.SetModelChoice, 'fp16').then((ergebnis) => {
        antwort = ergebnis;
      });
      // Das alte Modell bekommt beim Entladen etwas Zeit; `warte` stellt die Uhr weiter.
      await warte(() => {
        expect(antwort).toEqual({ ok: true });
      });
    });
  });

  describe('Sperre und Ruhezustand', () => {
    it('Sperre beim Sprechen: Mikrofon zu, Text gesichert, Meldung nach dem Entsperren', async () => {
      await nimmAuf();
      engine().verschriftet('Vertrauliches.');
      const anzeigen = zustand.overlay.length;
      energie('lock-screen');
      expect(aufnahmefenster().mikrofonOffen).toBe(false);
      await warteAufRuhe();
      expect(eingefuegt).toEqual([]);
      expect(gespeichert).toMatchObject([{ text: 'Vertrauliches.' }]);
      expect(gespeichert[0]).not.toHaveProperty('hinweis');
      expect(zustand.zwischenablage).toBe('Vertrauliches.');
      expect(zustand.overlay, 'Anzeige am Sperrbildschirm').toHaveLength(anzeigen);
      expect(overlaySichtbar()).toBe(false);

      await vergehen(600);
      energie('unlock-screen');
      expect(letztesOverlay()).toMatchObject({
        kind: 'done',
        message: texte().flow.overlayNurBewahrt('gesperrt'),
      });
      expect(overlaySichtbar()).toBe(true);
      await vergehen(11);
      expect(overlaySichtbar()).toBe(false);
      await erwarteNormalesDiktat();
    });

    it.each([
      ['lock-screen', 'gesperrt'],
      ['suspend', 'ruhezustand'],
    ] as const)(
      '%s, waehrend erkannt wird: zu Ende erkannt und gesichert, nicht eingefuegt',
      async (ereignis, grund) => {
        zustand.abschlussWartet = true;
        await nimmAuf();
        engine().verschriftet('Der Anfang.');
        druecke();
        await wartetAufErkennung();
        energie(ereignis);
        expect(engine().befehle).not.toContain('verwerfen');
        engine().verschriftet('Der Schluss.');
        engine().abgeschlossen();
        await warteAufRuhe();
        energie('unlock-screen');
        expect(eingefuegt).toEqual([]);
        expect(gespeichert).toMatchObject([{ text: 'Der Anfang. Der Schluss.' }]);
        expect(letztesOverlay()?.message).toBe(texte().flow.overlayNurBewahrt(grund));
        await erwarteNormalesDiktat();
      },
    );

    it('eine Schnellnotiz wird trotz Sperre gespeichert', async () => {
      await nimmAuf(NOTIZ_KUERZEL);
      engine().verschriftet('Rückruf bei Frau Weber.');
      energie('lock-screen');
      await warteAufRuhe();
      energie('unlock-screen');
      expect(gespeichert).toMatchObject([{ text: 'Rückruf bei Frau Weber.' }]);
      expect(letztesOverlay()?.message).toBe(texte().flow.overlayNotizGespeichert);
      expect(zustand.zwischenablage).toBe('VORHER');
    });

    it('ohne Meldung des Entsperrens zeigt der naechste Druck wieder etwas an', async () => {
      await nimmAuf();
      energie('lock-screen');
      await warteAufRuhe();
      await erwarteNormalesDiktat();
    });

    it('haelt die automatische Sperre waehrend eines Diktats auf, sonst nicht', async () => {
      const arten = (): string[] => [...zustand.wachhalter.values()];
      expect(arten()).toEqual([]);
      zustand.abschlussWartet = true;
      await nimmAuf();
      expect(arten()).toEqual(['prevent-display-sleep']);
      druecke();
      await wartetAufErkennung();
      expect(arten()).toEqual(['prevent-display-sleep']);
      energie('lock-screen');
      expect(arten(), 'gesperrt darf der Bildschirm aus').toEqual(['prevent-app-suspension']);
      energie('unlock-screen');
      expect(arten()).toEqual(['prevent-display-sleep']);
      engine().abgeschlossen();
      await warteAufRuhe();
      expect(arten()).toEqual([]);
      await nimmAuf();
      aufbau.controller.shutdown();
      expect(arten()).toEqual([]);
    });
  });

  describe('Zielprogramm', () => {
    it.each([
      ['dasselbe Programm vorn: eingefuegt', 'Brief', true],
      ['ein anderes Programm vorn: nur gesichert', 'Tabelle', false],
      ['nicht zu ermitteln: eingefuegt wie bisher', null, true],
    ])('nach langem Warten %s', async (_name, danach, wirdEingefuegt) => {
      zustand.abschlussWartet = true;
      await nimmAuf();
      engine().verschriftet('Der Vertrag ist da.');
      druecke();
      await wartetAufErkennung();
      vorn = danach;
      await vergehen(6);
      engine().abgeschlossen();
      await warteAufRuhe();
      expect(eingefuegt).toEqual(wirdEingefuegt ? ['Der Vertrag ist da.'] : []);
      expect(letztesOverlay()).toMatchObject({
        kind: 'done',
        message: wirdEingefuegt
          ? texte().flow.overlayTextEingefuegt
          : texte().flow.overlayZielGewechselt,
      });
      expect(zustand.zwischenablage).toBe('Der Vertrag ist da.');
      expect(gespeichert).toMatchObject([{ text: 'Der Vertrag ist da.' }]);
    });

    it('das Ziel gilt ab dem Stopp, nicht ab dem Start', async () => {
      zustand.abschlussWartet = true;
      await nimmAuf();
      engine().verschriftet('Der Vertrag ist da.');
      vorn = 'Tabelle';
      druecke();
      await wartetAufErkennung();
      await vergehen(6);
      engine().abgeschlossen();
      await warteAufRuhe();
      expect(eingefuegt).toEqual(['Der Vertrag ist da.']);
    });

    it('nach einem eigenen Dialog wird auch ohne langes Warten geprueft', async () => {
      zustand.abschlussWartet = true;
      await nimmAuf();
      engine().verschriftet('Der Vertrag ist da.');
      druecke();
      await wartetAufErkennung();
      expect(aufbau.controller.istBeschaeftigt).toBe(true);
      aufbau.controller.zielPruefen();
      vorn = 'VoiceWall';
      engine().abgeschlossen();
      await warteAufRuhe();
      expect(eingefuegt).toEqual([]);
      expect(aufbau.controller.istBeschaeftigt).toBe(false);
    });
  });

  it('gescheitertes Speichern steht im Overlay, obwohl das Einfuegen klappt', async () => {
    speicherfehler = 'Der Ordner ist schreibgeschützt.';
    await nimmAuf();
    engine().verschriftet('Der Vertrag ist da.');
    druecke();
    await warteAufRuhe();
    const meldung = texte().flow.nichtGespeichert(speicherfehler);
    expect(eingefuegt).toEqual(['Der Vertrag ist da.']);
    expect(letztesOverlay()).toMatchObject({ kind: 'error', message: meldung });
    expect((await status()).lastError).toBe(meldung);
  });
});
