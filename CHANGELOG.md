# Changelog

Alle nennenswerten Änderungen an VoiceWall werden in dieser Datei
dokumentiert. Das Format folgt [Keep a Changelog](https://keepachangelog.com/de/1.1.0/),
die Versionierung folgt [SemVer](https://semver.org/lang/de/).

## [Unreleased]

### Geändert

- Das Angebot einer kostenpflichtigen Einrichtung vor Ort entfällt.
  README (deutsch und englisch) und Datenschutzerklärung sind angepasst.
  Die Installation ohne Internet mit Vendor-Stand bleibt.
- **Gesperrter Rechner:** Bisher verwarf VoiceWall ein laufendes Diktat,
  sobald sich der Rechner sperrte. Jetzt geht nur das Mikrofon aus. Was
  bis dahin gesprochen war, wird erkannt, gespeichert und liegt nach dem
  Entsperren in der Zwischenablage. Von selbst sperrt sich der Rechner
  während eines Diktats nicht mehr.
- **„Ich höre zu“ erst bei laufendem Mikrofon.** Bis dahin zeigt das
  Overlay, dass die Aufnahme noch startet.
- **Maximale Genauigkeit (fp16) nur auf Macs mit Apple-Prozessor:** Auf
  allen anderen Rechnern läuft dieses Modell ohne Grafikeinheit und damit
  zu langsam.
- **Overlay auf dem Bildschirm, auf dem Sie arbeiten,** statt immer auf
  dem Hauptbildschirm.

### Hinzugefügt

- **Schalter für die Zeichensetzung.** Sind alle Schalter der Aufbereitung
  aus, bleibt der Text, wie die Erkennung ihn geliefert hat.
- **Rückfrage beim Beenden,** solange ein Diktat läuft oder noch
  verschriftet wird. Beim Herunterfahren fragt VoiceWall nicht.

### Behoben

- **Mikrofon weg oder stumm:** Das Overlay meldet es sofort, statt bis zum
  Stopp zu schweigen. Fällt die Erkennung aus, bleibt der schon erkannte
  Text erhalten und wird gespeichert.
- **Text im falschen Programm:** Dauert die Erkennung lange und Sie
  arbeiten inzwischen woanders, fügt VoiceWall dort nichts mehr ein.
- **Fehlende Stücke stehen im Diktat:** Ging unterwegs Ton verloren,
  trägt die gespeicherte Datei einen Hinweis.
- **Abkürzungen:** Nach „Dr.“, „gem.“, „max.“ und vielen weiteren
  schreibt die Aufbereitung nicht mehr groß weiter.
- **Lange Mails:** Bisher kam nur der Anfang im Mailprogramm an, ohne
  Hinweis. Jetzt liegt der ganze Text in der Zwischenablage, und VoiceWall
  bittet Sie, ihn einzufügen.
- **Zwischenablage:** Nach dem Einfügen kommen auch Bilder und
  formatierter Text zurück.
- **Beschädigte Einstellungen:** Eine teilweise unlesbare Datei setzt
  nicht mehr alles zurück. Was lesbar ist, gilt weiter, das Original
  bleibt daneben liegen, und VoiceWall sagt Bescheid. Geschrieben wird die
  Datei jetzt ganz oder gar nicht.
- **Kontakte:** Ein CSV-Import bei unlesbarem Verzeichnis löschte die
  vorhandenen Einträge. Er bricht jetzt ab.
- **Windows-Setup:** Eine harmlose Warnung von npm brach die Installation
  ab, weil Windows PowerShell 5.1 sie als Fehler wertete.
- **Installation ohne Internet:** Ein Vendor-Stand für einen anderen
  Rechnertyp enthielt nicht alle Pakete. Er wird jetzt vollständig erzeugt
  und gleich ohne Netz erprobt. Passt er nicht zur Fassung, lädt das Setup
  aus dem Internet oder sagt, was fehlt.

### Sicherheit

- **Veröffentlichung nur nach bestandener Prüfung:** Der Release-Ablauf
  fährt vorher alle Tests und ersetzt ein ausgeliefertes Paket nie.
- Die Setup-Skripte laufen auf frischen Rechnern mit Windows und macOS
  automatisch ganz durch, mit und ohne Internet.
- `docs/ACCESSIBILITY.md` beschreibt jetzt auch die Abfrage „Automation“
  von macOS und den Wechsel zu anderen Programmen.

### Ausblick

- Für 1.0.0 vorgesehen: bestandene manuelle Abnahme nach
  der internen Abnahme-Checkliste (Auto-Paste auf macOS und Windows,
  TCC-Rebuild-Test, Windows-Setup-Trockenlauf, Schwachhardware-Latenz,
  echter Download-Pfad, SmartScreen/AV-Verhalten, On-Site-Trockenlauf).

## [1.0.0-rc.3] - 2026-12-25

Dritter Release-Kandidat. Das Wichtigste in Kürze:

- **Weitersprechen nach einer Pause kostet keine Wörter mehr.** In
  1.0.0-rc.2 konnte Ton verschwinden, der während der laufenden
  Verschriftung eintraf. Wer 1.0.0-rc.2 nutzt, sollte umsteigen.
- **Lange Diktate kommen vollständig an:** VoiceWall wartet nach dem
  Stopp, bis alles erkannt ist, auch auf langsamen Rechnern. Rede ohne
  Pause wird nach 25 Sekunden zwischen zwei Wörtern geteilt statt mitten
  im Wort.
- **Drei neue Wege zum Text:** die Zielanwendung ansagen („Schicke das
  an Word"), eine Mail diktieren und die Schnellnotiz, die nur
  gespeichert wird. Ab Werk sind sie aus beziehungsweise ohne Kürzel.
- **Aktuelle Bausteine:** Electron 45.8.2 und zod 4.6.7 bringen die
  Sicherheitskorrekturen der letzten Monate mit.
- **Mindestens macOS 13 (Ventura):** Auf macOS 12 startet diese Fassung
  nicht mehr.
- **Kein hängendes Diktat mehr:** Scheitert die Übergabe des Textes,
  meldet VoiceWall das, hält den Text zum Kopieren bereit und nimmt das
  nächste Diktat sofort an.
- **Abgebrochen heißt: Mikrofon zu.** Ein Stopp gilt jetzt auch, während
  VoiceWall das Sprachmodell noch lädt.
- **Gültige Signatur und Lizenzhinweise im Mac-Paket:** Das fertige
  Paket ist jetzt vollständig ad hoc signiert und bringt die
  Lizenztexte mit.

Nach dem Wechsel auf die neue Fassung fragt macOS die Freigaben für
Mikrofon und Bedienungshilfen erneut ab. Diktate, Firmen, Wörterbücher
und Einstellungen bleiben erhalten.

### Added

- **Lizenzhinweise im Paket:** Die gebaute App enthält im Ordner
  `lizenzen` die Dateien `LICENSE`, `NOTICE` und
  `THIRD_PARTY_LICENSES.md`, dazu unter `lizenzen/electron` die
  Lizenztexte von Electron und Chromium. Unter macOS führt im Finder ein
  Rechtsklick auf die App und „Paketinhalt zeigen" dorthin
  (`Contents/Resources/lizenzen`). Die Paketprüfung der CI bricht ab,
  wenn eine der fünf Dateien fehlt.

- **Zielanwendung ansagen:** endet das Diktat auf eine feste Wendung wie
  „an Word senden", „in Excel einfügen" oder „nach Outlook übertragen",
  wird sie entfernt, das genannte Fenster nach vorne geholt und der Text
  dort eingefügt. Mitgeliefert ist ein Katalog von über 50 gängigen
  Anwendungen; die Programmnamen darin sind ausgelesen, nicht geraten
  (Microsoft Teams heißt intern anders als es in der Menüleiste steht).
  Die Oberfläche zeigt, welche Ziele auf dem jeweiligen Rechner
  überhaupt ansteuerbar sind.

  Drei Entscheidungen dahinter sind erklärungswert. Erstens ist die
  Erkennung bewusst eng: Präposition und Verb sind Pflicht, und die
  Wendung muss am Satzende stehen. Ein Diktat, das bloß auf einen
  Programmnamen endet, löst nichts aus. Zweitens wird bei einem nicht
  erreichbaren Ziel **nichts** eingefügt, statt ersatzweise in das
  gerade offene Fenster zu tippen; der Text bleibt über Zwischenablage
  und Speicherung gesichert. Drittens ist eine Kommandozeile nicht im
  Katalog: dort stünde eingefügter Text einen Tastendruck vor der
  Ausführung, und eine Fehlerkennung hätte eine ganz andere Tragweite
  als in einem Textfeld.

  Die Anwendung wird nach vorne geholt, aber nie gestartet: ein Diktat,
  das ungefragt Programme öffnet, wäre eine Überraschung. Auf macOS
  geschieht das ohne zusätzliche Systemfreigabe, VoiceWall bleibt also
  bei genau einer erklärungsbedürftigen Berechtigung statt einer pro
  Zielprogramm. Standardmäßig aus.

- **Kontakte bearbeiten und als CSV austauschen:** Die Liste ist in der
  App direkt editierbar, dazu gibt es Export und Import als CSV. Der
  gedachte Weg ist der Kreislauf: exportieren, in Excel bearbeiten, wieder
  importieren.

  Bewusst CSV und nicht `.xlsx`: Ein echter Excel-Leser hieße, einen ZIP-
  und XML-Verarbeiter in ein Produkt zu holen, das mit schlanker
  Lieferkette wirbt. Die verbreitete Bibliothek dafür liegt auf npm seit
  Jahren unverändert mit bekannten Lücken, unter anderem Prototype
  Pollution beim Lesen präparierter Dateien; die reparierten Fassungen
  gibt es nur am Paketmanager vorbei, was Sperrdatei und Prüfsummen
  aushebeln würde. Für eine Liste aus Name und Adresse ist das ein
  schlechtes Geschäft. Der CSV-Weg kommt ohne jede neue Abhängigkeit aus.

  Zwei Eigenheiten, die in der Praxis jeden zweiten Import zerlegen, sind
  ausdrücklich abgefangen: Deutsches Excel trennt mit Semikolon statt
  Komma, und es schreibt je nach Version Windows-1252 statt UTF-8. Beides
  wird erkannt, sonst kämen aus Umlauten Fragezeichen. Ein Import ersetzt
  nichts, er führt zusammen; ungültige Zeilen werden einzeln mit
  Zeilennummer gemeldet statt still verschluckt.

- **Mail diktieren, mit Kontaktverzeichnis je Firma:** Beginnt das
  Diktat mit „Verfasse eine Mail an Lars mit folgendem Text: …", wird der
  Name im Verzeichnis der aktiven Firma nachgeschlagen und ein fertiges
  Verfassen-Fenster im Standard-Mailprogramm geöffnet. Der Mensch prüft
  und sendet; VoiceWall verschickt nie selbst.

  Die wichtigste Entscheidung dahinter: Die Empfängeradresse wird
  niemals aus dem Diktat gelesen. Gesprochen wird „L Punkt Zimmermann at
  fernau minus GmbH punkt de", und die Erkennung schreibt das mal so, mal
  anders. Eine falsch verstandene Adresse wäre keine Unbequemlichkeit,
  sondern eine Mail an einen Fremden. Deshalb kommt die Adresse
  ausschließlich aus dem Verzeichnis, und aus dem Gesprochenen kommt nur
  der Name. Ist er unbekannt oder mehrdeutig, wird nichts vorbereitet und
  auch nichts ersatzweise eingefügt.

  Das Verzeichnis liegt als eigene Datei im Firmenordner
  (`.voicewall/kontakte.json`), getrennt vom Fach-Wörterbuch. Diese
  Trennung ist Absicht: Kontakte sind personenbezogene Daten,
  Fachbegriffe sind es nicht, und getrennte Dateien lassen sich getrennt
  löschen, sichern und im Verarbeitungsverzeichnis beschreiben.

  Für die Übergabe an das Mailprogramm gibt es jetzt einen dritten
  `openExternal`-Aufruf im Quellbaum. Er ist die einzige Stelle mit
  dynamischem Anteil und an vier Bedingungen gebunden: festes Schema,
  Adresse ausschließlich aus dem geprüften Verzeichnis, vollständige
  Kodierung von Betreff und Text, begrenzte Länge. Der
  Sicherheits-Invariantentest zählt diese Stellen und wurde entsprechend
  erweitert statt stillschweigend hochgezählt. Standardmäßig aus.

- **Geschlossene Zielanwendung starten** (eigener Schalter, standardmäßig
  aus): Ist das genannte Programm nicht offen, wird es geöffnet, und
  VoiceWall wartet, bis es bereit ist, statt nach fester Zeit blind
  einzufügen. Ehrlich dazugesagt: ein frisch gestartetes Textprogramm
  zeigt oft nur seinen Startbildschirm und noch gar kein Eingabefeld,
  dann findet der Text kein Ziel. Der Schalter weicht die Zusage nicht
  auf, dass bei einem nicht erreichbaren Ziel nichts eingefügt wird; er
  öffnet nur, was es wirklich gibt.
- **Schnellnotiz:** ein zweiter, optionaler Hotkey nimmt wie gewohnt auf,
  fügt den Text aber nirgends ein, sondern speichert ihn ausschließlich
  als Notiz in der aktiven Firma; die Zwischenablage bleibt dabei
  unangetastet. Gedacht für den Gedanken zwischendurch, wenn kein
  Textfeld offen ist. Das Kürzel ist im Auslieferungszustand bewusst
  **nicht** vergeben, damit VoiceWall keine Kombination belegt, die in
  anderen Programmen schon etwas bedeutet; ohne Kürzel ist die
  Schnellnotiz über das Menüleisten-Symbol erreichbar. Anders als beim
  normalen Diktat hängt das Speichern hier nicht am
  Auto-Speichern-Schalter, denn Speichern ist der einzige Zweck dieses
  Weges. Schlägt es fehl (noch keine Firma eingerichtet), landet der Text
  in der Zwischenablage und die Meldung nennt den Grund: auch hier geht
  kein diktierter Text verloren. Ein E2E-Test belegt beides, die
  gespeicherte Datei und dass der Einfüge-Zähler bei null bleibt.
- **Format-neutrale Qualitätsmessung:** die WER-Berechnung liefert jetzt
  zusätzlich die Ausrichtung (welche Wörter abweichen, nicht nur wie
  viele), und ein deutscher Zahlwort-Parser stellt Referenz und
  Transkript auf dieselbe Schreibkonvention ("zwanzig Milligramm" gegen
  "20 mg"). Damit wird sichtbar, welcher Teil der Wortfehlerrate ein
  echter Erkennungsfehler ist und welcher nur Schreibweise. Rein interne
  Messwerkzeuge, am ausgelieferten Verhalten ändert sich nichts.

### Security

- Electron auf 45.8.2 (mit Chromium 156 und Node.js 24.24.0) und zod auf
  4.6.7 angehoben. Beide stecken in der ausgelieferten App, die alten
  Fassungen hatten bekannte Sicherheitslücken. Gespeicherte
  Einstellungen, Kontakte und Vokabulare bleiben unverändert gültig: Die
  Prüfregeln wurden mit der alten und der neuen Fassung gegen dieselben
  Eingaben verglichen.
- Bauwerkzeuge angehoben: Vite 7.3.8, electron-builder 26.18.1, Vitest
  4.1.12, ESLint 10.17.0, typescript-eslint 8.77.0. Für `tar` gilt eine
  feste Vorgabe (`overrides` in `package.json`), weil electron-builder
  noch die Reihe 7 mit bekannten Lücken anfordert.

- Sieben gemeldete Schwachstellen in Werkzeugen der Bauumgebung behoben
  (`brace-expansion`, `fast-uri`, `js-yaml`, `nanoid`, `postcss`, `tar`,
  `undici`), alle über Aktualisierungen innerhalb der bestehenden
  Versionsbereiche, kein einziger Sprung auf eine neue Hauptversion.
  Betroffen war ausschließlich der Werkzeugkasten: die Pakete stammen von
  `vite` und `electron-builder`, und das ausgelieferte Programm enthält
  keines davon (die Paketierung nimmt ausschließlich das gebaute
  Verzeichnis auf, keine `node_modules`; eine gezielte Suche im gebauten
  Programm findet keinen der sieben). Für Anwender bestand damit kein
  Risiko, für das Prüfgate der Bauumgebung schon.
- Dabei fiel eine Falle auf, die festgehalten gehört: `npm` hatte seine
  eigene Buchführung im Abhängigkeitsordner bereits auf die reparierten
  Versionen gesetzt, während auf der Festplatte weiterhin die alten
  Dateien lagen. `npm audit` prüft gegen die Buchführung und meldete
  deshalb Sauberkeit, die es nicht gab. Erst eine vollständige
  Neuinstallation aus der Sperrdatei hat den Ordner tatsächlich auf
  den gemeldeten Stand gebracht. Wer nur auf die Meldung schaut,
  verlässt sich auf eine Behauptung statt auf einen Beleg.

### Changed

- **Anbieter ist Lars Zimmermann persönlich.** Die
  Anbieterkennzeichnung in der App, das Impressum, die
  Datenschutzerklärung und das DSGVO-Beleg-Blatt nennen die neuen
  Angaben. Kontakt bleibt info@der-ki-auditor.de.

- Die Datenschutzerklärung nennt jetzt auch GitHub als Ersatzquelle für
  den einmaligen Modell-Download. Das Beleg-Blatt verweist nur noch auf
  Nachweise, die im Quellcode oder am Release liegen.

- **Mindestfassungen der Betriebssysteme:** macOS 13 (Ventura) oder
  neuer, vorgegeben durch die neue Electron-Fassung; bisher genügte
  macOS 12. Unter Windows bleibt es bei Windows 10 oder neuer. README und
  Testleitfaden nennen beides jetzt ausdrücklich.
- Zugriffe auf die Zwischenablage laufen über die asynchrone
  Schnittstelle, die Electron seit Version 44 vorschreibt. Eingefügt wird
  erst, wenn der Text vollständig in der Zwischenablage liegt. Der alte
  Inhalt kommt wie bisher nach rund einer Sekunde zurück, und eine eigene
  Kopie aus der Zwischenzeit bleibt unangetastet.
- Das Zusammenziehen von Wortdopplungen („das das" zu „das") hat einen
  eigenen Schalter und ist ab Werk aus. Bisher hing es am
  Füllwort-Filter und konnte richtige Sätze verändern, etwa „die Frau,
  die die Blumen kaufte".
- README: Die Angabe zur Tonverarbeitung im Arbeitsspeicher entspricht
  wieder dem Programm (Abschnitte von höchstens rund 25 Sekunden, der
  Puffer wird nach jedem Abschnitt aktiv genullt).

- Abschnitt 01 der Diktat-Ansicht wieder gegliedert: Die Schnellnotiz
  hatte einen zweiten Eingabeblock direkt unter den ersten gehängt, mit
  derselben Beschriftung wie dieser und einem langen Erklärungsabsatz
  dazwischen. Aus der aufgeräumten Abfolge war eine ungegliederte Kette
  geworden. Die Schnellnotiz steht jetzt unter einer eigenen Überschrift
  mit eigenem Feldnamen, wie das Fach-Wörterbuch auch, und der Erklärtext
  sitzt unter der Überschrift statt zwischen den Bedienelementen. Bei der
  Zielanwendung sind aus zwei nachgestellten Hinweisabsätzen einer
  geworden; die Erläuterung steht jetzt am Schalter selbst, wie bei den
  übrigen Schaltern.

### Fixed

- Ein Fehler bei der Textübergabe legte das Diktat lahm: Lehnte zum
  Beispiel das System den Zugriff auf die Zwischenablage ab, reagierte
  das Tastenkürzel bis zum Neustart nicht mehr. VoiceWall beendet den
  Ablauf jetzt in jedem Fall, meldet den Fehler im Overlay und im
  Hauptfenster und hält den Text dort zum Kopieren bereit. Auch nach
  einem Fehler beim Starten oder Beenden der Aufnahme nimmt das
  Tastenkürzel das nächste Diktat an. Scheitert der Kopieren-Knopf des
  Overlays, erscheint dafür eine eigene Meldung. Das Log nennt Fehlerart
  und Programmstelle, nie den diktierten Text.

- Das Mikrofon konnte nach einem Abbruch noch anlaufen und offen bleiben:
  Vor der ersten Aufnahme lädt VoiceWall das Sprachmodell. Wer in dieser
  Zeit das Tastenkürzel ein zweites Mal drückte, den Bildschirm sperrte
  oder den Rechner in den Ruhezustand schickte, dessen Aufnahme begann
  nach dem Laden trotzdem. Dasselbe galt für die kurze Zeit, in der das
  Mikrofon geöffnet wird. Ein Stopp oder Abbruch gilt jetzt in jedem
  dieser Momente, auch beim Beenden der App. War beim zweiten Druck noch
  nichts aufgenommen, sagt das Overlay genau das; der nächste Druck
  startet normal.

- Sperrbildschirm und Ruhezustand beenden jetzt auch eine laufende
  Testaufnahme im Hauptfenster.

- Mehrfaches schnelles Drücken des Tastenkürzels konnte das Sprachmodell
  doppelt laden oder den laufenden Ladevorgang abbrechen. Das Modell wird
  jetzt nur einmal geladen. Stürzt die Spracherkennung beim Laden ab oder
  wird sie dabei beendet, bleibt der Start nicht mehr hängen.

- Ließ sich die Aufnahme nach dem Öffnen des Mikrofons nicht einrichten,
  blieb das Mikrofon offen. Es wird jetzt auch in diesem Fall geschlossen.

- Kam eine Schnellnotiz nicht zustande, etwa weil das Sprachmodell
  fehlte, wurde das nächste normale Diktat als Notiz gespeichert und
  nicht eingefügt.

- Das fertige Mac-Paket trug bisher nur die Signatur der
  Electron-Vorlage, die Prüfung mit `codesign --verify` schlug fehl. Der
  Release-Workflow signiert die App jetzt ad hoc, entpackt das fertige
  Archiv noch einmal und bricht ab, wenn die Signatur dort ungültig ist.
  Die README beschreibt das Paket und die Freigabe beim ersten Start,
  auch für macOS 15 und neuer.

- Beim Diktieren konnten Wörter verloren gehen, wenn nach einer
  Sprechpause sofort weitergesprochen wurde oder ein Abschnitt die
  Höchstlänge von 25 Sekunden erreichte. Ton, der während der laufenden
  Verschriftung eintraf, wurde danach zusammen mit dem fertigen Abschnitt
  verworfen, ohne Meldung. Neuer Ton wartet jetzt, bis der Abschnitt
  abgeschlossen ist, und gehört dann zum nächsten. Dieselbe Reihenfolge
  gilt beim Beenden und beim Abbrechen einer Aufnahme. Der Ablauf liegt in
  einem eigenen Baustein und ist ohne Modell sowie mit dem echten Modell
  getestet.

- Auf langsamen Rechnern fehlte das Ende langer Diktate: VoiceWall
  wartete nach dem Stopp höchstens 30 Sekunden auf die Erkennung und
  übergab dann, was bis dahin fertig war, ohne Hinweis. Der Rest ging
  verloren oder landete im nächsten Diktat.
  - Gewartet wird jetzt, solange die Erkennung rechnet. Dauert es länger
    als fünf Sekunden, zeigt das Overlay es an. Das Tastenkürzel oder
    „Erkennung abbrechen“ im Symbolmenü beendet dann das Warten; was
    schon erkannt ist, lässt sich kopieren.
  - Stürzt die Erkennung ab oder steht sie zwei Minuten lang still, wird
    der erkannte Teil übergeben. Overlay und Hauptfenster melden, dass
    das Ende fehlt oder unterwegs ein Stück verloren ging.
  - Jeder Text gehört fest zu der Aufnahme, in der er gesprochen wurde.
    Ein verspäteter Rest kann nicht mehr in ein anderes Diktat geraten.
  - Sprachpausen werden deutlich sparsamer gesucht: in einem Faden statt
    in mehreren, und bei Rückstand nicht mehr nach jeder Zehntelsekunde
    Ton.

- Rede ohne Pause wurde nach 25 Sekunden mitten im Wort geteilt. Das Wort
  kam dann falsch, doppelt oder gar nicht an. Geteilt wird jetzt in einer
  kurzen Sprechpause. Gibt es keine, endet der Abschnitt nach einem
  vollständig erkannten Wort, und der nächste liest die Sekunde davor noch
  einmal; was dadurch doppelt wäre, entfällt.

- Begann ein Diktat nach langer Stille, konnte der Anfang des ersten
  Wortes fehlen, und der Tonpuffer wuchs unter Umständen über die
  Höchstlänge hinaus.

- Sauberere Tonaufbereitung: Bevor die Aufnahme auf die 16 Kilohertz der
  Spracherkennung umgerechnet wird, entfernt ein Tiefpass die hohen
  Anteile. Ohne ihn falteten sie sich bei üblichen 48-Kilohertz-Mikrofonen
  als Störung in den Sprachbereich.

- Sprachkommandos erkennen, wann das Wort nur ein Wort ist: Nach einem
  Artikel („der Punkt", „ein Komma") bleibt es im Text stehen und löst
  kein Satzzeichen aus.

- Der Befehl für die Zielanwendung wurde nur in einer von zwei
  Sprachstellungen erkannt. Deutsch stellt das Verb im Infinitivsatz
  hinten („… an Word senden"), im Befehlssatz aber vorne („Schicke das an
  Word"). Erkannt wurde nur die erste Form, und wer spricht, wählt fast
  immer die zweite. Damit ging die Funktion an der natürlichen
  Sprechweise vorbei. Beide Stellungen funktionieren jetzt, ebenso das
  geteilte Verb („Füge das in Excel ein"), bei dem der zweite Teil hinter
  dem Programmnamen steht. Die Absicherung bleibt streng: vor dem Befehl
  muss Text stehen, der Befehlssatz muss kurz sein, und ohne Präposition
  oder ohne bekannten Programmnamen löst nichts aus.

- Der Regressionstest des echten Aufnahmepfads war von der Maschinenlast
  abhängig: er belegte den PCM-Fluss ausschließlich über die
  Pegelanzeige in der Oberfläche und gab dafür 15 Sekunden, in denen
  zuvor noch die Engine startete (Modell laden, auf macOS Metal
  initialisieren). Einzeln lief er knapp durch, zusammen mit der übrigen
  Suite fiel er. Er prüft jetzt zuerst die eingetroffenen Pegelwerte
  selbst (unabhängig vom Rendern und vom Abklingen des Balkens) und
  danach zusätzlich die Anzeige. Bei der Messung kam außerdem heraus,
  dass das Testsignal des simulierten Mikrofons entgegen der bisherigen
  Annahme kein Dauerton ist, sondern pulsiert: zwischen den Tönen liegt
  der Pegel sekundenlang bei null. Der Test musste bis dahin zufällig ein
  Tonfenster treffen. Er zeichnet jetzt den Verlauf auf und fragt, ob die
  Anzeige jemals ausgeschlagen hat, statt den Momentanwert abzufragen.
  Damit misst er wieder das Produkt statt der Auslastung, und er ist
  nebenbei von gut 16 auf gut 3 Sekunden geschrumpft.
- Zwei E2E-Tests des Fach-Wörterbuchs geprüft und korrigiert: der eine
  kannte den inzwischen eigenständigen Schalter für Wortdopplungen noch
  nicht, der andere suchte die Fehlschreibung in der
  gesamten Datei statt nur im Text und schlug deshalb am
  Front-Matter-Beleg an, der die angewandte Regel korrekterweise nennt.

### Removed

- Dependabot-Konfiguration (`.github/dependabot.yml`) entfernt.
  Abhängigkeiten werden bewusst manuell gepflegt: jede Aktualisierung
  ist eine Entscheidung mit Lockfile-Prüfung, kein automatisch
  geöffneter Vorschlag. Sicherheitswarnungen von GitHub bleiben davon
  unberührt, sie hängen nicht an dieser Datei. Die Lieferketten-Aussage
  im README ist entsprechend angepasst.

### Changed

- README (deutsch und englisch) auf den tatsächlichen Funktionsstand
  gebracht: der Modelle-Reiter (Nachladen, Löschen, Prüfsummen, Sperre
  für aktives Modell und Sprachpausen-Erkennung) war bisher gar nicht
  beschrieben. Ergänzt wurden außerdem die Wiederherstellung der
  Zwischenablage samt Schutz vor Überschreiben eigener Kopien, der
  Abbruch bei Sperrbildschirm und Ruhezustand, die Live-Pegelanzeige,
  der frei änderbare Hotkey, der eigene Prozess für die Erkennung mit
  Neustart nach Absturz, die deterministische Dekodierung, die
  VAD-Schleuse gegen Halluzinationen bei Stille, Metal auf macOS, die
  Selbstheilung des Suchindex aus den Dateien sowie die vollständige
  Liste der Export-Varianten (Markdown mit und ohne Kopfdaten) inklusive der
  Zusage, dass ein Export nie eine vorhandene Datei überschreibt.

- Interne Planungs-Kürzel vollständig aus dem Repo entfernt: Kommentare,
  Testnamen und Konfigurationstexte verweisen nicht mehr auf
  Unterlagen, die nicht Teil dieses Repos sind. Der Inhalt der
  Kommentare bleibt unverändert, nur der Verweis fällt weg. Damit
  entfällt auch der bisherige README-Hinweis auf diese Kürzel.

### Added

- Ersetzungs-Beleg je Diktat: tatsächlich
  angewandte Wörterbuch-Ersetzungen werden im Front-Matter des
  Diktats vermerkt (Feld `ersetzungen`, Format
  `von -> zu (Nx)`) und in der Detailansicht des Registers angezeigt
  (zweisprachig). Bestandsdiktate ohne das Feld bleiben unverändert
  gültig; geloggt werden Ersetzungs-Inhalte weiterhin nie. Damit gilt
  "Beleg statt Behauptung" bis in die Textaufbereitung.

- Kopierfertiger Art.-30-Baustein im DSGVO-Beleg-Blatt
  (`rechtstexte/DSGVO-BELEG-BLATT.md`): ein ausfüllfertiger Eintrag
  für das Verzeichnis der Verarbeitungstätigkeiten (Zwecke,
  Betroffene, Datenkategorien, keine Empfänger, kein
  Drittlandtransfer, Löschfristen, TOMs) mit ehrlicher Abgrenzung,
  dass die Weiterverwendung der Texte eine eigene
  Verarbeitungstätigkeit ist.

- Rückfallquelle für den Modell-Download: alle vier
  Modelldateien sind zusätzlich Byte-identisch als Release-Assets im
  VoiceWall-Repo gespiegelt (Release `modelle-v1`). Scheitert die
  Primärquelle (huggingface.co) mit Netz-, HTTP-, Größen- oder
  Prüfsummen-Fehler, versucht die App den Mirror; bei lokalem
  io-Fehler wird sofort abgebrochen. Jede Quelle wird gegen dieselben
  fest einkompilierten SHA-256-Konstanten verifiziert; ein
  Quellenwechsel landet als Warnung im Betriebslog (nur Host und
  Fehlerart, nie die volle URL). Katalog und Manifest tragen die
  Mirror-URLs testgesichert synchron; NOTICE,
  THIRD_PARTY_LICENSES.md und der Netzwerk-Selbsttest (DE/EN) nennen
  den Mirror ausdrücklich.

- README-Abschnitt "Ehrliche Schwächen" (deutsch und englisch): nur
  Desktop, ein prüfsummen-verifizierter Netzmoment beim
  Modell-Download, Abhängigkeit vom einen deutschen Finetune, kein
  Meeting-/Diarisierungs-Werkzeug. Gehört zum Grundsatz "Beleg statt
  Behauptung".

- fp16-Selbst-Hash-Quercheck erledigt: die vollständig geladene
  1,6-GB-Datei wurde am 10.07.2026 unabhängig mit `shasum -a 256`
  gehasht, Ergebnis identisch mit der Katalog-Konstante und dem erneut
  abgefragten Hugging-Face-LFS-OID. Kommentar in `model-catalog.ts`
  aktualisiert (keine Änderung an der Prüfsumme selbst).

- Deinstallation per Doppelklick:
  `install/uninstall.command` (macOS) und `install\uninstall.cmd`
  (Windows, prozess-scoped ExecutionPolicy Bypass), analog zu den
  Setup-Wrappern. Firmendaten bleiben wie immer erhalten.

- Drift-Gate für die Install-Checksummen: der neue
  Unit-Test tests/unit/install-checksums.test.ts erzwingt, dass
  `install/lib/checksums.json` exakt die Modelle aus
  `resources/model-manifest.json` mit identischen SHA-256-Werten
  listet (beidseitig, keine verwaisten Einträge).

- Modelle-Reiter in der Verwaltung: alle vier
  Katalog-Modelle (Deutsch Q5_0, Deutsch fp16, Englisch/mehrsprachig,
  Silero-VAD) mit Zweck, Größe, Status (vorhanden und verifiziert /
  fehlt) und gekürzter SHA-256 (voller Wert im title-Attribut).
  Fehlende Modelle lassen sich einzeln nachladen (seriell, bestehender
  Fortschritts-Mechanismus, Verifikation gegen die fest hinterlegte
  Prüfsumme); vorhandene, nicht benötigte Modelle lassen sich nach
  Bestätigungsdialog löschen (Warnung: wird bei Bedarf erneut geladen).
  Das Modell der aktiven Firmensprache und das VAD-Modell sind mit
  erklärender Meldung gesperrt. Neue, zod-validierte IPC-Kanäle
  `model:details`, `model:download`, `model:delete`; E2E in
  tests/e2e/modelle.spec.ts.

- Toast-System für sofort sichtbare Meldungen:
  Fehler (aria-live assertive, 8 s) und wichtige Erfolge (polite, 4 s)
  erscheinen als Papier-Karte unten rechts, unabhängig von Ansicht und
  Scroll-Position; manuell per Tastatur schließbar, maximal 3
  gestapelt, zweisprachig. Verdrahtet für den zentralen Fehlerkanal
  (Diktat-Flow, Engine, Modell-Download, Mikrofon), die
  DiktatView-Aktionen, Wörterbuch speichern, Export (Einzel, Stapel,
  verschlüsselt), Firmen-/Sprachwechsel und den Modelle-Reiter. Die
  Inline-Anzeigen bleiben als Detail-Ort erhalten. E2E in
  tests/e2e/toast.spec.ts.

- Sprachkommando-Aliasse: deutsch "Absatz" (allein)
  und "Zeilenumbruch", englisch "paragraph". Die UI-Erklärung nennt
  die vollständige Kommandoliste und erklärt ehrlich, dass Whisper ein
  gesprochenes "Punkt" manchmal selbst in ein Satzzeichen umwandelt
  (dann greift die Regel nicht und das Ergebnis stimmt trotzdem). Der
  Schalter bleibt Opt-in.

- Wörterbuch-Bereich: sichtbare "Noch nicht gespeichert"-Warnung bei
  ungespeicherten Einträgen, sofort sichtbare Speicher-Bestätigung
  (Toast) und ein ehrlicher Erwartungs-Hinweis (Begriffe machen
  seltene Namen wahrscheinlicher, garantieren sie nicht; hartnäckige
  Fehlerkennungen über die Ersetzungsliste lösen, Beispiel "blaut" ->
  "Plaud"). Neuer deterministischer Prompt-Beweis: der Test-IPC-Kanal
  `dev:get-last-context` (nur Dev/Test) liest den zuletzt an den
  Whisper-Worker gesendeten Kontext; E2E in
  tests/e2e/vokabular-persistenz.spec.ts (Speichern, Ansichtswechsel,
  App-Neustart, Prompt-Inhalt). Befund: die Persistenz- und
  Prompt-Kette war technisch intakt, die Lücke war Sichtbarkeit und
  Erwartung.

### Fixed

- Install-Audit des Selbst-Installations-Wegs (sieben Funde): Die
  Setup-Skripte nennen bei fehlendem Node 26 jetzt
  die exakte Bezugsquelle (nodejs.org/en/download, ausdrücklich
  Version 26 "Current" wählen, nicht die vorausgewählte LTS; macOS
  alternativ `brew install node`) statt eines zirkulären Verweises auf
  den Vendor-Weg; README und Testleitfaden nennen die Voraussetzung
  vor Schritt 1 und trennen Selbst-Installation (online) sauber vom
  Vor-Ort-Vendor-Weg (offline). `npm audit` bricht die Installation
  nicht mehr nach erfolgreichem Build ab, sondern warnt deutlich
  (Log plus Schluss-Zusammenfassung); in der CI bleibt audit ein
  hartes Gate. Der python3-Aufruf in Schritt 8 der setup.sh ist
  geguardet (Macs ohne Xcode CLT: Stub mit Exit ungleich 0 hätte das
  Skript nach dem App-Start abrupt beendet), die
  Vendor-Verifikationspfade prüfen python3 vorab, der Preflight prüft
  shasum. `install/lib/checksums.json` enthält jetzt auch das vierte
  Modell (`ggml-large-v3-turbo-q5_0.bin`, EN); ein gevendortes
  EN-Modell wurde bisher stillschweigend ignoriert. Der
  Windows-Rebuild-Hash bezieht `electron.vite.config.ts` ein (wie
  macOS). Das README warnt ehrlich vor dem ZIP-Download-Weg auf macOS
  (Gatekeeper blockiert `.command`; git clone empfohlen).

- Sprachkommandos erzeugen keinen Interpunktions-Müll mehr, wenn
  Whisper um das Kommandowort selbst Satzzeichen setzt
  (Praxistest-Repro): "Das ist ein Test, Punkt." wird jetzt
  "Das ist ein Test." (bisher "Das ist ein Test,."); ", Komma" wird
  ","; "Neuer Absatz." mitten im Text hinterlässt keinen Rest-Punkt;
  "Hallo Absatz und weiter" erzeugt jetzt einen Absatz. 21 neue
  Unit-Fälle inklusive der vier Repro-Fälle und der EN-Pendants.

## [1.0.0-rc.2] - 2026-07-04

Zweiter Release-Kandidat: VoiceWall ist vollständig zweisprachig
(Deutsch/Englisch, Oberfläche UND alle Main-Prozess-Meldungen), die
Diktatsprache Englisch ist pro Firma wählbar, Fach-Wörterbuch und
regelbasierte Textaufbereitung sind enthalten. Zusätzlich alle vier
Pflicht-Fixes aus dem internen Review (u. a. zentral serialisierte
Konfig-Schreibzugriffe, korrekte Footer-Version).

### Added

- Alle Main-Prozess-Texte zweisprachig:
  Result-Fehlermeldungen aller IPC-Handler (Diktat-Flow, Firmen,
  Register, Export, Verschlüsselung, Wörterbuch, Modelle, Freigaben),
  engineHinweis-Statusmeldungen, Overlay-Zustellmeldungen
  ("Text eingefügt ..."), Tray-Menü, Modell-Anzeigenamen, die
  PDF-Vorlage (Beschriftungen und Fußzeile folgen der UI-Sprache zum
  Exportzeitpunkt) und der Fehlertext des Capture-Fensters stehen im
  neuen Katalog-Bereich `main` (`src/shared/i18n/de.ts`/`en.ts`,
  gleiche Typ-Erzwingung wie bei der Oberfläche). Der Main-Prozess hält die aktive
  UI-Sprache zentral in `src/main/i18n.ts` (`setUiLanguage()` beim
  Start aus der Konfiguration und im `config:set-ui-language`-Handler;
  `texte()` liefert den aktiven Katalog, keine verstreuten
  Konfig-Reads pro Meldung). Der Whisper-Worker erhält die UI-Sprache
  mit `init` und `set-context` und übersetzt seine wenigen
  nutzersichtbaren Fehlertexte selbst. Logs bleiben bewusst DEUTSCH
  (interne Betriebssprache). Neue Beweise: EN-Smoke-Unit-Tests
  für Main-Meldungen (tests/unit/main-i18n.test.ts) und ein
  E2E-Durchstich "UI auf Englisch + Diktatfehler-Pfad zeigt englische
  Accessibility-Meldung" (tests/e2e/ui-language.spec.ts).

- Zweisprachige Oberfläche Deutsch/Englisch. Eigene, typisierte
  Text-Kataloge in `src/shared/i18n/` ohne
  neue Abhängigkeit: `de.ts` ist die Quelle der Wahrheit, der Typ
  `Uebersetzung = typeof de` erzwingt die Vollständigkeit von `en.ts`
  beim Kompilieren (Laufzeit-Doppelnetz in tests/unit/i18n.test.ts,
  inklusive "kein EN-Wert leer" und "EN != DE außer dokumentierter
  Allowlist"). Die UI-Sprache liegt global in der config.json
  (`uiSprache`, Default Deutsch, zod mit catch) und ist unabhängig von
  der Diktatsprache der Firmen; gesetzt über den neuen IPC-Kanal
  `config:set-ui-language`. Der First-Run-Wizard beginnt mit einem
  echten Schritt 0 "Sprache / Language" (zweisprachig beschriftet,
  wirkt sofort und schlägt die Diktatsprache entsprechend vor,
  überschreibbar); in der Verwaltung wechselt ein Umschalter in der
  Kopfzeile die Sprache live ohne Reload und persistiert sie. Das
  Diktat-Overlay zeigt seine Texte ("Ich höre zu ..." / "I am
  listening ...") in der UI-Sprache (Sprache reist im
  Overlay-Zustands-Payload mit). Datums- und Zahlformate folgen der
  UI-Sprache (Intl, de-DE/en-GB; deutsche Anzeige unverändert).
  Rechtstexte (Anbieterkennzeichnung, rechtstexte/) bleiben bewusst
  deutsch (deutsches Recht); die englische Oberfläche trägt darüber
  eine kurze Einordnungszeile. Meldungen aus dem Main-Prozess
  (Fehlertexte, Engine-Hinweise, Tray) bleiben in diesem Stand deutsch
  (der Eintrag darüber zieht sie nach). Neue E2E-Beweise:
  Wizard-Schritt 0 mit Live-Umschaltung,
  Verwaltungs-Umschalter mit Persistenz über einen Neustart.

- Diktatsprache Englisch als wählbare Sprache pro Firma (die
  Oberfläche bleibt deutsch). Neue Firmen wählen
  im Wizard-Schritt "Sprache" zwischen Deutsch (empfohlen, Standard,
  DE-optimiertes Finetune-Modell) und Englisch (originales
  multilinguales large-v3-turbo, Q5_0, MIT, aus ggerganov/whisper.cpp;
  zusätzlicher einmaliger Download von ca. 574 MB, SHA-256 selbst
  berechnet und identisch mit dem Hugging-Face-LFS-OID). Kein
  Auto-Download: geladen werden nur die
  Modelle der aktiven Sprache plus VAD. Die Sprache der aktiven Firma
  bestimmt Modell und language-Parameter der Transkription
  (Sprachwechsel = geordneter Engine-Neustart mit deutscher
  Statusmeldung); sie ist in der Verwaltung sichtbar und nachträglich
  über ein Auswahlfeld änderbar (Hinweis auf den ggf. nötigen
  Modell-Download). Füllwörter-Filter und Sprachkommandos folgen der
  Firmensprache (englisch: "uh/um/erm" bzw. "period", "comma",
  "new line", "new paragraph", gleiche Opt-in-Logik); Front-Matter
  `sprache` und Modellkennung tragen die echten Werte. Neues englisches
  Test-WAV (tests/fixtures/testdiktat-en.wav), Integrations- und
  E2E-Beweise inklusive Sprachwechsel über die UI.

- Fach-Wörterbuch pro Firma und regelbasierte lokale
  Textaufbereitung (rein deterministische String-Verarbeitung, kein
  Modell, kein externer Aufruf). Neue Datei
  `.voicewall/vokabular.json` je Firma (zod-validiert, atomar
  geschrieben): bis zu 200 Begriffe werden Whisper als Initial-Prompt
  mitgegeben (kommaseparierte Liste, hart auf 600 Zeichen gekappt;
  der Anti-Halluzinations-Pfad bleibt unberührt,
  Stille erzeugt auch mit Prompt keinen Text), und bis zu 200
  Ersetzungsregeln korrigieren häufige Fehltranskriptionen
  deterministisch (nur ganze Wörter, Unicode-korrekte Wortgrenzen mit
  Umlauten, case-sensitiv, längste zuerst, Literalbehandlung).
  Aufbereitungs-Pipeline
  (`src/shared/textaufbereitung.ts`): Interpunktions-Nachschärfung
  (immer an, konservativ), Füllwörter-Filter (Schalter, Standard an)
  und Sprachkommandos ("Punkt", "neue Zeile", ...; Schalter, Standard
  aus); die Schalter liegen global in der Konfiguration. Editor für
  Begriffe und
  Ersetzungen im Bereich Diktat; neue IPC-Kanäle `vocab:get`,
  `vocab:save`, `config:set-aufbereitung`. Die Wortzahl im
  Front-Matter zählt den finalen Text. Die AI-Act-Einordnung wurde um
  die Aufbereitung ergänzt (Carveout "unterstützende Funktion für die
  Standardbearbeitung").

### Fixed

- Lost-Update-Muster in den Konfig-Handlern (Pflicht-Fix aus dem
  internen Review): `setAufbereitung`,
  `setClipboardRestore`, Hotkey- und Modellwahl-Schreiber sowie die
  CompanyManager-Schreiber (Firmenliste, aktive Firma, Auto-Speichern)
  schrieben teils einen veralteten in-memory-Gesamtstand zurück und
  konnten damit fremde Änderungen überschreiben (dasselbe Muster, das
  bei `setUiSprache` real frisch angelegte Firmen entfernt
  hätte). Jetzt läuft JEDER globale Konfig-Schreibzugriff über EINE
  zentrale, serialisierte Lesen-Ändern-Schreiben-Funktion
  (`src/main/config/config-writer.ts`, Promise-Kette; FlowController
  und CompanyManager teilen sich dieselbe Instanz). Deterministischer
  Regressionstest nach dem Muster des bestehenden Lost-Update-Tests:
  tests/unit/config-writer.test.ts.

- Prüfstempel-Footer zeigte im Dev-Modus die Electron-Version
  ("43.0.0") statt der App-Version: `app.getVersion()` liefert im
  ungepackten Zustand die Electron-Version. Die App-Version wird jetzt
  zur Buildzeit aus package.json eingebettet (`__APP_VERSION__` per
  electron-vite define, `src/main/app-version.ts`) und in SystemInfo,
  Beleg-Ansicht, `erstelltMit` neuer Firmen-Konfigs und dem
  Ready-Marker verwendet; im gepackten Build unverändert korrekt.
  Beleg: Unit-Test (main-i18n.test.ts) plus E2E-Footer-Assertion.

- `document.documentElement.lang` folgt jetzt dynamisch der
  UI-Sprache (Hauptfenster und Overlay): Screenreader wählen damit die
  korrekte Aussprache (Barrierefreiheits-Pflichtfix aus dem internen
  Review).

- Der Fehlertext des Capture-Fensters (Mikrofonzugriff) läuft über den
  Katalog-Kanal: das Capture-Fenster sendet nur noch das technische
  Detail, die nutzersichtbare Meldung baut der Main-Prozess in der
  UI-Sprache.

## [1.0.0-rc.1] - 2026-07-03

Erster Release-Kandidat: alle Funktionsmeilensteine umgesetzt,
alle automatisierten Gates grün (Typprüfung, Lint, Format, Unit-Tests,
Build, E2E, npm audit, SBOM, Supply-Chain- und Rechtsverweis-Gate).

### Added

- Vertriebsreife, Rechtstexte und Release-Vorbereitung. Neues
  Verzeichnis `rechtstexte/` mit Impressum (§ 5 DDG, § 7 DDG in
  Verbindung mit der VO (EU) 2022/2065, E-Mail von der Live-Quelle
  der-ki-auditor.de/impressum übernommen), kurzer und beweisbar wahrer
  Datenschutzerklärung (keine Übermittlung mangels Server, § 25 TDDDG
  nicht einschlägig, Hugging-Face-Download transparent inklusive
  IP-Empfänger-Hinweis), Widerrufsbelehrung für den
  49-Euro-Vor-Ort-Dienst mit ehrlicher Differenzierung (Fernabsatz
  § 312c, außerhalb von Geschäftsräumen § 312b, Widerrufsbutton § 356a
  BGB nur bei Vertragsschluss über eine Online-Benutzeroberfläche,
  vorzeitiges Erlöschen § 356 Abs. 5 Nr. 2 BGB, Wertersatz § 357a
  Abs. 2 BGB; alle Fundstellen am 03.07.2026 gegen
  gesetze-im-internet.de geprüft), Muster-Widerrufsformular (Anlage 2
  EGBGB), kundenfertigem DSGVO-Beleg-Blatt (kein AVV, kein
  Drittlandtransfer, sechs nachprüfbare Nachweise, ehrliche
  Restdimensionen) und AI-Act-Einordnung mit dem wörtlichen
  Art.-50-Abs.-2-Carveout der VO (EU) 2024/1689 in Deutsch und
  Englisch (EUR-Lex/Amt für Veröffentlichungen, CELEX 32024R1689).
  In der App: Abschnitt „Über VoiceWall (Anbieterkennzeichnung)“ in
  der Beleg-Ansicht, vollständig lokal gerendert
  (`src/shared/impressum.ts`), plus Knopf zur statischen
  Impressums-Quelle (zweite dokumentierte openExternal-Ausnahme);
  E2E-Beleg in `tests/e2e/manage.spec.ts`. Das CI-Rechtsverweis-Gate
  deckt `rechtstexte/` mit ab (Verstoß-Beweis geführt).
  Signing-Kostenentscheidung intern aufbereitet, Abnahme-Checkliste zu
  einer
  konsolidierten 1.0.0-Checkliste erweitert, README auf den Ist-Stand
  neu geschrieben, NOTICE und THIRD_PARTY_LICENSES.md vervollständigt
  (whisper.cpp, @fugood/whisper.node samt sechs Plattform-Binaries,
  OpenAI-Whisper-Architektur, primeline-Modell mit
  cstr-Änderungshinweis und vollem Apache-2.0-Text, Silero VAD v5.1.2
  gepinnt, React, zod, Electron/Chromium-Hinweis), SECURITY.md-Kontakt
  auf das Impressum abgestimmt. Release-Artefakte unter `release/`
  (CycloneDX-SBOM und Checksummen-Datei mit Modell-Hashes,
  Plattform-Binary-Hashes und Commit-Bezug).

- Export-, Such- und Backup-Ausbau. PDF-Export
  über `webContents.printToPDF()` in einem versteckten, sandboxed
  BrowserWindow: lokale Druckvorlage (CSP `default-src 'none'`, Body strikt
  als Text, Prüfdokument-Layout DIN A4 mit Fußzeile „Erstellt mit VoiceWall,
  100 % lokal“), echte Umlaute per Text-Extraktion im E2E-Test bewiesen
  (pdf-parse nur als gepinnte Test-devDependency). Stapel-Export im
  Register (Mehrfachauswahl per Checkbox oder alle gefilterten, MD/TXT/PDF):
  mehrere Dateien landen in einem atomar erzeugten Unterordner
  `Exporte/<datum>-stapel/` statt ZIP, Fortschritt als
  IPC-Progress mit aria-live. Volltextsuche über die Markdown-Bodies
  (Umschalter „Auch im Volltext suchen“): sequenzieller Streaming-Scan,
  Suchbegriff strikt als Literal, Treffer mit Kontext-Snippet, kombiniert
  mit allen Filtern; bewusst ohne Cache nach Messung mit 1000
  Fixture-Diktaten. Tag-Batch-Rename („Tags verwalten“): firmenweit
  inklusive Papierkorb, atomare Datei-Updates, Abschluss per atomarem
  Manifest-Rebuild aus dem Dateizustand, Fehlerstrategie „weiterlaufen und
  sammeln“. Backup-Härtung: Beleg-Ansicht-Abschnitt „Backup und
  Verschlüsselung“ mit Klartext-/Art.-9-Warnung und
  FileVault-/BitLocker-Anleitung (auch als docs/BACKUP-HINWEISE.md);
  verschlüsselter Einzel-Export als `.vwenc` (AES-256-GCM, scrypt,
  ausschließlich Node-Bordmittel, Passwort mindestens 12 Zeichen mit
  Wiederholung, wird nie gespeichert) plus „Datei entschlüsseln“ in der
  App.

- Verwaltungs-UI. Ansichts-Container ohne Router-Paket
  mit vier Ansichten (Diktat, Register, Papierkorb, Beleg) und
  prominentem Firmen-Umschalter. Register als sortierbares
  Aktenverzeichnis (Datum/Titel/Wortzahl) mit Manifest-Schnellsuche und
  Filtern (Zeitraum, Tags-Mehrfachauswahl, Quelle), Tags mit
  Autocomplete aus `tags.json`, Detailansicht mit Volltext strikt als
  Textknoten (Stored-XSS-Beweis per E2E), Bearbeiten mit atomarem
  Schreiben und `geaendert`/`version`-Nachführung, manuelle Notiz
  (Quelle `manuell`), MD/TXT-Export nach `Exporte/` mit „Im Finder
  zeigen“ (Containment auch für Reveal), Soft-Delete/Papierkorb
  mit Wiederherstellen und endgültigem Löschen, Beleg-Ansicht („0
  externe Verbindungen“, Modellversionen mit SHA-256 und Pfad,
  eingebetteter Netzwerk-Selbsttest, Konsent-Zeitstempel, App-Version,
  Log-Pfad). Genau eine sichtbare H1 je Ansicht, Fokus wandert beim
  Ansichtswechsel auf die H2. PDF/Volltext/Tag-Batch-Rename bewusst in
  den Folgeausbau verschoben (siehe Eintrag darüber).

- Installer, Packaging und First-Run-Wizard. Packaging als reiner
  `--dir`-Build via electron-builder (`electron-builder.yml`: Bundle-ID
  `de.der-ki-auditor.voicewall`, deutscher NSMicrophoneUsageDescription-Text,
  `electronDist` aus node_modules ohne Netz-Nachladen, `identity: null`;
  Signierung macht das Setup-Skript); programmatisch
  erzeugtes App-Icon ohne Binaerdatei im Repo
  (`scripts/generate-icon.mjs`).
  Bootstrap-Skripte `install/voicewall-setup.sh|.command|.ps1|.cmd`
  mit acht idempotenten Schritten (Preflight,
  portable Node aus Vendor, .npmrc-Haertung, `npm ci --offline` gegen
  Vendor-Cache, Packaging plus Ad-hoc-Codesign mit Bundle-ID-Verifikation
  und TCC-Re-Grant-Hinweis, npm audit/SBOM, App-Start mit
  Ready-Marker-Poll statt Port/Sleep, First-Run-Erkennung), Log nach
  `~/.voicewall/logs/install-<ISO>.log`; Deinstallation entfernt nur
  VoiceWall-Eigenes und laesst Firmendaten IMMER stehen.
  `scripts/prepare-vendor.mjs` bereitet den Offline-Vendor-Stand je
  Zielplattform vor (Node-Tarball gegen offizielle SHASUMS256.txt,
  npm-Cache inkl. Cross-Plattform-Whisper-Subpaket, Modelle verifiziert);
  Ablauf intern dokumentiert.
  First-Run-Wizard als echte App-Shell (ersetzt die frühere Test-UI):
  Willkommen mit informierter Einwilligung und AI-Act-Transparenzhinweis,
  Firmendaten mit Live-Ordnernamen-Vorschau (editierbar) und
  RFC-lax-E-Mail-Validierung, Speicherort mit Sync-Erkennung und
  Empfehlung "lokal mit Desktop-Verknuepfung", Sprache (Deutsch fest),
  Modellwahl mit Hardware-Empfehlung (Q5_0 Standard, fp16 ab 16 GB/6
  Kernen) und einmaligem, pruefsummen-verifiziertem Download samt
  Fortschritt, Hotkey mit Livetest ohne Persistenz und
  Tastatur-Recorder, macOS-Bedienungshilfen-Schritt (nicht blockierend),
  Zusammenfassung mit atomarer Anlage, Erfolgsseite mit Kurzanleitung und
  eingebettetem Netzwerk-Selbsttest. Uebergangs-Hauptansicht (Diktat-Status,
  Firmen, letzte Diktate, Funktionsbeleg); Wizard aus der Verwaltung erneut
  aufrufbar ("Neue Firma einrichten", nur Firmen-Schritte).
  Design-System "Pruefdokument" (Papier-/Elfenbein-Grund, fast-schwarze
  Tinte, Siegel-Gruen als einziger Akzent, lokale Serifen-Systemfonts,
  Formular-Linien, Pruefstempel-Footer mit Version/Modell-Pruefsumme;
  Kontrast-Nachweis AA in styles.css).
  Neue IPCs: `system:info` (Hardware/Version), `wizard:test-hotkey`,
  `config:set-model-choice`; Firmen-Anlage traegt jetzt optionale
  Firmendaten (Ansprechpartner, E-Mail, Standort, Hinweis), editierten
  Ordnernamen und Modellwahl. fp16-Modell im Katalog/Manifest ergaenzt.
  CI: Skript-Syntax-Gate (bash -n, PowerShell-Parser) und macOS-Packaging-
  Job mit Bundle-Asserts (Info.plist-Keys, Ad-hoc-Signatur, App-Start).

- Ordner-als-Datenbank. Firmenordner-Anlage atomar (Temp-Ordner plus
  Rename) und idempotent mit fester Struktur (`.voicewall/` mit
  manifest.json/config.json/tags.json/.schema-version, `Diktate/YYYY/MM/`,
  `Exporte/`, `Papierkorb/`, POSIX 0700; fremde Ordner werden nie
  beschrieben, Kollisionsvorschlag statt Ueberschreiben), Transkripte als
  Markdown mit YAML-Front-Matter (eigener injektionssicherer Serializer/
  Parser fuer das flache Schema; Dateinamen
  `YYYY-MM-DD_HHMMSS_<slug>.md` mit id-Suffix bei Kollision), CRUD mit
  atomarem Schreiben und Containment-Pruefung nach `path.resolve` auch beim
  LESEN (manipulierte Manifest-/Konfig-Pfade werden abgewiesen),
  selbstheilendes Manifest (inkrementelle Updates, `rebuildManifest()` per
  Front-Matter-Scan, NFC-normalisierte Pfadvergleiche) mit
  In-Memory-Schnellsuche (Titel/Tags/Vorschau/Zeitraum/Quelle) und
  tags.json-Pflege, zweistufige Konfiguration (firmenbezogen 0600 plus
  globale firmen[]/aktiveFirma/diktatAutoSpeichern mit Pfad-Validierung
  beim Laden), echte Migrationsroutine (backup-erst nach
  `.voicewall/backups/`, Migration auf Kopie, Validierung, Swap, Rollback,
  idempotent), Sync-Fallen-Erkennung
  (iCloud-Desktop-Redirect via realpath, OneDrive-Muster plus
  Env-Praefix, Dropbox, Google Drive) mit lokaler
  Alternativ-Strategie `~/VoiceWall/` plus Desktop-Verknuepfung
  (Symlink/Junction), Mehr-Firmen-Verwaltung mit
  physischer Trennung, IPC/Preload-Bruecke (zod-validiert) und minimaler
  Test-UI, Diktat-Flow-Anbindung (Auto-Speichern in der aktiven Firma,
  Default AN sobald eine Firma existiert), Mehrbenutzer-/
  Fast-User-Switching-Klaerung.

- Sicherheits- und Datenschutz-Fundament. Firmenname-Sanitisierung mit
  7-Stufen-Pipeline und Containment nach `path.resolve`
  (`src/main/storage/sanitize.ts`, 50 Angriffsklassen-Tests, inkl. NFD-/
  Case-Kollisionserkennung fuer macOS/Windows), Desktop-Aufloesung mit
  Windows-Known-Folder-Registry-Lookup (`src/main/storage/paths.ts`),
  gehaerteter Logger (JSON-Lines, zentrale Redaction mit Allowlist plus
  Verbotsliste, Rotation 5 x 1 MB, Rechte 0600/0700, getrennte
  Betriebs-/Setup-Streams), Allowlist-Schleuse fuer native whisper.cpp-Logs
  (Transkript-tragende Zeilen bleiben RAM-only, nie persistiert),
  Supply-Chain-Gate `scripts/verify-checksums.mjs` (SHA-256 aller sechs
  Plattform-Binaries, Versions-Drift, binding.gyp-Scan) und
  Rechtsverweis-Gate `scripts/check-legal-references.mjs` in der CI,
  Dependabot-Konfiguration, auditierbares `resources/model-manifest.json`
  (testgesichert synchron zum Katalog), zentraler Permission-Handler (nur
  Mikrofon fuer die eigene Origin, alles andere abgelehnt), dokumentierte
  CSP je Fenster (media-src nur im Capture-Fenster), IPC-Haertung (zod an
  jeder Eingangsgrenze, nie rohe Fehler an den Renderer),
  Netzwerk-Isolations-E2E-Beweis (null nicht-lokale Requests im kompletten
  Diktat-Flow) und Kunden-Selbsttest-Anleitung
  `docs/NETZWERK-SELBSTTEST.md`.

- Systemweites Diktat. Globaler Hotkey (Toggle, Standard
  `CommandOrControl+Shift+D`, konfigurierbar und persistiert, Konflikt-Handling),
  Tray-Icon mit Aufnahme-Indikator, fokus-neutrales Overlay ("Ich hoere zu"),
  Auto-Paste-Adapter (macOS osascript, Windows PowerShell SendKeys, beide
  ausschliesslich `execFile` mit statischen Argumenten), Clipboard-Sequenz als
  Datenschutzmassnahme (sichern, einfuegen, race-sicher wiederherstellen),
  macOS-Bedienungshilfen-Check mit Deep-Link-Anleitung, Kopieren-Knopf als
  Resilienz-Primaerpfad (Text geht nie verloren), App laeuft nach dem
  Onboarding ohne Fenster im Tray weiter, Aufnahme-Abbruch bei
  Sperrbildschirm/Suspend. Push-to-talk fuer v1 gestrichen (technisch
  unmoeglich mit globalShortcut, intern dokumentiert).

- STT-Kern. Audio-Aufnahme in einem eigenen, unsichtbaren
  Capture-Fenster (getUserMedia, 16 kHz mono, RAM-only, kein
  Datei-Artefakt), informierte Mikrofon-Einwilligung mit Zeitstempel
  und AI-Act-Transparenzhinweis, Whisper-Engine als utilityProcess mit
  dem deutschen Modell whisper-large-v3-turbo-german (Q5_0),
  VAD-gestuetzte Segmentierung (Silero v5.1.2) mit Sliding-Window,
  pruefsummen-verifizierter Modell-Download (SHA-256 aus dem Katalog,
  Quercheck gegen den Hugging-Face-LFS-OID) und
  Test-Oberflaeche fuer den Diktat-Flow.

- Architektur-Spike (Projektbrecher empirisch geklaert):
  `@fugood/whisper.node` ist ein echtes
  N-API-Addon (ABI-stabil, kein nan), laedt und transkribiert im
  `utilityProcess`; der Binary-Bezug funktioniert
  unter npm-Skript-Restriktionen ueber optionale Plattform-Subpakete,
  Offline-Vendoring je Zielplattform als Pflichtweg festgelegt;
  TCC-Befund: Ad-hoc-Signatur bindet Freigaben an den cdhash, jeder
  Rebuild bricht erteilte Grants (Grundlage der
  Developer-ID-Empfehlung).

- Vollständig gehärtetes, compilerfreies Electron-Projektgerüst
  (Electron, electron-vite, TypeScript strict, ESLint-Modulgrenzen, Vitest,
  Playwright for Electron, CI-Pipeline, SBOM, Sicherheits-Defaults,
  Single-Instance-Lock, deaktiviertes Crash-Reporting).
