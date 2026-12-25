/**
 * Anbieterkennzeichnung (Impressum) für den "Über VoiceWall"-Bereich der
 * Beleg-Ansicht. Die App zeigt den Inhalt
 * vollständig LOKAL an; es ist kein Web-Zugriff nötig. Der Inhalt ist
 * bewusst deckungsgleich mit rechtstexte/IMPRESSUM.md (Repo) und der
 * Quelle der-ki-auditor.de/impressum.
 *
 * Rechtsgrundlagen: § 5 DDG sowie § 7 DDG in Verbindung mit der Verordnung
 * (EU) 2022/2065 (Digital Services Act). Bewusst NIE das aufgehobene
 * Telemediengesetz zitieren (CI-Gate scripts/check-legal-references.mjs).
 */

/** Kurzbezeichnung des Anbieters für Fußzeilen und Kurzangaben. */
export const ANBIETER_KURZ = 'Lars Zimmermann, Wardenburg';

/**
 * Statische Quelle des Impressums im Web. Wird ausschließlich als Literal
 * an shell.openExternal übergeben (dokumentierte Ausnahme neben dem
 * Bedienungshilfen-Deep-Link): nie
 * dynamischer Input, nie Nutzerdaten.
 */
export const IMPRESSUM_QUELLE_URL = 'https://der-ki-auditor.de/impressum';

/** Strukturierte Impressums-Zeilen für die lokale Anzeige in der App. */
export const IMPRESSUM_ANGABEN: readonly { readonly label: string; readonly wert: string }[] = [
  { label: 'Anbieter (§ 5 DDG)', wert: 'Lars Zimmermann' },
  { label: 'Anschrift', wert: 'Hunoldstraße 141, 26203 Wardenburg, Deutschland' },
  { label: 'Telefon', wert: '+49 173 35 32 385' },
  { label: 'E-Mail', wert: 'info@der-ki-auditor.de' },
  {
    label: 'Inhaltlich verantwortlich (§ 18 Abs. 2 MStV)',
    wert: 'Lars Zimmermann, Anschrift wie oben',
  },
] as const;

/** Erläuterung unter den Angaben (Marke, Rechtsgrundlage, Rechtstexte). */
export const IMPRESSUM_HINWEIS =
  'VoiceWall ist ein Angebot von Lars Zimmermann. "Der KI-Auditor" ist die Marke von Lars ' +
  'Zimmermann. Rechtsgrundlagen der Anbieterkennzeichnung: § 5 DDG sowie § 7 DDG in ' +
  'Verbindung mit der Verordnung (EU) 2022/2065 (Digital Services Act). Die vollständigen ' +
  'Rechtstexte (Impressum, Datenschutzerklärung, DSGVO-Beleg-Blatt, AI-Act-Einordnung) ' +
  'liegen dem Quellcode im Ordner rechtstexte/ bei.';
