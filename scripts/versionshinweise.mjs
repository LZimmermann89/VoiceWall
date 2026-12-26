#!/usr/bin/env node
/**
 * Schneidet den Abschnitt einer Version aus CHANGELOG.md, fuer den Text des
 * GitHub-Releases. Fehlt der Abschnitt, bricht das Skript ab: Eine Fassung
 * ohne Aenderungsliste wird nicht veroeffentlicht.
 *
 * Aufruf: node scripts/versionshinweise.mjs 1.0.0
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const version = process.argv[2] ?? '';
const zeilen = readFileSync(join(import.meta.dirname, '..', 'CHANGELOG.md'), 'utf8').split('\n');
const anfang = zeilen.findIndex((zeile) => zeile.startsWith(`## [${version}] `));
if (version === '' || anfang === -1) {
  console.error(`FEHLER: CHANGELOG.md hat keinen Abschnitt "## [${version}] - <Datum>".`);
  process.exit(1);
}
const laenge = zeilen.slice(anfang + 1).findIndex((zeile) => zeile.startsWith('## ['));
const abschnitt = zeilen.slice(anfang + 1, laenge === -1 ? undefined : anfang + 1 + laenge);
const vorab = version.includes('-')
  ? 'Vorabfassung (Release-Kandidat), noch nicht die fertige 1.0.\n\n'
  : '';
console.log(`${vorab}${abschnitt.join('\n').trim()}`);
