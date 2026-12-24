/**
 * Scheiternde Textuebergabe in der echten App: Das Diktat laeuft ueber den
 * Rueckruf des globalen Tastenkuerzels, das Aufnahmefenster, die
 * Spracherkennung und deliverSession, also ueber denselben Weg wie beim
 * Nutzer. Die Dev-Kanaele (devRunDictationResult) gehen an deliverSession
 * vorbei und koennen einen haengenden Ablauf nicht sehen.
 *
 * Playwright kann kein systemweites Tastenkuerzel druecken. Der Test faengt
 * deshalb globalShortcut.register im Main-Prozess ab und loest den
 * registrierten Rueckruf selbst aus. Der Ton kommt aus der eingecheckten
 * WAV-Datei, die Zwischenablage ist im Main-Prozess durch einen Speicherplatz
 * im RAM ersetzt: die echte Zwischenablage bleibt unberuehrt.
 *
 * Ohne Modelle (CI) wird der Test uebersprungen; dort prueft
 * tests/unit/flow-controller.test.ts denselben Ablauf am FlowController.
 */
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { KATALOGE } from '../../src/shared/i18n';
import { modelsAvailable } from '../integration/model-fixtures';
import { launchApp } from './launch';

const TESTDIKTAT = join(import.meta.dirname, '../fixtures/testdiktat-de.wav');
/** Laenger als die WAV-Datei (3,24 s); ein Pegelwert kommt etwa alle 100 ms. */
const PEGELWERTE_JE_DIKTAT = 45;
/** Grosszuegig wegen Engine-Start und Maschinenlast. */
const SCHRITT_TIMEOUT_MS = 45_000;

interface Status {
  readonly flowState: string;
  readonly lastTranscript: string | null;
}

/** Schmale Sicht auf die Preload-Bruecke fuer window.evaluate. */
interface Bruecke {
  voicewall: {
    prepareModels: () => Promise<{ ok: boolean }>;
    setHotkey: (kuerzel: string) => Promise<{ ok: boolean }>;
    getStatus: () => Promise<Status>;
    onAudioLevel: (empfaenger: (pegel: { rms: number }) => void) => () => void;
    devMockPaste: (an: boolean) => Promise<{ ok: boolean }>;
    devSetAccessibility: (erteilt: boolean | null) => Promise<{ ok: boolean }>;
    devGetPasteCalls: () => Promise<number>;
  };
}

/** Ablage der Test-Attrappen im Main-Prozess. */
interface MainAttrappen {
  __rueckruf?: () => void;
  __ablage?: string;
  __ablageLehntAb?: boolean;
}

interface Pegelzaehler {
  __pegelwerte?: number;
}

function status(window: Page): Promise<Status> {
  return window.evaluate(() => (globalThis as unknown as Bruecke).voicewall.getStatus());
}

function druecke(app: ElectronApplication): Promise<void> {
  return app.evaluate(() => {
    const rueckruf = (globalThis as unknown as MainAttrappen).__rueckruf;
    if (rueckruf === undefined) {
      throw new Error('Es ist kein Tastenkuerzel registriert.');
    }
    rueckruf();
  });
}

function zwischenablage(app: ElectronApplication): Promise<string | undefined> {
  return app.evaluate(() => (globalThis as unknown as MainAttrappen).__ablage);
}

/** Druecken, die WAV-Datei einmal hoeren lassen, druecken, Ruhezustand abwarten. */
async function diktiere(app: ElectronApplication, window: Page): Promise<void> {
  await window.evaluate(() => {
    (globalThis as unknown as Pegelzaehler).__pegelwerte = 0;
  });
  await druecke(app);
  await expect
    .poll(() => window.evaluate(() => (globalThis as unknown as Pegelzaehler).__pegelwerte ?? 0), {
      timeout: SCHRITT_TIMEOUT_MS,
      message: 'Es kam kein Ton im Hauptfenster an.',
    })
    .toBeGreaterThan(PEGELWERTE_JE_DIKTAT);
  expect((await status(window)).flowState).toBe('recording');
  await druecke(app);
  await expect
    .poll(async () => (await status(window)).flowState, {
      timeout: SCHRITT_TIMEOUT_MS,
      message: 'Der Ablauf ist nicht in den Ruhezustand zurueckgekehrt.',
    })
    .toBe('idle');
}

test('Abgelehnte Zwischenablage: Meldung, Text bleibt kopierbar, das naechste Diktat laeuft', async () => {
  test.skip(!modelsAvailable, 'Whisper-/VAD-Modelle liegen nicht im lokalen userData.');
  test.setTimeout(180_000);

  const { app, window } = await launchApp({
    withCompany: true,
    linkModels: true,
    withConsent: true,
    extraArgs: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      `--use-file-for-fake-audio-capture=${TESTDIKTAT}`,
      // Der Audiodienst von Chromium darf die WAV-Datei aus seiner Sandbox
      // heraus nicht lesen, das Fake-Mikrofon bliebe stumm. Nur diese
      // Testinstanz laeuft deshalb ohne Sandbox; sie laedt nur den lokalen
      // Build. (Gezielt per --disable-features geht es nicht: Playwright
      // setzt diesen Schalter selbst.)
      '--no-sandbox',
    ],
  });
  try {
    await app.evaluate(({ clipboard, globalShortcut }) => {
      const attrappen = globalThis as unknown as MainAttrappen;
      attrappen.__ablage = 'VORHER';
      attrappen.__ablageLehntAb = true;
      clipboard.readText = () => Promise.resolve(attrappen.__ablage ?? '');
      clipboard.writeText = (text: string) => {
        if (attrappen.__ablageLehntAb === true) {
          return Promise.reject(new Error('Zwischenablage gesperrt'));
        }
        attrappen.__ablage = text;
        return Promise.resolve();
      };
      globalShortcut.register = (_kuerzel, rueckruf) => {
        attrappen.__rueckruf = rueckruf;
        return true;
      };
    });
    const vorbereitet = await window.evaluate(async () => {
      const { voicewall } = globalThis as unknown as Bruecke;
      voicewall.onAudioLevel(() => {
        const zaehler = globalThis as unknown as Pegelzaehler;
        zaehler.__pegelwerte = (zaehler.__pegelwerte ?? 0) + 1;
      });
      return [
        await voicewall.setHotkey('CommandOrControl+Alt+Shift+F9'),
        await voicewall.devMockPaste(true),
        await voicewall.devSetAccessibility(true),
        await voicewall.prepareModels(),
      ].map((ergebnis) => ergebnis.ok);
    });
    expect(vorbereitet).toEqual([true, true, true, true]);

    // Erstes Diktat: die Zwischenablage lehnt ab.
    await diktiere(app, window);
    const text = (await status(window)).lastTranscript ?? '';
    expect(text).toMatch(/test/i);
    await expect(window.getByTestId('last-transcript')).toContainText(text);
    await expect(window.getByTestId('error-box')).toContainText(
      KATALOGE.de.main.flow.uebergabeFehlgeschlagen,
    );
    expect(await zwischenablage(app)).toBe('VORHER');

    // Das Overlay nennt den Fehler; sein Kopieren-Knopf liefert den Text,
    // sobald die Zwischenablage wieder annimmt.
    const overlay = app.windows().find((seite) => seite.url().includes('overlay.html'));
    if (overlay === undefined) {
      throw new Error('Overlay-Fenster nicht gefunden.');
    }
    await expect(overlay.locator('#message')).toHaveText(
      KATALOGE.de.main.flow.overlayUebergabeFehlgeschlagen,
    );
    await app.evaluate(() => {
      (globalThis as unknown as MainAttrappen).__ablageLehntAb = false;
    });
    await overlay.locator('#copy').dispatchEvent('click');
    await expect.poll(() => zwischenablage(app)).toBe(text);

    // Zweites Diktat: laeuft ohne Neustart bis zum Einfuegen durch.
    await diktiere(app, window);
    await expect
      .poll(() =>
        window.evaluate(() => (globalThis as unknown as Bruecke).voicewall.devGetPasteCalls()),
      )
      .toBe(1);
    expect((await status(window)).lastTranscript).toMatch(/test/i);
  } finally {
    await app.close();
  }
});
