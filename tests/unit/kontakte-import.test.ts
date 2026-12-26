/**
 * CSV-Import und -Export des Kontaktverzeichnisses am echten CompanyManager.
 * Ersetzt ist nur Electrons Dateidialog. Worum es geht: Ein unlesbares
 * Verzeichnis darf der Import nie durch die neuen Eintraege ersetzen.
 */
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { kontakteFilePath } from '../../src/main/storage/kontakte-store';

const dialogfeld = vi.hoisted(() => ({ datei: '' }));

vi.mock('electron', () => ({
  dialog: {
    showOpenDialog: () => Promise.resolve({ canceled: false, filePaths: [dialogfeld.datei] }),
    showSaveDialog: () => Promise.resolve({ canceled: false, filePath: dialogfeld.datei }),
  },
  shell: {},
  app: {},
  BrowserWindow: {},
  ipcMain: {},
}));

const { CompanyManager } = await import('../../src/main/storage/companies');

const still = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

let root: string;
let verwaltung: InstanceType<typeof CompanyManager>;
let kontakte: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'voicewall-kontakte-'));
  const desktop = join(root, 'desktop');
  const userData = join(root, 'userdata');
  await mkdir(desktop);
  await mkdir(userData);
  verwaltung = new CompanyManager({
    userDataPath: userData,
    logger: still,
    appVersion: 'VoiceWall 0.1.0-test',
    resolveDesktop: () => Promise.resolve(desktop),
    localBase: join(root, 'VoiceWall'),
  });
  const firma = await verwaltung.createCompany('Muster GmbH', 'desktop');
  expect(firma.ok).toBe(true);
  kontakte = kontakteFilePath(join(desktop, 'Muster GmbH'));
  dialogfeld.datei = join(root, 'liste.csv');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('CSV-Import der Kontakte', () => {
  it('fuehrt mit dem vorhandenen Verzeichnis zusammen', async () => {
    await verwaltung.saveKontakte({ kontakte: [{ name: 'Weber', adresse: 'alt@beispiel.de' }] });
    await writeFile(
      dialogfeld.datei,
      'Name;E-Mail\nWeber;neu@beispiel.de\nKlein;klein@beispiel.de\n',
    );
    expect(await verwaltung.importKontakteCsv()).toMatchObject({
      ok: true,
      neu: 1,
      aktualisiert: 1,
    });
    expect((await verwaltung.activeKontakteLenient()).map((eintrag) => eintrag.adresse)).toEqual([
      'neu@beispiel.de',
      'klein@beispiel.de',
    ]);
  });

  it('bricht bei einem unlesbaren Verzeichnis ab und laesst die Datei, wie sie ist', async () => {
    const kaputt =
      '{"schemaVersion":1,"kontakte":[{"name":"Weber","adresse":"weber@beispiel.de"},]}';
    await writeFile(kontakte, kaputt);
    await writeFile(dialogfeld.datei, 'Name;E-Mail\nKlein;klein@beispiel.de\n');
    expect((await verwaltung.importKontakteCsv()).ok).toBe(false);
    expect(await readFile(kontakte, 'utf8')).toBe(kaputt);
  });

  it('exportiert ein unlesbares Verzeichnis nicht als leere Liste', async () => {
    await writeFile(kontakte, '{kaputt');
    expect((await verwaltung.exportKontakteCsv()).ok).toBe(false);
    await expect(stat(dialogfeld.datei)).rejects.toThrow();
  });
});
