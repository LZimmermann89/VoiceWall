> 🇬🇧 English version: [README.en.md](README.en.md)

# VoiceWall

> **Dir fehlt was? Dann melde dich damit bei mir und wir bauen es ein,
> davon partizipieren alle.** Schreib an info@der-ki-auditor.de oder
> eröffne ein Issue.

VoiceWall ist ein zu 100 Prozent lokales, DSGVO-freundliches
Sprachdiktiergerät für Mac und Windows. Der gesamte Weg von der Stimme
zum Text läuft auf dem Rechner des Nutzers: keine Cloud, kein externer
Server, kein API-Aufruf, keine Telemetrie. Die App öffnet keinen
Netzwerk-Port; die interne Kommunikation läuft ausschließlich über
Electron-IPC. Das Kernversprechen lautet nicht "vertrauen Sie uns",
sondern "prüfen Sie es nach": Beleg statt Behauptung.

**Projektstatus:** Version 1.0.0-rc.3 (Release-Kandidat). Alle
Funktionen sind umgesetzt und automatisiert getestet; der Kernpfad ist
auf macOS abgenommen. Vor der 1.0.0 steht noch die Praxisabnahme auf
echter Windows-Hardware aus, Testberichte sind willkommen (siehe
`docs/TESTLEITFADEN.md`).

## Was VoiceWall kann

- **Systemweites Diktat:** globaler Hotkey (Standard
  `Cmd/Strg+Shift+D`, frei änderbar, Umschalt-Prinzip: einmal drücken
  startet, einmal drücken stoppt), Overlay "Ich höre zu" ohne Fokusklau,
  Live-Pegelanzeige, automatisches Einfügen an der Cursor-Position der
  Ziel-App (macOS per osascript, Windows per SendKeys), Kopieren-Knopf
  als Resilienzpfad: der Text geht nie verloren. Die Zwischenablage wird
  nach dem Einfügen wieder auf ihren vorherigen Inhalt zurückgesetzt
  (abschaltbar); hat der Nutzer zwischenzeitlich selbst etwas kopiert,
  bleibt sein Inhalt unangetastet. Auch Bilder und formatierter Text
  kommen zurück.
- **Kein Diktat geht unterwegs verloren:** „Ich höre zu“ erscheint erst,
  wenn das Mikrofon wirklich aufnimmt; fällt es aus oder ist es stumm,
  sagt das Overlay es sofort. Während eines Diktats sperrt sich der
  Rechner nicht von selbst. Sperren Sie ihn, geht das Mikrofon aus; das
  bis dahin Gesprochene wird noch erkannt, gespeichert und liegt nach dem
  Entsperren in der Zwischenablage. Arbeiten Sie nach einer langen
  Erkennung schon in einem anderen Programm, fügt VoiceWall dort nichts
  ein, der Text wartet in der Zwischenablage. Beenden mitten im Diktat
  fragt nach. Fehlt trotz allem ein Stück, steht das im Diktat selbst.
- **Mail diktieren:** Beginnt das Diktat mit „Verfasse eine Mail an Lars
  mit folgendem Text: …", wird der Name im Kontaktverzeichnis der Firma
  nachgeschlagen und ein fertiges Verfassen-Fenster im
  Standard-Mailprogramm geöffnet, mit Empfänger und Text. Sie prüfen und
  senden; **VoiceWall verschickt nie selbst**. Ein Betreff lässt sich mit
  „mit Betreff …" ansagen. Die Empfängeradresse kommt **ausschließlich aus
  dem Verzeichnis**, nie aus dem Gesprochenen: eine falsch verstandene
  Adresse wäre eine Mail an einen Fremden. Ist der Name unbekannt oder
  mehrdeutig, passiert nichts außer einer Meldung, und der Text bleibt in
  der Zwischenablage. Ist der Text zu lang für die Übergabe an das
  Mailprogramm, öffnet die Mail ohne ihn; er liegt dann vollständig in der
  Zwischenablage, und VoiceWall bittet Sie, ihn einzufügen. Das
  Verzeichnis liegt auditierbar im Firmenordner
  (`.voicewall/kontakte.json`), bewusst getrennt vom Fach-Wörterbuch, weil
  es personenbezogene Daten sind. Standardmäßig aus.
  Die Liste lässt sich in der App direkt bearbeiten, und für größere
  Bestände gibt es CSV in beide Richtungen: „Als CSV speichern", in Excel
  bearbeiten, „Aus CSV importieren". Die Spalten werden am Namen der
  Überschrift und notfalls am Inhalt erkannt: eine Tabelle mit „Firma,
  Name, Mailadresse" funktioniert genauso wie eine ganz ohne
  Überschriften, denn die Adressspalte ist die, in der Adressen stehen.
  Zusätzliche Spalten stören nicht. Deutsches Excel trennt mit Semikolon
  und schreibt je nach Version Windows-1252 statt UTF-8; beides wird
  erkannt, damit aus Umlauten keine Fragezeichen werden. Ein Import
  ersetzt nichts, er führt zusammen: gleiche Namen werden aktualisiert,
  neue kommen hinzu, ungültige Zeilen werden einzeln mit Zeilennummer
  gemeldet statt still verschluckt.
- **Zielanwendung starten:** Ist das genannte Programm nicht offen, kann
  VoiceWall es auf Wunsch öffnen (eigener Schalter, standardmäßig aus) und
  wartet dann, bis es bereit ist. Beachten Sie: ein frisch gestartetes
  Textprogramm zeigt oft nur seinen Startbildschirm und noch kein
  Eingabefeld, dann findet der Text kein Ziel.
- **Schnellnotiz (nur speichern):** ein zweiter, optionaler Hotkey nimmt
  genauso auf wie das Diktat, fügt den Text aber nirgends ein: er wird
  ausschließlich als Notiz in der aktiven Firma gespeichert, und die
  Zwischenablage bleibt unangetastet. Gedacht für den Gedanken zwischendurch,
  wenn gerade kein Textfeld offen ist. Das Tastenkürzel ist im
  Auslieferungszustand bewusst **nicht** vergeben, damit VoiceWall keine
  Kombination belegt, die in Ihren Programmen schon etwas bedeutet; ohne
  Kürzel ist die Schnellnotiz über das Menüleisten-Symbol erreichbar. Lässt
  sich die Notiz nicht speichern (noch keine Firma eingerichtet), landet der
  Text in der Zwischenablage und die Meldung sagt es: auch hier geht kein
  diktierter Text verloren.
- **Zielanwendung ansagen:** endet das Diktat auf einen Befehl wie „Schicke das an
  Word", „an Word senden" oder „Füge das in Excel ein",
  wird diese Wendung entfernt, das genannte Fenster nach vorne geholt und
  der Text dort eingefügt. Der Katalog umfasst über 50 gängige
  Anwendungen (Office, Apple-Programme, Browser, Messenger,
  Entwicklungsumgebungen); die Oberfläche zeigt, welche davon auf dem
  jeweiligen Rechner ansteuerbar sind. Präposition und Verb sind Pflicht,
  ein Satz, der bloß auf einen Programmnamen endet („die Zahlen in
  Excel"), löst deshalb nichts aus. Läuft das genannte Programm nicht,
  wird **nichts** eingefügt: der Text bleibt in der Zwischenablage und
  eine Meldung nennt den Grund, denn ihn ersatzweise in das gerade offene
  Fenster zu tippen wäre das Gegenteil des Gewünschten. Eine
  Kommandozeile ist bewusst nicht ansteuerbar. Standardmäßig aus.
- **Deutsche Spracherkennung lokal:** whisper.cpp mit dem deutschen
  Modell whisper-large-v3-turbo-german (Q5_0 als Standard, fp16 als
  Option für starke Hardware) plus Silero-VAD-Segmentierung. Die
  Erkennung läuft in einem eigenen Prozess und startet nach einem
  Absturz automatisch neu. Die Dekodierung ist deterministisch
  eingestellt, und Stille erzeugt garantiert keinen Text: das VAD
  entscheidet vor der Verschriftung, sodass die bekannten
  Whisper-Halluzinationen bei Ruhe nicht entstehen können. Auf macOS
  rechnet die GPU mit (Metal), unter Windows die CPU. Audio lebt
  ausschließlich im Arbeitsspeicher (verarbeitet in Abschnitten von
  höchstens rund 25 Sekunden, der Puffer wird nach jedem Abschnitt aktiv
  genullt) und wird nie auf die Festplatte geschrieben. Nach dem Stopp
  wartet VoiceWall, bis der ganze Text erkannt ist. Dauert das länger als
  fünf Sekunden, sagt es das Overlay, und das Tastenkürzel bricht das
  Warten ab. Optional lässt
  sich pro Firma Englisch als Diktatsprache wählen (originales multilinguales large-v3-turbo, einmaliger
  zusätzlicher Download von ca. 574 MB; VoiceWall bleibt primär für
  Deutsch optimiert).
- **First-Run-Wizard:** informierte Einwilligung mit
  KI-Transparenzhinweis, Firmendaten, Speicherort mit
  Cloud-Sync-Erkennung (iCloud/OneDrive/Dropbox-Falle), Modellwahl mit
  Hardware-Empfehlung, Hotkey-Livetest, macOS-Bedienungshilfen-Schritt,
  atomare Anlage.
- **Verwaltung (Ordner als Datenbank):** Diktate liegen als
  Markdown-Dateien mit YAML-Front-Matter im Firmenordner auf dem
  Desktop beziehungsweise unter `~/VoiceWall/`. Register mit
  Schnellsuche, Filtern (Zeitraum, Tags, Quelle), Volltextsuche über
  die Diktat-Inhalte, Detailansicht, Bearbeiten, manuelle Notizen,
  Tags mit Autocomplete und firmenweitem Umbenennen. Der Suchindex ist
  nur ein Lesecache: fehlt oder bricht er, baut ihn die App aus den
  Dateien selbst wieder auf. Die Dateien im Ordner sind immer die
  Wahrheit, nicht der Index.
- **Fach-Wörterbuch und Textaufbereitung:** pro Firma ein auditierbares
  Wörterbuch (`.voicewall/vokabular.json`) mit Begriffen als lokalem
  Erkennungs-Kontext und deterministischer Ersetzungsliste für häufige
  Fehltranskriptionen, dazu rein regelbasierte Aufbereitung
  (Zeichensetzung, Füllwörter-Filter, optionale Sprachkommandos) ohne
  Modell und ohne externen Aufruf. Jede Regel hat ihren Schalter; sind
  alle aus, bleibt der Text, wie die Erkennung ihn geliefert hat.
  Tatsächlich angewandte Ersetzungen werden je Diktat im
  Front-Matter-Beleg vermerkt und in der Detailansicht angezeigt:
  Beleg statt Behauptung bis in die Textaufbereitung.
- **Export:** Markdown mit Kopfdaten, Markdown ohne Kopfdaten, reiner
  Text und PDF (Prüfdokument-Layout, korrekte Umlaute nachgewiesen),
  einzeln oder als Stapel mit Fortschrittsanzeige; zusätzlich
  verschlüsselter Einzel-Export als `.vwenc` (AES-256-GCM, scrypt)
  samt Entschlüsselung in der App. Ein Export überschreibt nie eine
  vorhandene Datei.
- **Papierkorb:** Soft-Delete mit Wiederherstellen und endgültigem
  Löschen nach Bestätigung.
- **Modelle-Reiter:** alle Modelle im Überblick mit Zweck, Größe,
  SHA-256 und Speicherort. Modelle lassen sich hier gezielt
  nachladen und wieder löschen; das aktive Sprachmodell und die
  Sprachpausen-Erkennung sind gegen Löschen gesperrt, damit die App
  nicht funktionsunfähig gemacht werden kann.
- **Mehrere Firmen:** physisch getrennte Bestände je Firma, prominenter
  Umschalter, getrennte Konfiguration.
- **Zweisprachige Oberfläche (Deutsch/Englisch):** die UI-Sprache ist
  global wählbar (Wizard-Schritt 0 "Sprache / Language" beim ersten
  Start, Umschalter in der Kopfzeile der Verwaltung; wirkt sofort,
  ohne Neustart) und umfasst seit 1.0.0-rc.2 AUCH alle Meldungen des
  Main-Prozesses (Fehlertexte, Tray, Overlay, PDF-Export). Sie ist
  unabhängig von der Diktatsprache der Firmen: ein deutscher Nutzer
  kann englische Diktate führen und umgekehrt. Rechtstexte bleiben
  deutsch (deutsches Recht), die englische Oberfläche erklärt das mit
  einer Einordnungszeile; das Betriebslog bleibt deutsch.
- **Beleg-Ansicht:** die UI-Seite von "Beleg statt Behauptung": null
  externe Verbindungen, Modellversionen mit SHA-256 und Pfad,
  eingebetteter Netzwerk-Selbsttest, Einwilligungs-Zeitstempel,
  Backup-/Verschlüsselungs-Hinweise und die vollständige
  Anbieterkennzeichnung (Impressum) lokal angezeigt.

## Ehrliche Schwächen

Zum Grundsatz "Beleg statt Behauptung" gehört auch die ehrliche
Nennung der Grenzen. Diese vier sind bekannt, teils sind es bewusste
Entscheidungen:

- **Nur Desktop:** VoiceWall läuft auf Mac und Windows. Es gibt kein
  Linux, kein Mobile, keine Server-Variante und keinen Team-Sync. Das
  ist gewollt: ein Bestand pro Arbeitsplatz, physisch beim Nutzer,
  ohne zentrale Komponente, die betrieben und abgesichert werden
  müsste.
- **Ein Netzmoment bleibt:** der einmalige Modell-Download bei der
  Einrichtung ist die einzige Netzverbindung im Lebenszyklus der App.
  Er ist SHA-256-verifiziert (eine abweichende Datei wird abgelehnt,
  nie stillschweigend akzeptiert) und entfällt bei der
  Vor-Ort-Installation durch Offline-Vendoring vollständig.
- **Abhängigkeit von einem Modell:** die deutsche Erkennungsqualität
  hängt an der Qualität des einen deutschen Finetunes
  (whisper-large-v3-turbo-german). Das Fach-Wörterbuch mildert
  Fehltranskriptionen von Fachbegriffen, aber es gibt kein zweites
  deutsches Modell als Ausweichoption; eine Q4-Notvariante für
  schwache Hardware ist bewusst auf v1.1 verschoben. Das
  Verfügbarkeits-Risiko der Bezugsquelle ist durch den eigenen
  Modell-Mirror (Release `modelle-v1`) neutralisiert; die
  Qualitätsabhängigkeit bleibt bestehen.
- **Kein Meeting-Werkzeug:** VoiceWall ist ein Diktiergerät für eine
  Stimme. Es gibt keine Sprecher-Trennung (Diarisierung) und keine
  Besprechungsprotokolle; wer Meetings transkribieren will, braucht
  ein anderes Werkzeug.

## Prüfen statt glauben: der Netzwerk-Selbsttest

`docs/NETZWERK-SELBSTTEST.md` beschreibt drei unabhängige Proben, mit
denen jeder Kunde in Minuten selbst nachprüft, dass VoiceWall keine
Daten sendet: die Netzwerk-Anzeige der App (DevTools), der
Verbindungsmonitor des Betriebssystems und die härteste Probe, der
gezogene Netzstecker (die App funktioniert vollständig offline).
Einzige Ausnahme ist der einmalige, prüfsummen-verifizierte
Modell-Download bei der Einrichtung; bei der Vor-Ort-Installation
entfällt er durch Offline-Vendoring. Zusätzlich erzwingt der
automatisierte Test `tests/e2e/network-isolation.spec.ts` bei jedem
Stand null nicht-lokale Anfragen während eines kompletten
Diktat-Durchlaufs.

## Sicherheitsarchitektur (Überblick)

- **Kein Server, kein Port:** kein `listen(`-Aufruf im Quellcode, nur
  Electron-IPC. Renderer laufen mit `contextIsolation: true`,
  `nodeIntegration: false`, `sandbox: true`; jede IPC-Grenze validiert
  mit zod, nie rohe Fehler über die Prozessgrenze.
- **Whisper im utilityProcess:** die native Spracherkennung läuft in
  einem eigenen Prozess ohne Netzwerkbedarf; native Logzeilen passieren
  eine Allowlist-Schleuse, Transkript-tragende Zeilen bleiben RAM-only.
- **Harte CSP:** die Oberfläche erlaubt keine externe Origin;
  Exfiltration wäre selbst für hypothetischen Schadcode blockiert.
- **Containment:** Firmennamen durchlaufen eine
  Sanitisierungs-Pipeline, alle Pfade werden nach `path.resolve` gegen
  den Firmenordner geprüft (auch beim Lesen); der Renderer übergibt nie
  rohe Pfade. Kein Nutzerwert erreicht eine Shell (`execFile` mit
  statischen Argumenten).
- **RAM-only-Audio:** Mikrofon-Audio wird nie persistiert;
  Crash-Reporting ist hart deaktiviert, das Crash-Dump-Verzeichnis wird
  bei jedem Start geleert (ehrliche Swap-Fußnote im
  DSGVO-Beleg-Blatt).
- **Lieferkette:** `package-lock.json` committet und per `npm ci`
  verifiziert, `npm audit` als CI-Gate, CycloneDX-SBOM je Stand,
  SHA-256-Pinning aller sechs nativen Whisper-Binaries
  (`scripts/verify-checksums.mjs`) und aller Modelle
  (`resources/model-manifest.json`), keine kompilierende `binding.gyp`
  im Baum. Abhängigkeiten werden bewusst manuell gepflegt: jede
  Aktualisierung ist eine Entscheidung mit Lockfile-Prüfung, kein
  automatisch geöffneter Vorschlag. Modell-Downloads haben eine
  Rückfallquelle (eigener, Byte-identischer Mirror als
  GitHub-Release-Asset, Release `modelle-v1`); jede Quelle wird gegen
  dieselben fest einkompilierten SHA-256-Konstanten verifiziert, die
  Quellenwahl ist nie eine Vertrauensentscheidung.
- **Logging ohne Inhalte:** strukturierte, rotierte Logdateien mit
  restriktiven Rechten; Diktat-Inhalte werden nie geloggt.

Details zum Meldeweg für Schwachstellen: `SECURITY.md`.

## Systemvoraussetzungen

- **macOS:** macOS 13 (Ventura) oder neuer, Apple Silicon (arm64) oder
  Intel (x64); Mikrofon- und Bedienungshilfen-Freigabe (führt der
  Wizard). Nach jedem Rebuild der ad-hoc-signierten App verlangt macOS
  die Freigaben erneut; die App führt mit dem Knopf "Freigabe
  anfordern" durch die Neuerteilung.
- **Windows:** Windows 10 oder neuer, x64. Grenze: in als Administrator
  laufende Ziel-Apps kann systembedingt nicht automatisch eingefügt
  werden (UIPI), der Kopieren-Knopf greift.
- **Ressourcen:** rund 3 GB freier Plattenplatz (App, Node-Runtime,
  Modelle); Standardmodell Q5_0 läuft ab 8 GB RAM, fp16 wird auf
  Macs mit Apple-Prozessor ab 16 GB RAM und 6 Kernen angeboten.
- **Selbst-Installation und Entwicklung:** Node.js 26 (siehe `.nvmrc`,
  `engines` gepinnt), npm 11. Bezugsquelle siehe Installation. Nur die
  Vor-Ort-Installation mit vorbereitetem Vendor-Stand kommt ohne
  vorinstalliertes Node aus.

## Installation (review-then-run)

VoiceWall wird als inspizierbares Quellcode-Repo ausgeliefert. Der
Grundsatz: erst prüfen, dann ausführen. Vor jeder Installation kann und
soll der gesamte Quellcode eingesehen werden. Zusätzlich gibt es für
Macs mit Apple Silicon ein fertiges Paket, das der Release-Workflow aus
demselben Quellcode baut. Es gibt drei Wege.

### Selbst-Installation (aus dem Klon)

Voraussetzung: **Node.js 26** und einmalig Internet (npm-Registry und
Modell-Download). Node 26 ist die aktuelle "Current"-Linie von
Node.js: auf <https://nodejs.org/en/download> ausdrücklich Version 26
("Current") wählen; der vorausgewählte Standard-Button liefert die
ältere LTS-Version, die das Setup ablehnt. Auf macOS geht alternativ
`brew install node` (die Homebrew-Formel `node` liefert derzeit die
26er-Linie).

1. Repo per `git clone` beziehen und prüfen (Quellcode,
   `package-lock.json`, Skripte unter `install/` und `scripts/`).
2. `install/voicewall-setup.command` (macOS) beziehungsweise
   `install\voicewall-setup.cmd` (Windows) ausführen. Das Skript
   arbeitet acht idempotente Schritte ab (Preflight, Node-Prüfung,
   npm-Härtung, `npm ci`, Build und Packaging mit Ad-hoc-Signierung,
   Verifikation inklusive SBOM, App-Start, First-Run-Erkennung) und
   protokolliert nach `~/.voicewall/logs/`. Auf diesem Weg läuft
   `npm ci` online gegen die npm-Registry; das Modell lädt der Wizard
   einmalig SHA-256-verifiziert nach.
3. Der First-Run-Wizard führt durch Einwilligung, Firma, Speicherort,
   Modell und Hotkey.

Ehrlicher Hinweis zum Weg "Code, Download ZIP" statt `git clone`:
macOS versieht den Download mit dem Quarantäne-Attribut, Gatekeeper
blockiert dann den Doppelklick auf die `.command`-Datei. Ausweg: im
Terminal `bash install/voicewall-setup.sh` starten oder die Datei
freigeben, wie unter "Fertiges Mac-Paket" beschrieben. Der Klon per git
ist der empfohlene Weg.

### Fertiges Mac-Paket (Apple Silicon)

Unter <https://github.com/LZimmermann89/VoiceWall/releases> liegt je
Version das Archiv `voicewall-macos-arm64.tar.gz`. Gebaut wird es vom
Workflow `.github/workflows/release.yml`, nachlesbar im Reiter
"Actions". Node ist dafür nicht nötig, macOS 13 oder neuer schon. Für
Macs mit Intel-Prozessor und für Windows bleibt die Selbst-Installation.
Die folgenden Schritte gelten ab Version 1.0.0-rc.3. Das ältere Paket
1.0.0-rc.2 trägt keine gültige Signatur, macOS kann es nach dem Download
als beschädigt ablehnen.

1. Archiv und `manifest-macos-arm64.json` laden und die Prüfsumme
   vergleichen: `shasum -a 256 voicewall-macos-arm64.tar.gz` muss den
   Wert `sha256` aus dem Manifest ergeben.
2. Archiv entpacken und `VoiceWall.app` in den Ordner "Programme"
   ziehen.
3. App öffnen und den ersten Start freigeben (nächster Absatz).

Ehrlicher Hinweis zur Signatur: Das Paket ist ad hoc signiert, ohne
Zertifikat und Notarisierung von Apple. Die Signatur macht Schäden an
der App erkennbar, einen Herausgeber nennt sie nicht. Gatekeeper
blockiert deshalb den ersten Start nach einem Download im Browser. Ab
macOS 15: App einmal öffnen, dann in den Systemeinstellungen unter
"Datenschutz & Sicherheit" auf "Dennoch öffnen" klicken (die Taste
bleibt etwa eine Stunde sichtbar). Unter macOS 13 und 14: Rechtsklick
auf die App, "Öffnen".

### Vor-Ort-Installation mit Vendor-Stand (ohne Internet)

Dieser Weg läuft beim Kunden komplett offline und braucht dort kein
vorinstalliertes Node. Vorab wird auf einer Maschine mit Internet und
Node 26 ein Vendor-Stand vorbereitet (`node scripts/prepare-vendor.mjs`):
portables Node, npm-Cache, Electron-Binary und Modelle, alle
SHA-256-verankert in `install/lib/checksums.json`. Für einen anderen
Rechnertyp nennt `--platform` das Ziel, etwa `--platform win32-x64` auf
einem Mac; das Skript probt die Installation am Ende selbst ohne Netz.
Beim Kunden nutzt dasselbe Setup-Skript dann die portable Node-Runtime
aus `vendor/`, `npm ci` läuft offline gegen den Vendor-Cache, die Modelle
werden verifiziert kopiert. Ein Vendor-Stand gilt für genau die Fassung,
mit der er erzeugt wurde: nach jedem Update neu erzeugen.

### Deinstallation

`install/uninstall.command` (macOS, Doppelklick) beziehungsweise
`install\uninstall.cmd` (Windows, Doppelklick), alternativ direkt
`install/uninstall.sh` oder `install\uninstall.ps1`. Entfernt nur
VoiceWall-Eigenes; Firmendaten bleiben immer stehen.

## Entwicklung

```bash
npm ci               # Abhängigkeiten exakt aus dem Lockfile installieren
npm run dev          # Entwicklungsmodus (electron-vite)
npm run build        # Produktions-Build nach out/
npm run package      # App-Bundle (electron-builder --dir, inkl. Icon)
npm run typecheck    # TypeScript strict über alle Projektreferenzen
npm run lint         # ESLint inkl. Modulgrenzen, 0 Warnungen erlaubt
npm run format:check # Prettier-Prüfung
npm run test         # Unit-Tests (Vitest)
npm run test:e2e     # E2E gegen die gebaute App (vorher npm run build)
npm run wer          # Langes Diktat gegen die echten Modelle (nur Mac), vor jedem Release
npm run audit        # npm audit, Gate ab Schweregrad high
npm run sbom         # CycloneDX-SBOM nach sbom.cdx.json
```

Teststrategie: Unit-Tests für jede sicherheits- oder datentragende
Funktion (Sanitisierung, Front-Matter, Migration, Verschlüsselung,
Manifest, Volltextsuche), E2E-Tests gegen die echte gebaute App
(Wizard, Diktat-Flow mit PCM-Injektion, Verwaltung inklusive
XSS-Probe, Export mit PDF-Text-Extraktion, Netzwerk-Isolation,
Impressums-Anzeige). Die CI erzwingt zusätzlich das
Rechtsverweis-Gate (`scripts/check-legal-references.mjs`, kein aktives
Zitat aufgehobener Gesetze), das Supply-Chain-Gate
(`scripts/verify-checksums.mjs`), Skript-Syntax-Gates und einen
macOS-Packaging-Job mit Bundle-Asserts.

## KI-Transparenz

Die Verschriftung erfolgt durch ein lokales KI-Modell (Whisper).
Automatische Transkription kann Fehler enthalten; das Ergebnis ist vor
Verwendung zu prüfen. Dieser Hinweis steht auch im First-Run-Wizard und
in der Oberfläche. Die rechtliche Einordnung mit dem wörtlichen
Art.-50-Carveout der KI-Verordnung steht in
`rechtstexte/AI-ACT-EINORDNUNG.md`.

## Rechtstexte

Im Ordner `rechtstexte/` liegen: Impressum (`IMPRESSUM.md`,
Anbieterkennzeichnung nach § 5 DDG, in der App unter Beleg, "Über
VoiceWall" lokal angezeigt), Datenschutzerklärung (`DATENSCHUTZ.md`),
DSGVO-Beleg-Blatt für die Kundendokumentation
(`DSGVO-BELEG-BLATT.md`) und AI-Act-Einordnung
(`AI-ACT-EINORDNUNG.md`).

## Lizenz

MIT-Lizenz (siehe `LICENSE`): VoiceWall ist kostenlos nutzbar, der
Quellcode ist zum Prüfen, Selbst-Installieren und Weitergeben frei.
Drittlizenzen und Attributionen: `THIRD_PARTY_LICENSES.md`
und `NOTICE` (unter anderem whisper.cpp, @fugood/whisper.node, das
GGML-Modell primeline/whisper-large-v3-turbo-german in der
cstr-Konvertierung, Silero VAD v5.1.2, React, zod, Electron/Chromium).
Die gebaute App bringt diese Hinweise samt den Lizenztexten von Electron
und Chromium im Ordner `lizenzen` mit.
Sicherheitsmeldungen: `SECURITY.md`. Versionshistorie: `CHANGELOG.md`.
