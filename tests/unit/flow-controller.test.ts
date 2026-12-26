/**
 * Fehlerfestigkeit des Diktat-Ablaufs, geprueft am echten FlowController.
 *
 * Der Weg ist der des Nutzers: Der Test loest den Rueckruf aus, den der
 * Controller bei globalShortcut registriert hat, und laeuft damit durch
 * Aufnahmestart, Abschluss und deliverSession. Der Dev-Kanal
 * (devRunDictationResult) geht an deliverSession vorbei und taugt hierfuer
 * nicht. Electron, das Einfuegen und der Orchestrator sind ersetzt, deshalb
 * laeuft der Test ohne Modelle, Fenster und echte Zwischenablage, auch in der
 * CI. Mit echtem Modell und echter App prueft ihn
 * tests/e2e/uebergabe-fehler.spec.ts.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultGlobalConfig } from '../../src/shared/config';
import type { OverlayStatePayload } from '../../src/shared/types';
import type {
  DictationOrchestrator,
  DiktatAbschluss,
  DiktatEreignis,
  FlowStatus,
} from '../../src/main/stt/orchestrator';
import type { Logger } from '../../src/main/log/logger';
import { EREIGNIS, setzeAttrappeZurueck, zustand } from './electron-attrappe';

vi.mock('electron', async () => (await import('./electron-attrappe')).electron);

const eingefuegt: string[] = [];
let aufbereitungsfehler: Error | null = null;

// Nie wirklich einfuegen: der Adapter haelt nur fest, was eingefuegt wuerde.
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

vi.mock('../../src/shared/textaufbereitung', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/shared/textaufbereitung')>();
  return {
    ...original,
    aufbereitenText: (...argumente: Parameters<typeof original.aufbereitenText>): string => {
      if (aufbereitungsfehler !== null) {
        throw aufbereitungsfehler;
      }
      return original.aufbereitenText(...argumente);
    },
  };
});

const { DictationFlowController } = await import('../../src/main/dictation/flow-controller');
const { DictationOrchestrator: EchterOrchestrator } =
  await import('../../src/main/stt/orchestrator');
const { GlobalConfigWriter } = await import('../../src/main/config/config-writer');
const { IpcChannel } = await import('../../src/main/ipc/channels');
const { texte } = await import('../../src/main/i18n');

const DIKTAT_KUERZEL = defaultGlobalConfig().hotkey.accelerator;
const NOTIZ_KUERZEL = 'CommandOrControl+Alt+N';
/** Kommt nur im diktierten Text vor und darf nie im Log stehen. */
const GEHEIM = 'Zitronenfalter';

describe('FlowController: ein Fehler laesst das Diktat nie haengen', () => {
  let ordner: string;
  let protokoll: string[];
  let logger: Logger;
  let orchestrator: {
    startDictation: ReturnType<typeof vi.fn<() => Promise<{ ok: boolean; message?: string }>>>;
    stopDictationAndFlush: ReturnType<typeof vi.fn<() => Promise<DiktatAbschluss>>>;
    reportFlowError: ReturnType<typeof vi.fn<(meldung: string) => void>>;
  };
  let controller: InstanceType<typeof DictationFlowController>;
  let status: () => FlowStatus;
  let sprich: (text: string) => void;

  const druecke = (kuerzel: string): void => {
    const rueckruf = zustand.kuerzel.get(kuerzel);
    if (rueckruf === undefined) {
      throw new Error(`Kuerzel ${kuerzel} ist nicht registriert.`);
    }
    rueckruf();
  };
  const warteAufRuhe = (): Promise<void> =>
    vi.waitFor(() => {
      expect(status().flowState).toBe('idle');
    });
  const letztesOverlay = (): OverlayStatePayload | undefined =>
    zustand.overlay.at(-1) as OverlayStatePayload | undefined;
  /** Ein vollstaendiges Diktat: druecken, sprechen, druecken, Ende abwarten. */
  const diktiere = async (text: string, kuerzel = DIKTAT_KUERZEL): Promise<void> => {
    druecke(kuerzel);
    expect(status().flowState).toBe('recording');
    sprich(text);
    druecke(kuerzel);
    await warteAufRuhe();
  };

  beforeEach(async () => {
    setzeAttrappeZurueck();
    eingefuegt.length = 0;
    aufbereitungsfehler = null;

    ordner = await mkdtemp(join(tmpdir(), 'voicewall-flow-'));
    const vorgabe = defaultGlobalConfig();
    await writeFile(
      join(ordner, 'config.json'),
      JSON.stringify({
        ...vorgabe,
        hotkey: { ...vorgabe.hotkey, notizAccelerator: NOTIZ_KUERZEL },
        clipboard: { ...vorgabe.clipboard, restorePrevious: false },
      }),
    );

    protokoll = [];
    const schreibe = (ereignis: string, meta?: object): void => {
      protokoll.push(`${ereignis} ${JSON.stringify(meta ?? {})}`);
    };
    logger = { debug: schreibe, info: schreibe, warn: schreibe, error: schreibe };

    let anbieter: (() => FlowStatus) | null = null;
    let empfaenger: ((text: string, audioMs: number) => void) | null = null;
    let meldeEreignis: ((ereignis: DiktatEreignis) => void) | null = null;
    orchestrator = {
      startDictation: vi.fn(() => {
        meldeEreignis?.({ art: 'aufnahme-laeuft' });
        return Promise.resolve({ ok: true });
      }),
      stopDictationAndFlush: vi.fn(() => Promise.resolve<DiktatAbschluss>('vollstaendig')),
      reportFlowError: vi.fn(),
    };
    controller = new DictationFlowController({
      userDataPath: ordner,
      logger,
      configWriter: new GlobalConfigWriter({ userDataPath: ordner, logger }),
      orchestrator: {
        ...orchestrator,
        // Das Mikrofon war offen: Der zweite Druck schliesst das Diktat ab.
        hatAufnahmeBegonnen: true,
        abortDictation: () => Promise.resolve(),
        notifyStatusChanged: () => undefined,
        setTranscriptListener: (neu: typeof empfaenger) => {
          empfaenger = neu;
        },
        setFlowStatusProvider: (neu: typeof anbieter) => {
          anbieter = neu;
        },
        setEreignisListener: (neu: typeof meldeEreignis) => {
          meldeEreignis = neu;
        },
      } as unknown as DictationOrchestrator,
      companies: null,
      vordergrund: null,
      openMainWindow: () => undefined,
      quitApp: () => undefined,
      enableTestIpc: false,
    });
    await controller.init();
    status = () => {
      if (anbieter === null) {
        throw new Error('Der Controller hat keinen Status-Anbieter registriert.');
      }
      return anbieter();
    };
    sprich = (text) => {
      empfaenger?.(text, 1000);
    };
  });

  afterEach(async () => {
    controller.shutdown();
    await rm(ordner, { recursive: true, force: true });
  });

  it('abgelehnte Zwischenablage: Meldung, Text bleibt kopierbar, naechstes Diktat laeuft', async () => {
    zustand.schreibfehler = new TypeError(`Ungueltiger Wert: Der ${GEHEIM} fliegt.`);
    await diktiere(`Der ${GEHEIM} fliegt.`);

    expect(eingefuegt).toEqual([]);
    expect(status().lastTranscript).toBe(`Der ${GEHEIM} fliegt.`);
    expect(orchestrator.reportFlowError).toHaveBeenCalledExactlyOnceWith(
      texte().flow.uebergabeFehlgeschlagen,
    );
    expect(letztesOverlay()).toMatchObject({
      kind: 'error',
      message: texte().flow.overlayUebergabeFehlgeschlagen,
    });

    // Das Log nennt Fehlerart und Fundstelle, aber keinen Diktatinhalt.
    const log = protokoll.join('\n');
    expect(log).toMatch(/Textübergabe fehlgeschlagen: TypeError \(.+:\d+:\d+\)/);
    expect(log).not.toContain(GEHEIM);

    // Solange die Zwischenablage ablehnt, sagt auch der Kopieren-Knopf des
    // Overlays Bescheid; danach liefert er den Text.
    zustand.ipc.get(IpcChannel.OverlayCopyLast)?.(EREIGNIS);
    await vi.waitFor(() => {
      expect(letztesOverlay()?.message).toBe(texte().flow.kopierenFehlgeschlagen);
    });
    zustand.schreibfehler = null;
    zustand.ipc.get(IpcChannel.OverlayCopyLast)?.(EREIGNIS);
    await vi.waitFor(() => {
      expect(zustand.zwischenablage).toBe(`Der ${GEHEIM} fliegt.`);
    });

    await diktiere('Zweites Diktat.');
    expect(eingefuegt).toEqual(['Zweites Diktat.']);
    expect(letztesOverlay()?.kind).toBe('done');
    expect(protokoll.join('\n')).not.toContain(GEHEIM);
  });

  it('Schnellnotiz ohne Speicherort und ohne Zwischenablage endet ebenso sauber', async () => {
    zustand.schreibfehler = new Error('abgelehnt');
    await diktiere('Rueckruf bei Frau Weber.', NOTIZ_KUERZEL);

    expect(status().lastTranscript).toBe('Rueckruf bei Frau Weber.');
    expect(orchestrator.reportFlowError).toHaveBeenCalledExactlyOnceWith(
      texte().flow.uebergabeFehlgeschlagen,
    );

    // Der Notizmodus gilt nur fuer die gescheiterte Sitzung.
    zustand.schreibfehler = null;
    await diktiere('Normales Diktat.');
    expect(eingefuegt).toEqual(['Normales Diktat.']);
  });

  it('Fehler schon in der Aufbereitung: die Rohfassung steht bereit', async () => {
    aufbereitungsfehler = new Error('kaputt');
    await diktiere('Der Vertrag ist da.');
    expect(status().lastTranscript).toBe('Der Vertrag ist da.');
    expect(letztesOverlay()?.kind).toBe('error');
  });

  it('nur Fuellwoerter: das vorige Diktat bleibt das letzte', async () => {
    await diktiere('Der Vertrag ist da.');
    await diktiere('Ähm');
    expect(letztesOverlay()?.kind).toBe('no-speech');
    expect(status().lastTranscript).toBe('Der Vertrag ist da.');
    expect(orchestrator.reportFlowError).not.toHaveBeenCalled();
  });

  it('Fehler beim Abschluss der Aufnahme: vorhandener Text wird uebergeben', async () => {
    orchestrator.stopDictationAndFlush.mockRejectedValueOnce(new Error('kaputt'));
    await diktiere('Der Vertrag ist da.');
    expect(eingefuegt).toEqual(['Der Vertrag ist da.']);
  });

  it('Fehler beim Aufnahmestart: Meldung, Ruhezustand, kein haengender Notizmodus', async () => {
    orchestrator.startDictation.mockRejectedValueOnce(new Error('kaputt'));
    druecke(NOTIZ_KUERZEL);
    await warteAufRuhe();
    expect(letztesOverlay()).toMatchObject({
      kind: 'error',
      message: texte().generisch.internerFehler,
    });

    orchestrator.startDictation.mockResolvedValueOnce({ ok: false, message: 'Modell fehlt.' });
    druecke(NOTIZ_KUERZEL);
    await warteAufRuhe();
    expect(letztesOverlay()?.message).toBe('Modell fehlt.');

    await diktiere('Normales Diktat.');
    expect(eingefuegt).toEqual(['Normales Diktat.']);
  });

  it('Orchestrator: eine gescheiterte Statusmeldung haelt den Stopp nicht auf', async () => {
    const echt = new EchterOrchestrator({
      userDataPath: ordner,
      logger,
      getMainWindow: () => null,
      enableTestIpc: false,
      useGpu: false,
    });
    echt.setFlowStatusProvider(() => {
      throw new Error('Status nicht lesbar');
    });
    await expect(echt.stopDictationAndFlush()).resolves.toBe('ende-fehlt');
    await expect(echt.abortDictation()).resolves.toBeUndefined();
    expect(protokoll.join('\n')).toContain('Statusmeldung fehlgeschlagen');
  });
});
