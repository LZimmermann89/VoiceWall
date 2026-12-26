/**
 * Verdrahtet FlowController, Orchestrator und Engine-Verwaltung wie die App;
 * ersetzt sind Electron und der Engine-Prozess (electron-attrappe.ts). Erst
 * NACH vi.mock('electron', …) dynamisch importieren.
 */
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrowserWindow } from 'electron';
import { recordConsent } from '../../src/main/consent/consent-store';
import { GlobalConfigWriter } from '../../src/main/config/config-writer';
import { DictationFlowController } from '../../src/main/dictation/flow-controller';
import type { Logger } from '../../src/main/log/logger';
import { ALL_MODEL_DESCRIPTORS } from '../../src/main/model/model-catalog';
import type { VordergrundAbfrage } from '../../src/main/paste/vordergrund';
import type { CompanyManager } from '../../src/main/storage/companies';
import { DictationOrchestrator } from '../../src/main/stt/orchestrator';
import { defaultGlobalConfig } from '../../src/shared/config';

export interface DiktatAufbau {
  readonly orchestrator: DictationOrchestrator;
  readonly controller: DictationFlowController;
  /** Beendet alles und raeumt den Datenordner weg. */
  readonly abbauen: () => Promise<void>;
}

/** Laesst alle angestossenen Ablaeufe (Dateizugriffe, IPC) auslaufen. */
export const ruhe = (): Promise<void> => new Promise((weiter) => setTimeout(weiter, 60));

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

export async function baueDiktat(
  vorgaben: {
    notizKuerzel?: string;
    companies?: CompanyManager;
    vordergrund?: VordergrundAbfrage;
  } = {},
): Promise<DiktatAufbau> {
  const ordner = await mkdtemp(join(tmpdir(), 'voicewall-diktat-'));
  await legeModelleAn(ordner);
  await recordConsent(ordner);
  const config = defaultGlobalConfig();
  await writeFile(
    join(ordner, 'config.json'),
    JSON.stringify({
      ...config,
      hotkey: { ...config.hotkey, notizAccelerator: vorgaben.notizKuerzel ?? null },
      clipboard: { ...config.clipboard, restorePrevious: false },
    }),
  );
  const still = (): void => undefined;
  const logger: Logger = { debug: still, info: still, warn: still, error: still };
  const hauptfenster = new BrowserWindow();
  const orchestrator = new DictationOrchestrator({
    userDataPath: ordner,
    logger,
    getMainWindow: () => hauptfenster,
    enableTestIpc: false,
    useGpu: false,
  });
  orchestrator.register();
  await orchestrator.init();
  const controller = new DictationFlowController({
    userDataPath: ordner,
    logger,
    configWriter: new GlobalConfigWriter({ userDataPath: ordner, logger }),
    orchestrator,
    companies: vorgaben.companies ?? null,
    vordergrund: vorgaben.vordergrund ?? null,
    openMainWindow: () => undefined,
    quitApp: () => undefined,
    enableTestIpc: false,
  });
  await controller.init();
  return {
    orchestrator,
    controller,
    abbauen: async () => {
      controller.shutdown();
      await orchestrator.shutdown();
      await ruhe();
      await rm(ordner, { recursive: true, force: true });
    },
  };
}
