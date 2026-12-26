/**
 * Lese-/Schreibzugriff auf die globale Konfigurationsdatei
 * (userData/config.json). Zod-validiert an der Vertrauensgrenze, Datei-Rechte
 * 0600, rein lokal. Unbekannte Felder bleiben beim Lesen-Aendern-Schreiben
 * erhalten (loose), damit das Format kompatibel erweiterbar ist; die
 * volle Konfig-Architektur (firmen[]/aktiveFirma/diktatAutoSpeichern/modell)
 * steht in shared/config.ts.
 */
import { chmod, copyFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defaultGlobalConfig, globalConfigSchema, type GlobalConfig } from '../../shared/config';
import type { Logger } from '../log/logger';
import { writeFileAtomic } from '../storage/atomic-write';

function configPath(userDataPath: string): string {
  return join(userDataPath, 'config.json');
}

/** Laesst weg, was das Schema beanstandet: einen Listeneintrag oder ein ganzes Feld. */
function ohneBeanstandetes(
  gelesen: Record<string, unknown>,
  stellen: readonly (readonly PropertyKey[])[],
): Record<string, unknown> {
  const rest = { ...gelesen };
  for (const feld of new Set(stellen.map(([erstes]) => String(erstes)))) {
    const betroffen = stellen.filter(([erstes]) => String(erstes) === feld);
    const liste = rest[feld];
    if (Array.isArray(liste) && betroffen.every(([, index]) => typeof index === 'number')) {
      rest[feld] = liste.filter((_, index) => !betroffen.some((stelle) => stelle[1] === index));
    } else {
      Reflect.deleteProperty(rest, feld);
    }
  }
  return rest;
}

function istObjekt(wert: unknown): wert is Record<string, unknown> {
  return typeof wert === 'object' && wert !== null && !Array.isArray(wert);
}

/**
 * Liest die globale Konfiguration. Fehlende oder ungueltige Dateien fuehren
 * nie zum Abbruch, damit die App immer startfaehig bleibt: Unbrauchbare Felder
 * fallen auf den Standard zurueck, der Rest gilt weiter. Vorher wird die Datei
 * beiseitegelegt (der naechste Schreibvorgang ersetzt sie) und
 * `onBeschaedigt` aufgerufen.
 */
export async function readGlobalConfig(
  userDataPath: string,
  logger: Logger,
  onBeschaedigt?: () => void,
): Promise<GlobalConfig> {
  let raw: string;
  try {
    raw = await readFile(configPath(userDataPath), 'utf8');
  } catch {
    // Datei existiert noch nicht: Defaults, kein Fehler.
    return defaultGlobalConfig();
  }
  let gelesen: unknown = null;
  let grund: string;
  try {
    gelesen = JSON.parse(raw);
    const parsed = globalConfigSchema.safeParse(gelesen);
    if (parsed.success) {
      return parsed.data;
    }
    grund = parsed.error.message;
    if (istObjekt(gelesen)) {
      gelesen = ohneBeanstandetes(
        gelesen,
        parsed.error.issues.map((befund) => befund.path),
      );
    }
  } catch (error) {
    grund = `kein gueltiges JSON (${error instanceof Error ? error.message : String(error)})`;
  }
  logger.warn(`Konfigurationsdatei beschaedigt, Unlesbares faellt auf den Standard: ${grund}`);
  await legeBeiseite(userDataPath, logger);
  onBeschaedigt?.();
  const rest = globalConfigSchema.safeParse({
    ...defaultGlobalConfig(),
    ...(istObjekt(gelesen) ? gelesen : {}),
  });
  return rest.success ? rest.data : defaultGlobalConfig();
}

async function legeBeiseite(userDataPath: string, logger: Logger): Promise<void> {
  const ziel = join(userDataPath, 'config.beschaedigt.json');
  try {
    await copyFile(configPath(userDataPath), ziel);
    await chmod(ziel, 0o600);
  } catch (error) {
    logger.warn(
      `Beschaedigte Konfiguration nicht beiseitegelegt: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** Schreibt die globale Konfiguration ganz oder gar nicht (Datei-Modus 0600). */
export async function writeGlobalConfig(userDataPath: string, config: GlobalConfig): Promise<void> {
  await writeFileAtomic(configPath(userDataPath), JSON.stringify(config, null, 2));
}
