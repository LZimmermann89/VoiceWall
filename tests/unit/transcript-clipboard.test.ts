/**
 * Unit-Tests der Clipboard-Sequenz (Datenschutzmassnahme): sichern,
 * schreiben, pasten, wiederherstellen, inklusive Race-Schutz (Nutzer kopiert
 * waehrend der Verzoegerung) und der Resilienz-Regel (kein Restore ohne
 * erfolgreichen Paste). Alles gegen ein gemocktes Clipboard-Interface, das wie
 * Electrons `clipboard` asynchron liest und schreibt.
 */
import { describe, expect, it } from 'vitest';
import {
  runClipboardSequence,
  type ClipboardLike,
} from '../../src/main/clipboard/transcript-clipboard';
import { err, ok } from '../../src/shared/result';

/** Deterministisches Fake-Clipboard mit Schreibprotokoll. */
function fakeClipboard(initial: string): ClipboardLike & { writes: string[] } {
  let content = initial;
  const writes: string[] = [];
  return {
    writes,
    readText: () => Promise.resolve(content),
    writeText: (text: string) => {
      content = text;
      writes.push(text);
      return Promise.resolve();
    },
    merke: () => {
      const gemerkt = content;
      return Promise.resolve(() => {
        content = gemerkt;
        writes.push(gemerkt);
        return Promise.resolve();
      });
    },
  };
}

const immediateDelay = (): Promise<void> => Promise.resolve();

const OPTIONS = { restorePrevious: true, restoreDelayMs: 1000 };

describe('runClipboardSequence', () => {
  it('sichert den alten Inhalt, schreibt das Transkript, pastet und stellt wieder her', async () => {
    const clipboard = fakeClipboard('alter Inhalt');
    let pasteCount = 0;
    const result = await runClipboardSequence('Diktat-Text', OPTIONS, {
      clipboard,
      delay: immediateDelay,
      paste: async () => {
        pasteCount += 1;
        // Beim Paste muss das Transkript in der Zwischenablage liegen.
        expect(await clipboard.readText()).toBe('Diktat-Text');
        return ok(undefined);
      },
    });

    expect(pasteCount).toBe(1);
    expect(result.pasteResult).toEqual(ok(undefined));
    await expect(result.restore).resolves.toBe('restored');
    // Das Transkript hat die Zwischenablage wieder verlassen.
    expect(await clipboard.readText()).toBe('alter Inhalt');
    expect(clipboard.writes).toEqual(['Diktat-Text', 'alter Inhalt']);
  });

  it('Race-Schutz: ueberschreibt NICHT, wenn der Nutzer zwischenzeitlich kopiert hat', async () => {
    const clipboard = fakeClipboard('alter Inhalt');
    const result = await runClipboardSequence('Diktat-Text', OPTIONS, {
      clipboard,
      delay: async () => {
        // Nutzer kopiert waehrend der Verzoegerung selbst etwas.
        await clipboard.writeText('vom Nutzer kopiert');
      },
      paste: () => Promise.resolve(ok(undefined)),
    });

    await expect(result.restore).resolves.toBe('skipped-user-copied');
    expect(await clipboard.readText()).toBe('vom Nutzer kopiert');
  });

  it('laesst das Transkript liegen, wenn die Wiederherstellung abgeschaltet ist', async () => {
    const clipboard = fakeClipboard('alter Inhalt');
    const result = await runClipboardSequence(
      'Diktat-Text',
      { restorePrevious: false, restoreDelayMs: 1000 },
      { clipboard, delay: immediateDelay, paste: () => Promise.resolve(ok(undefined)) },
    );

    await expect(result.restore).resolves.toBe('disabled');
    expect(await clipboard.readText()).toBe('Diktat-Text');
  });

  it('Resilienz: kein Restore bei fehlgeschlagenem Paste, Text bleibt verfuegbar', async () => {
    const clipboard = fakeClipboard('alter Inhalt');
    const result = await runClipboardSequence('Diktat-Text', OPTIONS, {
      clipboard,
      delay: immediateDelay,
      paste: () => Promise.resolve(err('Einfuegen fehlgeschlagen.')),
    });

    expect(result.pasteResult).toEqual(err('Einfuegen fehlgeschlagen.'));
    await expect(result.restore).resolves.toBe('skipped-no-paste');
    expect(await clipboard.readText()).toBe('Diktat-Text');
  });

  it('Resilienz: kein Restore, wenn gar kein Paste-Weg existiert (paste: null)', async () => {
    const clipboard = fakeClipboard('alter Inhalt');
    const result = await runClipboardSequence('Diktat-Text', OPTIONS, {
      clipboard,
      delay: immediateDelay,
      paste: null,
    });

    expect(result.pasteResult).toBeNull();
    await expect(result.restore).resolves.toBe('skipped-no-paste');
    expect(await clipboard.readText()).toBe('Diktat-Text');
  });

  it('stellt auch eine leere Zwischenablage wieder her (leerer Ausgangszustand)', async () => {
    const clipboard = fakeClipboard('');
    const result = await runClipboardSequence('Diktat-Text', OPTIONS, {
      clipboard,
      delay: immediateDelay,
      paste: () => Promise.resolve(ok(undefined)),
    });

    await expect(result.restore).resolves.toBe('restored');
    expect(await clipboard.readText()).toBe('');
  });

  it('wartet verzoegertes Lesen und Schreiben ab, bevor der naechste Schritt beginnt', async () => {
    // Zwischenablage, deren Zugriffe erst nach einer echten Wartezeit wirken.
    let content = 'alter Inhalt';
    const ablauf: string[] = [];
    const spaeter = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));
    const clipboard: ClipboardLike = {
      readText: async () => {
        await spaeter();
        ablauf.push(`gelesen: ${content}`);
        return content;
      },
      writeText: async (text: string) => {
        await spaeter();
        content = text;
        ablauf.push(`geschrieben: ${text}`);
      },
      merke: async () => {
        await spaeter();
        const gemerkt = content;
        ablauf.push(`gemerkt: ${gemerkt}`);
        return async () => {
          await spaeter();
          content = gemerkt;
          ablauf.push(`zurueck: ${gemerkt}`);
        };
      },
    };

    const result = await runClipboardSequence('Diktat-Text', OPTIONS, {
      clipboard,
      delay: immediateDelay,
      paste: () => {
        ablauf.push('eingefuegt');
        return Promise.resolve(ok(undefined));
      },
    });

    await expect(result.restore).resolves.toBe('restored');
    expect(ablauf).toEqual([
      'gemerkt: alter Inhalt',
      'geschrieben: Diktat-Text',
      'eingefuegt',
      'gelesen: Diktat-Text',
      'zurueck: alter Inhalt',
    ]);
    expect(content).toBe('alter Inhalt');
  });

  it('fuegt nichts ein, wenn das Schreiben in die Zwischenablage scheitert', async () => {
    let pasteCount = 0;
    const clipboard: ClipboardLike = {
      readText: () => Promise.resolve('alter Inhalt'),
      writeText: () => Promise.reject(new Error('Zwischenablage gesperrt')),
      merke: () => Promise.resolve(() => Promise.resolve()),
    };

    await expect(
      runClipboardSequence('Diktat-Text', OPTIONS, {
        clipboard,
        delay: immediateDelay,
        paste: () => {
          pasteCount += 1;
          return Promise.resolve(ok(undefined));
        },
      }),
    ).rejects.toThrow('Zwischenablage gesperrt');
    expect(pasteCount).toBe(0);
  });
});
