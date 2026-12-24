/**
 * Abbruch waehrend des Aufnahmestarts: Das Mikrofon darf danach nicht mehr
 * anlaufen. Vor der ersten Aufnahme laedt die Engine ihr Modell, das dauert je
 * nach Rechner Sekunden; in dieser Zeit kommen zweite Tastendruecke,
 * Sperrbildschirm, Ruhezustand oder das Beenden der App.
 *
 * Geprueft wird mit dem echten FlowController, dem echten Orchestrator und der
 * echten Engine-Verwaltung; ersetzt sind Electron und der Engine-Prozess. Das
 * Gegenstueck im Aufnahmefenster prueft capture.test.ts.
 */
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultGlobalConfig } from '../../src/shared/config';
import type { AppStatus } from '../../src/shared/schema';
import type { OverlayStatePayload } from '../../src/shared/types';
import type { Logger } from '../../src/main/log/logger';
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

const { DictationFlowController } = await import('../../src/main/dictation/flow-controller');
const { DictationOrchestrator } = await import('../../src/main/stt/orchestrator');
const { GlobalConfigWriter } = await import('../../src/main/config/config-writer');
const { ALL_MODEL_DESCRIPTORS } = await import('../../src/main/model/model-catalog');
const { recordConsent } = await import('../../src/main/consent/consent-store');
const { IpcChannel } = await import('../../src/main/ipc/channels');
const { texte } = await import('../../src/main/i18n');

/** Grosszuegig, damit ein ausgelasteter Rechner den Test nicht kippt. */
const warte = <T>(pruefung: () => T): Promise<T> => vi.waitFor(pruefung, { timeout: 10_000 });

type Ergebnis = { ok: true } | { ok: false; message: string };

/** Platzhalter-Modelle samt Integritaets-Marker: sie gelten als vorhanden. */
async function legeModelleAn(ordner: string): Promise<void> {
  const modelle = join(ordner, 'models');
  await mkdir(modelle);
  const marker: Record<string, object> = {};
  for (const modell of ALL_MODEL_DESCRIPTORS) {
    const pfad = join(modelle, modell.fileName);
    await writeFile(pfad, 'x');
    const info = await stat(pfad);
    marker[modell.fileName] = {
      sha256: modell.sha256,
      byteSize: info.size,
      mtimeMs: info.mtimeMs,
    };
  }
  await writeFile(join(modelle, '.model-integrity.json'), JSON.stringify(marker));
}

describe('Abbruch waehrend des Aufnahmestarts', () => {
  let ordner: string;
  let orchestrator: InstanceType<typeof DictationOrchestrator>;
  let controller: InstanceType<typeof DictationFlowController>;

  const druecke = (): void => {
    zustand.kuerzel.get(defaultGlobalConfig().hotkey.accelerator)?.();
  };
  const energie = (ereignis: 'lock-screen' | 'suspend'): void => {
    zustand.energie.get(ereignis)?.();
  };
  const ueberIpc = (kanal: string): Promise<Ergebnis> =>
    zustand.handler.get(kanal)?.(EREIGNIS) as Promise<Ergebnis>;
  const status = (): Promise<AppStatus> => orchestrator.getStatus();
  const letztesOverlay = (): OverlayStatePayload | undefined =>
    zustand.overlay.at(-1) as OverlayStatePayload | undefined;
  const mikrofonOffen = (): boolean => zustand.aufnahmefenster.some((f) => f.mikrofonOffen);
  const starts = (): number => zustand.aufnahmefenster.reduce((summe, f) => summe + f.starts, 0);
  /** Laesst alle angestossenen Ablaeufe (Dateizugriffe, IPC) auslaufen. */
  const ruhe = (): Promise<void> => new Promise((weiter) => setTimeout(weiter, 60));
  const ladendeEngine = async (): Promise<EngineProzess> =>
    warte(() => {
      const engine = zustand.engines.at(-1);
      if (engine === undefined) {
        throw new Error('Die Engine wurde noch nicht gestartet.');
      }
      return engine;
    });

  const erwarteKeineAufnahme = async (): Promise<void> => {
    await ruhe();
    expect(mikrofonOffen(), 'Mikrofon offen').toBe(false);
    expect(starts(), 'Startbefehle an das Aufnahmefenster').toBe(0);
    const jetzt = await status();
    expect(jetzt.dictationActive).toBe(false);
    expect(jetzt.flowState).toBe('idle');
    expect(jetzt.lastError).toBeNull();
    expect(zustand.trayEintrag).toBe(texte().tray.diktatStarten);
    expect(zustand.overlay.map((z) => (z as OverlayStatePayload).kind)).not.toContain('recording');
  };
  /** Ein vollstaendiges Diktat vom Druck bis zum Einfuegen. */
  const erwarteNormalesDiktat = async (): Promise<void> => {
    druecke();
    await warte(() => {
      expect(mikrofonOffen()).toBe(true);
      expect(letztesOverlay()?.kind).toBe('recording');
    });
    expect(zustand.trayEintrag).toBe(texte().tray.diktatStoppen);
    expect((await status()).dictationActive).toBe(true);
    zustand.engines.at(-1)?.verschriftet('Der Vertrag ist da.');
    druecke();
    await warte(() => {
      expect(eingefuegt).toEqual(['Der Vertrag ist da.']);
    });
    await ruhe();
    expect(mikrofonOffen()).toBe(false);
    expect((await status()).flowState).toBe('idle');
  };

  beforeEach(async () => {
    setzeAttrappeZurueck();
    eingefuegt.length = 0;
    ordner = await mkdtemp(join(tmpdir(), 'voicewall-abbruch-'));
    await legeModelleAn(ordner);
    await recordConsent(ordner);
    const vorgabe = defaultGlobalConfig();
    await writeFile(
      join(ordner, 'config.json'),
      JSON.stringify({ ...vorgabe, clipboard: { ...vorgabe.clipboard, restorePrevious: false } }),
    );
    const still = (): void => undefined;
    const logger: Logger = { debug: still, info: still, warn: still, error: still };
    orchestrator = new DictationOrchestrator({
      userDataPath: ordner,
      logger,
      getMainWindow: () => null,
      enableTestIpc: false,
      useGpu: false,
    });
    orchestrator.register();
    await orchestrator.init();
    controller = new DictationFlowController({
      userDataPath: ordner,
      logger,
      configWriter: new GlobalConfigWriter({ userDataPath: ordner, logger }),
      orchestrator,
      companies: null,
      openMainWindow: () => undefined,
      quitApp: () => undefined,
      enableTestIpc: false,
    });
    await controller.init();
  });

  afterEach(async () => {
    controller.shutdown();
    await orchestrator.shutdown();
    await ruhe();
    await rm(ordner, { recursive: true, force: true });
  });

  it('zweiter Druck, waehrend die Engine laedt: ehrliche Meldung, danach normaler Start', async () => {
    zustand.engineLaedt = true;
    druecke();
    const engine = await ladendeEngine();
    druecke();
    await ruhe();
    expect(letztesOverlay()).toMatchObject({
      kind: 'no-speech',
      message: texte().flow.nichtsAufgenommen,
    });
    engine.bereit();
    await erwarteKeineAufnahme();
    expect(zustand.overlay).toHaveLength(1);
    await erwarteNormalesDiktat();
    expect(zustand.engines).toHaveLength(1);
  });

  it.each(['lock-screen', 'suspend'] as const)(
    '%s, waehrend die Engine laedt: kein Mikrofon, danach normaler Start',
    async (ereignis) => {
      zustand.engineLaedt = true;
      druecke();
      const engine = await ladendeEngine();
      energie(ereignis);
      engine.bereit();
      await erwarteKeineAufnahme();
      expect(zustand.overlay).toEqual([]);
      await erwarteNormalesDiktat();
    },
  );

  it.each([
    ['zweiter Druck', druecke],
    [
      'Sperrbildschirm',
      () => {
        energie('lock-screen');
      },
    ],
  ])('%s, waehrend das Aufnahmefenster laedt: kein Mikrofon', async (_name, abbruch) => {
    zustand.aufnahmefensterLaedt = true;
    druecke();
    const fenster = await warte(() => {
      expect(letztesOverlay()?.kind).toBe('recording');
      return zustand.aufnahmefenster[0];
    });
    abbruch();
    await ruhe();
    fenster?.fertigGeladen();
    await ruhe();
    expect(mikrofonOffen(), 'Mikrofon offen').toBe(false);
    expect(starts()).toBe(0);
    expect((await status()).dictationActive).toBe(false);
    expect((await status()).flowState).toBe('idle');
    expect(zustand.trayEintrag).toBe(texte().tray.diktatStarten);
    await erwarteNormalesDiktat();
  });

  it('zweiter Druck vor dem Oeffnen des Mikrofons meldet, dass nichts aufgenommen wurde', async () => {
    zustand.aufnahmefensterLaedt = true;
    druecke();
    await warte(() => {
      expect(letztesOverlay()?.kind).toBe('recording');
    });
    druecke();
    await ruhe();
    expect(letztesOverlay()).toMatchObject({
      kind: 'no-speech',
      message: texte().flow.nichtsAufgenommen,
    });
  });

  it('drei schnelle Druecke: genau eine Aufnahme mit einer Engine', async () => {
    zustand.engineLaedt = true;
    druecke();
    druecke();
    druecke();
    const engine = await ladendeEngine();
    await ruhe();
    engine.bereit();
    for (const weitere of zustand.engines) {
      weitere.bereit();
    }
    await warte(() => {
      expect(letztesOverlay()?.kind).toBe('recording');
    });
    await ruhe();
    expect(zustand.engines, 'gestartete Engines').toHaveLength(1);
    expect(starts()).toBe(1);
    expect((await status()).flowState).toBe('recording');
    druecke();
    await ruhe();
    expect(mikrofonOffen()).toBe(false);
  });

  it('vier Druecke auf einmal: keine Aufnahme, es wird nicht einmal geladen', async () => {
    druecke();
    druecke();
    druecke();
    druecke();
    await erwarteKeineAufnahme();
    expect(zustand.engines).toEqual([]);
    await erwarteNormalesDiktat();
  });

  it('vier Druecke waehrend des Ladens: keine Aufnahme, eine Engine', async () => {
    zustand.engineLaedt = true;
    druecke();
    const engine = await ladendeEngine();
    druecke();
    await ruhe();
    druecke();
    await ruhe();
    druecke();
    await ruhe();
    expect(zustand.engines, 'gestartete Engines').toHaveLength(1);
    expect(engine.beendet).toBe(false);
    engine.bereit();
    await erwarteKeineAufnahme();
    await erwarteNormalesDiktat();
    expect(zustand.engines).toHaveLength(1);
  });

  it('Start, Sperre, Entsperren, Start waehrend des Ladens: eine Aufnahme, eine Engine', async () => {
    zustand.engineLaedt = true;
    druecke();
    const engine = await ladendeEngine();
    energie('lock-screen');
    druecke();
    await ruhe();
    expect(zustand.engines, 'gestartete Engines').toHaveLength(1);
    expect(engine.beendet).toBe(false);
    engine.bereit();
    await warte(() => {
      expect(mikrofonOffen()).toBe(true);
    });
    await ruhe();
    expect(starts()).toBe(1);
    expect((await status()).flowState).toBe('recording');
  });

  it('ein abgebrochener Abschluss beendet das naechste Diktat nicht vorzeitig', async () => {
    const aufnehmen = async (): Promise<void> => {
      druecke();
      await warte(() => {
        expect(letztesOverlay()?.kind).toBe('recording');
      });
      druecke();
      await ruhe();
      expect((await status()).flowState).toBe('transcribing');
    };
    zustand.abschlussWartet = true;
    await aufnehmen();
    energie('lock-screen');
    await aufnehmen();
    const engine = zustand.engines[0];
    engine?.abgeschlossen();
    await ruhe();
    expect((await status()).flowState).toBe('transcribing');
    engine?.verschriftet('Der Vertrag ist da.');
    engine?.abgeschlossen();
    await warte(() => {
      expect(eingefuegt).toEqual(['Der Vertrag ist da.']);
    });
  });

  it('Testaufnahme im Hauptfenster: Stopp waehrend des Ladens', async () => {
    zustand.engineLaedt = true;
    const start = ueberIpc(IpcChannel.StartDictation);
    const engine = await ladendeEngine();
    expect(await ueberIpc(IpcChannel.StopDictation)).toEqual({ ok: true });
    engine.bereit();
    expect(await start).toEqual({ ok: false, message: texte().flow.nichtsAufgenommen });
    await erwarteKeineAufnahme();

    expect(await ueberIpc(IpcChannel.StartDictation)).toEqual({ ok: true });
    expect(mikrofonOffen()).toBe(true);
    expect(await ueberIpc(IpcChannel.StopDictation)).toEqual({ ok: true });
    expect(mikrofonOffen()).toBe(false);
  });

  it('Testaufnahme im Hauptfenster: die Sperre beendet auch sie', async () => {
    zustand.engineLaedt = true;
    const start = ueberIpc(IpcChannel.StartDictation);
    const engine = await ladendeEngine();
    energie('lock-screen');
    engine.bereit();
    await start;
    await erwarteKeineAufnahme();

    await ueberIpc(IpcChannel.StartDictation);
    expect(mikrofonOffen()).toBe(true);
    energie('lock-screen');
    await ruhe();
    expect(mikrofonOffen()).toBe(false);
    expect((await status()).dictationActive).toBe(false);
  });

  it('Testaufnahme und Tastenkuerzel gleichzeitig: beide teilen sich eine Engine', async () => {
    zustand.engineLaedt = true;
    const start = ueberIpc(IpcChannel.StartDictation);
    druecke();
    await ladendeEngine();
    await ruhe();
    expect(zustand.engines, 'gestartete Engines').toHaveLength(1);
    zustand.engines[0]?.bereit();
    expect(await start).toEqual({ ok: true });
    await warte(() => {
      expect(letztesOverlay()?.kind).toBe('recording');
    });
    expect(mikrofonOffen()).toBe(true);
  });

  it.each([
    ['wird noch fertig', true],
    ['wird nicht mehr fertig', false],
  ])(
    'App beenden, waehrend die Engine laedt (sie %s): kein Fenster, kein Mikrofon',
    async (_name, wirdFertig) => {
      zustand.engineLaedt = true;
      const start = ueberIpc(IpcChannel.StartDictation);
      const engine = await ladendeEngine();
      controller.shutdown();
      const ende = orchestrator.shutdown();
      if (wirdFertig) {
        engine.bereit();
      }
      await ende;
      expect((await start).ok).toBe(false);
      expect(zustand.aufnahmefenster).toEqual([]);
      expect(engine.beendet).toBe(true);
      expect((await status()).lastError).toBeNull();
    },
  );

  it('App beenden, bevor die Engine gestartet ist: es startet keine mehr', async () => {
    druecke();
    controller.shutdown();
    await orchestrator.shutdown();
    await ruhe();
    expect(zustand.engines).toEqual([]);
    expect(zustand.aufnahmefenster).toEqual([]);
  });

  it('App beenden bei laufender Aufnahme: das Mikrofon schliesst sofort', async () => {
    await ueberIpc(IpcChannel.StartDictation);
    expect(mikrofonOffen()).toBe(true);
    const ende = orchestrator.shutdown();
    expect(mikrofonOffen()).toBe(false);
    await ende;
  });

  it('Druck, waehrend sich die Engine nach einem Absturz erholt: es bleibt bei einer', async () => {
    await erwarteNormalesDiktat();
    zustand.engineLaedt = true;
    zustand.engines[0]?.abgestuerzt();
    expect(zustand.engines).toHaveLength(2);
    druecke();
    await warte(() => {
      expect(zustand.engines).toHaveLength(3);
    });
    expect((await status()).engineHinweis).toBeNull();
    zustand.engines[2]?.bereit();
    await warte(() => {
      expect(mikrofonOffen()).toBe(true);
    });
    expect(zustand.engines.filter((engine) => !engine.beendet)).toHaveLength(1);
  });

  it('Modellwechsel und Absturz waehrend des Ladens lassen den Start nicht haengen', async () => {
    zustand.engineLaedt = true;
    const start = ueberIpc(IpcChannel.StartDictation);
    const erste = await ladendeEngine();
    erste.abgestuerzt();
    expect(zustand.engines).toHaveLength(2);
    const wechsel = orchestrator.setModelChoice('fp16');
    zustand.engines[1]?.bereit();
    await wechsel;
    expect(await start).toEqual({ ok: true });

    // Der naechste Start laedt das neu gewaehlte Modell.
    zustand.engineLaedt = false;
    await ueberIpc(IpcChannel.StopDictation);
    expect(await ueberIpc(IpcChannel.StartDictation)).toEqual({ ok: true });
    expect(zustand.engines).toHaveLength(3);
  });
});
