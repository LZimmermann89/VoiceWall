/**
 * Electrons Zwischenablage hinter dem schmalen Interface der Diktat-Zustellung.
 * Gemerkt wird alles, was darin lag (Text, Formatierung, Bilder), nur im RAM
 * und nur bis zum Zurueckschreiben.
 */
import { clipboard, ClipboardItem } from 'electron';
import { realDelay, type ClipboardLike } from './transcript-clipboard';

/**
 * Laenger wartet das Einfuegen nicht auf den alten Inhalt: Manche Programme
 * liefern ihn erst auf Nachfrage, und das kann bei grossen Mengen dauern.
 */
const LESEZEIT_MS = 2000;

/** Liest alle Eintraege; leer, wenn sich einer davon nicht lesen laesst. */
async function liesEintraege(): Promise<ClipboardItem[]> {
  try {
    const eintraege: ClipboardItem[] = [];
    for (const eintrag of await clipboard.read()) {
      const inhalt: Record<string, Blob | Electron.ClipboardBookmark> = {};
      for (const art of eintrag.types) {
        inhalt[art] = await eintrag.getType(art);
      }
      if (eintrag.types.length > 0) {
        eintraege.push(new ClipboardItem(inhalt));
      }
    }
    return eintraege;
  } catch {
    return [];
  }
}

export const systemZwischenablage: ClipboardLike = {
  readText: () => clipboard.readText(),
  writeText: (text) => clipboard.writeText(text),
  merke: async () => {
    const text = await clipboard.readText();
    const eintraege = await Promise.race([
      liesEintraege(),
      realDelay(LESEZEIT_MS).then((): ClipboardItem[] => []),
    ]);
    return async () => {
      if (eintraege.length === 0) {
        await clipboard.writeText(text);
        return;
      }
      try {
        await clipboard.write(eintraege);
      } catch {
        // Lieber nur den Text zurueck als das Diktat liegen lassen.
        await clipboard.writeText(text);
      }
    };
  },
};
