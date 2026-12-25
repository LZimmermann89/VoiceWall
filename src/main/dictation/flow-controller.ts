/**
 * FlowController des systemweiten Diktats.
 *
 * Verdrahtet den kompletten Pfad: globaler Hotkey (Toggle) -> Aufnahme
 * (Overlay "Ich hoere zu", Tray-Indikator) -> Hotkey -> VAD/Whisper-Flush ->
 * minimale Nachbearbeitung (trim/join) -> Clipboard-Sequenz ->
 * Accessibility-Check -> Auto-Paste -> Wiederherstellung der Zwischenablage.
 *
 * Grundsaetze:
 * - Der Fokus der Fremd-App wird nie angefasst (Overlay focusable:false,
 *   showInactive; das Hauptfenster wird vom Flow nie geoeffnet/fokussiert).
 * - Kein Text geht verloren: das letzte Transkript bleibt im RAM und ist
 *   jederzeit ueber Kopieren-Knopf (UI und Overlay) erneut kopierbar.
 * - Kein Fehlerpfad loest einen externen Request aus; alle Meldungen
 *   kommen aus dem Text-Katalog (UI-Sprache) und nennen den
 *   naechsten Schritt.
 * - Die Zustandslogik selbst ist die reine Maschine in
 *   shared/dictation-flow.ts (unit-getestet); hier leben nur Seiteneffekte.
 */
import { BrowserWindow, clipboard, globalShortcut, ipcMain, powerMonitor, shell } from 'electron';
import { z } from 'zod';
import {
  defaultGlobalConfig,
  hotkeyAcceleratorSchema,
  type GlobalConfig,
} from '../../shared/config';
import {
  joinTranscriptSegments,
  transitionDictationFlow,
  type DictationFlowAction,
  type DictationFlowEvent,
  type DictationFlowState,
} from '../../shared/dictation-flow';
import {
  aufbereitungConfigSchema,
  modelChoiceSchema,
  uiLanguageSchema,
  type ActionResult,
  type DeliveryResult,
  type DevDictateResult,
  type DictationLanguage,
  type UiLanguage,
} from '../../shared/schema';
import { aufbereitenText } from '../../shared/textaufbereitung';
import { applyErsetzungenMitProtokoll, formatAngewandteErsetzung } from '../../shared/vokabular';
import { erkenneZielbefehl, type Zielanwendung } from '../../shared/zielanwendung';
import { baueMailtoUrl, erkenneMailbefehl, findeKontakt } from '../../shared/mailbefehl';
import type { OverlayStatePayload } from '../../shared/types';
import { err, type Result } from '../../shared/result';
import type { SaveDictateResult } from '../../shared/company';
import { runClipboardSequence, realDelay } from '../clipboard/transcript-clipboard';
import { readGlobalConfig } from '../config/config-store';
import type { GlobalConfigWriter } from '../config/config-writer';
import { setUiLanguage, texte } from '../i18n';
import { IpcChannel } from '../ipc/channels';
import { describeErrorWithoutMessage, type Logger } from '../log/logger';
import { transcriptModelNameFor } from '../model/model-catalog';
import type { CompanyManager } from '../storage/companies';
import { createOverlayWindow, showOverlayInactive } from '../overlay/overlay-window';
import { createPasteAdapter, type PasteAdapter } from '../paste/index';
import {
  createZielAktivierer,
  zielIstAnsteuerbar,
  FENSTERWECHSEL_WARTEZEIT_MS,
  type ZielAktivierer,
} from '../paste/ziel-aktivierung';
import {
  accessibilityMissingMessage,
  getAccessibilityState,
  openAccessibilitySettings,
  requestAccessibilityGrant,
} from '../permission/accessibility';
import {
  toArrayBuffer,
  type DictationOrchestrator,
  type DiktatAbschluss,
  type FlowStatus,
} from '../stt/orchestrator';
import { createTrayController, type TrayController } from '../tray/tray';

export interface FlowControllerDeps {
  readonly userDataPath: string;
  readonly logger: Logger;
  /** Zentraler, serialisierter Konfig-Schreibpfad. */
  readonly configWriter: GlobalConfigWriter;
  readonly orchestrator: DictationOrchestrator;
  /** Firmenverwaltung: Diktate optional in der aktiven Firma speichern. */
  readonly companies: CompanyManager | null;
  /** Hauptfenster oeffnen/in den Vordergrund holen (Tray-Menue). */
  readonly openMainWindow: () => void;
  /** App beenden (Tray-Menue). */
  readonly quitApp: () => void;
  /** Aktiviert die Dev-/Test-IPC-Kanaele (nie im ausgelieferten Produkt). */
  readonly enableTestIpc: boolean;
}

/** Ergebnis einer Zustellung mit Zielerkennung (auch fuer den Test-Kanal). */
interface ZielZustellung {
  /** Kennung des erkannten Ziels oder null, wenn keines genannt wurde. */
  readonly zielId: string | null;
  /** Wurde tatsaechlich eingefuegt? */
  readonly pasted: boolean;
  /** Meldung, falls etwas nicht wie gewuenscht lief. */
  readonly message: string | null;
}

/** Sichtbarkeitsdauer des Overlays nach Abschluss (done/no-speech). */
const OVERLAY_DONE_VISIBLE_MS = 4000;
/** Sichtbarkeitsdauer des Overlays nach Fehlern (mehr Lesezeit). */
const OVERLAY_ERROR_VISIBLE_MS = 10_000;
/**
 * Dauert die Erkennung nach dem Stopp laenger, sagt das Overlay es und der
 * naechste Druck bricht ab. Davor ist er wirkungslos: Ein versehentlicher
 * Doppeldruck beim Stoppen darf kein Diktat kosten.
 */
const ERKENNUNG_DAUERT_MS = 5000;

export class DictationFlowController {
  private state: DictationFlowState = 'idle';
  private config: GlobalConfig = defaultGlobalConfig();
  private hotkeyRegistered = false;
  private notizHotkeyRegistered = false;
  /**
   * True, wenn die laufende Sitzung als Schnellnotiz gestartet wurde. Wird beim
   * Start gesetzt und beim Abschluss oder Abbruch zurueckgesetzt, damit ein
   * spaeteres normales Diktat nicht versehentlich als Notiz endet.
   */
  private notizSession = false;
  /**
   * Zaehlt bei jedem Start, Stopp und Abbruch weiter. Wer auf den Orchestrator
   * gewartet hat, erkennt daran, dass inzwischen etwas anderes gilt, und fasst
   * Zustand, Tray und Overlay nicht mehr an.
   */
  private ablauf = 0;
  /** Stand von `ablauf`, dessen Erkennung der Nutzer jetzt abbrechen kann. */
  private abbrechbarerAblauf: number | null = null;
  /** Wie vollstaendig die Sitzung verschriftet wurde. */
  private sessionAbschluss: DiktatAbschluss = 'vollstaendig';
  private lastTranscript: string | null = null;
  private sessionSegments: string[] = [];
  /** Summierte Audiolaenge der Sitzung (fuer `dauer_sekunden`). */
  private sessionAudioMs = 0;
  /** Audiolaenge des zuletzt zugestellten Diktats (fuer saveLastDictate). */
  private lastAudioMs = 0;
  /** Angewandte Ersetzungen des zuletzt zugestellten Diktats (Beleg). */
  private lastErsetzungen: readonly string[] = [];

  private overlay: BrowserWindow | null = null;
  private overlayHideTimer: NodeJS.Timeout | null = null;
  private tray: TrayController | null = null;

  private pasteAdapter: PasteAdapter | null = null;
  private zielAktivierer: ZielAktivierer | null = null;
  private pasteUnsupportedMessage: string | null = null;

  // Dev-/Test-Steuerung (nur ueber Test-IPC erreichbar).
  private mockPasteEnabled = false;
  private mockPasteCalls = 0;
  private accessibilityOverride: boolean | null = null;

  constructor(private readonly deps: FlowControllerDeps) {}

  /** Initialisiert Konfig, Hotkey, Tray, Overlay, IPC und powerMonitor. */
  async init(): Promise<void> {
    this.config = await readGlobalConfig(this.deps.userDataPath, this.deps.logger);
    // Main-Katalogsprache aus der persistierten Konfiguration.
    setUiLanguage(this.config.uiSprache);

    const aktivierer = createZielAktivierer(process.platform);
    if (aktivierer.ok) {
      this.zielAktivierer = aktivierer.value;
    }

    const adapter = createPasteAdapter(process.platform);
    if (adapter.ok) {
      this.pasteAdapter = adapter.value;
    } else {
      this.pasteUnsupportedMessage = adapter.error;
      this.deps.logger.warn(adapter.error);
    }

    this.deps.orchestrator.setTranscriptListener((text, audioMs) => {
      // Nur Segmente der laufenden Hotkey-Sitzung sammeln; die Test-UI
      // (Start-/Stop-Knoepfe) liefert weiterhin direkt ins Hauptfenster.
      if (this.state === 'recording' || this.state === 'transcribing') {
        this.sessionSegments.push(text);
        this.sessionAudioMs += audioMs;
      }
    });
    this.deps.orchestrator.setFlowStatusProvider(() => this.flowStatus());

    this.registerIpcHandlers();
    this.registerHotkey(this.config.hotkey.accelerator);
    this.registerNotizHotkey(this.config.hotkey.notizAccelerator);

    this.tray = createTrayController({
      onToggleDictation: () => {
        this.toggle();
      },
      onToggleNotiz: () => {
        this.toggleNotiz();
      },
      onOpenWindow: this.deps.openMainWindow,
      onQuit: this.deps.quitApp,
    });

    // Overlay sofort (versteckt) erzeugen: die Fokus-Flags sind damit ab
    // App-Start pruefbar und der erste Hotkey-Druck zeigt es ohne Ladepause.
    this.overlay = createOverlayWindow();

    // Sperrbildschirm/Suspend: laufende Aufnahme sauber beenden und
    // verwerfen (nicht transkribieren, nicht in den Sperrbildschirm pasten).
    powerMonitor.on('lock-screen', () => {
      this.cancel('Sperrbildschirm');
    });
    powerMonitor.on('suspend', () => {
      this.cancel('Ruhezustand');
    });

    if (this.deps.enableTestIpc) {
      this.registerTestIpcHandlers();
    }
  }

  /** Diktat-Toggle (Hotkey oder Tray-Menue). */
  toggle(): void {
    if (this.state === 'recording' && !this.deps.orchestrator.hatAufnahmeBegonnen) {
      // Engine oder Aufnahmefenster laden noch: Es gibt nichts zu verschriften.
      this.dispatch('cancel');
      this.showOverlay(
        { kind: 'no-speech', message: texte().flow.nichtsAufgenommen },
        OVERLAY_DONE_VISIBLE_MS,
      );
      return;
    }
    if (this.state === 'transcribing' && this.abbrechbarerAblauf === this.ablauf) {
      this.brichErkennungAb();
      return;
    }
    this.dispatch('toggle');
  }

  /**
   * Der Nutzer will nicht laenger auf die Erkennung warten. Eingefuegt oder
   * gespeichert wird nichts, der schon erkannte Teil bleibt aber kopierbar.
   */
  private brichErkennungAb(): void {
    const roh = joinTranscriptSegments(this.sessionSegments);
    const audioMs = this.sessionAudioMs;
    this.deps.logger.info('Erkennung vom Nutzer abgebrochen.');
    this.dispatch('cancel');
    void this.deps.orchestrator.ersetzeEngine();
    if (roh.length === 0) {
      this.zeigeNichtsErkannt();
      return;
    }
    this.merkeDiktat(roh, audioMs, []);
    this.showOverlay(
      { kind: 'error', message: texte().flow.overlayErkennungAbgebrochen },
      OVERLAY_ERROR_VISIBLE_MS,
    );
  }

  /**
   * Schnellnotiz umschalten: dieselbe Aufnahme wie beim normalen Diktat, nur
   * endet sie NICHT in der Zielanwendung, sondern ausschliesslich als Notiz im
   * Firmenordner. Der Modus wird beim Start der Aufnahme gesetzt; ein zweiter
   * Druck (egal auf welchen der beiden Hotkeys) beendet sie und behaelt den
   * beim Start gewaehlten Modus bei. Das ist die intuitive Variante: was man
   * startet, bestimmt, wo der Text landet.
   */
  toggleNotiz(): void {
    if (this.state === 'idle') {
      this.notizSession = true;
    }
    this.toggle();
  }

  /** Aufnahme von aussen abbrechen (Sperrbildschirm, Suspend). */
  cancel(reason: string): void {
    const eigeneAufnahme = this.state === 'recording' || this.state === 'transcribing';
    if (eigeneAufnahme) {
      this.deps.logger.info(`Diktat abgebrochen (${reason}), Audio wird verworfen.`);
    }
    this.dispatch('cancel');
    if (!eigeneAufnahme) {
      // Auch eine Testaufnahme aus dem Hauptfenster endet hier; sie laeuft am
      // Zustand dieses Controllers vorbei.
      void this.deps.orchestrator.abortDictation();
    }
  }

  /** Geordnetes Herunterfahren (Hotkey frei, Tray/Overlay weg). */
  shutdown(): void {
    globalShortcut.unregisterAll();
    this.hotkeyRegistered = false;
    this.notizHotkeyRegistered = false;
    // Wer gerade auf die Engine wartet, fuegt nach dem Beenden nichts mehr ein.
    this.ablauf += 1;
    this.clearOverlayHideTimer();
    if (this.overlay !== null && !this.overlay.isDestroyed()) {
      this.overlay.destroy();
      this.overlay = null;
    }
    this.tray?.destroy();
    this.tray = null;
  }

  // ---------------------------------------------------------------------
  // Zustandsmaschine: Events -> Aktionen
  // ---------------------------------------------------------------------

  private dispatch(event: DictationFlowEvent): void {
    const { next, action } = transitionDictationFlow(this.state, event);
    if (next !== this.state) {
      this.deps.logger.debug(`Diktat-Flow: ${this.state} -> ${next} (${event}/${action})`);
    }
    this.state = next;
    this.runAction(action);
    this.deps.orchestrator.notifyStatusChanged();
  }

  private runAction(action: DictationFlowAction): void {
    switch (action) {
      case 'start-recording':
        void this.startRecording();
        return;
      case 'stop-and-flush':
        void this.stopAndFlush();
        return;
      case 'deliver':
        void this.deliverSession();
        return;
      case 'abort-recording':
        void this.abortRecording();
        return;
      case 'none':
        return;
    }
  }

  private async startRecording(): Promise<void> {
    this.sessionSegments = [];
    this.sessionAudioMs = 0;
    this.ablauf += 1;
    const ablauf = this.ablauf;
    let started: ActionResult;
    try {
      started = await this.deps.orchestrator.startDictation();
    } catch (error) {
      // Sonst bliebe der Zustand auf "recording", ohne Aufnahme und Meldung.
      this.deps.logger.error(`Aufnahmestart fehlgeschlagen: ${describeErrorWithoutMessage(error)}`);
      started = { ok: false, message: texte().generisch.internerFehler };
    }
    if (ablauf !== this.ablauf) {
      // Waehrend des Ladens gestoppt oder abgebrochen; die Aufnahme laeuft nicht.
      return;
    }
    if (!started.ok) {
      // Aufnahme kam nicht zustande: zurueck nach idle, Meldung anzeigen.
      this.state = 'idle';
      // Der Notizmodus galt nur fuer diese Sitzung, sonst endete das naechste
      // normale Diktat als Notiz.
      this.notizSession = false;
      this.showOverlay({ kind: 'error', message: started.message }, OVERLAY_ERROR_VISIBLE_MS);
      this.deps.orchestrator.notifyStatusChanged();
      return;
    }
    this.tray?.setZustand('aufnahme');
    this.showOverlay({ kind: 'recording', message: null }, null);
  }

  private async stopAndFlush(): Promise<void> {
    this.tray?.setZustand('ruhe');
    this.showOverlay({ kind: 'transcribing', message: null }, null);
    this.ablauf += 1;
    const ablauf = this.ablauf;
    const hinweis = setTimeout(() => {
      if (ablauf === this.ablauf) {
        this.abbrechbarerAblauf = ablauf;
        this.tray?.setZustand('erkennung');
        this.showOverlay(
          { kind: 'transcribing', message: texte().flow.overlayErkennungDauert },
          null,
        );
      }
    }, ERKENNUNG_DAUERT_MS);
    let abschluss: DiktatAbschluss;
    try {
      abschluss = await this.deps.orchestrator.stopDictationAndFlush();
    } catch (error) {
      // Mit dem bis dahin eingegangenen Text weiter.
      this.deps.logger.error(
        `Abschluss der Aufnahme fehlgeschlagen: ${describeErrorWithoutMessage(error)}`,
      );
      abschluss = 'ende-fehlt';
    } finally {
      clearTimeout(hinweis);
    }
    if (ablauf !== this.ablauf) {
      // Abgebrochen; ein inzwischen neu gestartetes Diktat nicht mit abschliessen.
      return;
    }
    this.tray?.setZustand('ruhe');
    this.sessionAbschluss = abschluss;
    // In jedem Fall weiter, sonst bliebe der Hotkey bis zum Neustart wirkungslos.
    this.dispatch('flush-complete');
  }

  private async abortRecording(): Promise<void> {
    this.ablauf += 1;
    this.tray?.setZustand('ruhe');
    this.sessionSegments = [];
    this.sessionAudioMs = 0;
    // Der Notizmodus gilt nur fuer die abgebrochene Sitzung.
    this.notizSession = false;
    this.hideOverlay();
    await this.deps.orchestrator.abortDictation();
  }

  /**
   * Beendet die Sitzung mit der Textuebergabe. Der Ablauf geht IMMER mit
   * delivery-complete zu Ende, auch wenn ein Schritt eine Ausnahme wirft
   * (z. B. eine abgelehnte Zwischenablage): sonst bliebe der Zustand auf
   * "delivering" stehen und der Hotkey bis zum Neustart wirkungslos.
   */
  private async deliverSession(): Promise<void> {
    const roh = joinTranscriptSegments(this.sessionSegments);
    const audioMs = this.sessionAudioMs;
    const alsNotiz = this.notizSession;
    const abschluss = this.sessionAbschluss;
    this.sessionSegments = [];
    this.sessionAudioMs = 0;
    this.notizSession = false;
    try {
      await this.uebergebeText(roh, audioMs, alsNotiz);
      if (abschluss !== 'vollstaendig') {
        this.meldeUnvollstaendig(abschluss === 'ende-fehlt', roh.length > 0);
      }
    } catch (error) {
      this.deps.logger.error(`Textübergabe fehlgeschlagen: ${describeErrorWithoutMessage(error)}`);
      this.deps.orchestrator.reportFlowError(texte().flow.uebergabeFehlgeschlagen);
      this.showOverlay(
        { kind: 'error', message: texte().flow.overlayUebergabeFehlgeschlagen },
        OVERLAY_ERROR_VISIBLE_MS,
      );
    } finally {
      this.dispatch('delivery-complete');
    }
  }

  /**
   * Sagt nach der Uebergabe, dass am Text etwas fehlt. Die Meldung loest die
   * der Uebergabe im Overlay ab und gilt deshalb auch, wenn das Einfuegen nicht
   * ging: Der erkannte Teil ist ueber den Kopieren-Knopf da.
   */
  private meldeUnvollstaendig(endeFehlt: boolean, mitText: boolean): void {
    this.deps.orchestrator.reportFlowError(texte().flow.unvollstaendig(endeFehlt));
    if (mitText) {
      this.showOverlay(
        { kind: 'error', message: texte().flow.overlayUnvollstaendig(endeFehlt) },
        OVERLAY_ERROR_VISIBLE_MS,
      );
    } else {
      this.zeigeNichtsErkannt();
    }
  }

  /** Die Erkennung endete vor dem ersten Text; "keine Sprache" waere falsch. */
  private zeigeNichtsErkannt(): void {
    this.showOverlay(
      { kind: 'no-speech', message: texte().flow.overlayNichtsErkannt },
      OVERLAY_ERROR_VISIBLE_MS,
    );
  }

  /** Aufbereitung und Uebergabe des Sitzungstextes (Diktat oder Notiz). */
  private async uebergebeText(roh: string, audioMs: number, alsNotiz: boolean): Promise<void> {
    if (roh.length === 0) {
      this.showOverlay({ kind: 'no-speech', message: null }, OVERLAY_DONE_VISIBLE_MS);
      return;
    }
    const vorher = {
      text: this.lastTranscript,
      audioMs: this.lastAudioMs,
      ersetzungen: this.lastErsetzungen,
    };
    // Ab hier kann jeder Schritt scheitern: der Text steht deshalb schon jetzt
    // ueber den Kopieren-Knopf bereit, zunaechst in der Rohfassung.
    this.merkeDiktat(roh, audioMs, []);
    // Stufe 1: Ersetzungsliste (Firma) und Aufbereitung (globale Schalter)
    // auf dem finalen Text, VOR Clipboard/Paste und VOR Speicherung.
    const processed = await this.processTranscriptText(roh);
    if (processed.text.length === 0) {
      // Nur Fuellwoerter: das vorige Diktat bleibt das letzte.
      this.merkeDiktat(vorher.text, vorher.audioMs, vorher.ersetzungen);
      this.showOverlay({ kind: 'no-speech', message: null }, OVERLAY_DONE_VISIBLE_MS);
      return;
    }
    this.merkeDiktat(processed.text, audioMs, processed.ersetzungen);
    if (alsNotiz) {
      await this.deliverAsNote(processed.text, audioMs, processed.ersetzungen);
      return;
    }
    await this.zustellenMitZiel(processed.text, audioMs, processed.ersetzungen);
  }

  /** Haelt das letzte Diktat im RAM (Kopieren-Knopf, manuelles Speichern). */
  private merkeDiktat(text: string | null, audioMs: number, ersetzungen: readonly string[]): void {
    this.lastTranscript = text;
    this.lastAudioMs = audioMs;
    this.lastErsetzungen = ersetzungen;
  }

  /**
   * Zustellung inklusive Zielerkennung am Textende ("... an Word senden").
   *
   * Ablauf: Wendung abtrennen, das genannte Fenster nach vorne holen, erst
   * dann einfuegen. Laesst sich das Fenster nicht erreichen, wird BEWUSST
   * nichts eingefuegt: der Nutzer wollte den Text ausdruecklich woanders
   * haben, und ihn ersatzweise in das gerade offene Fenster zu tippen waere
   * das Gegenteil davon. Der Text ist dann ueber Zwischenablage und
   * Auto-Speichern gesichert, die Meldung nennt den Grund.
   *
   * Produktiv- und Testpfad gehen hier gemeinsam durch, damit nicht wieder
   * etwas anderes getestet wird als der Nutzer benutzt.
   */
  private async zustellenMitZiel(
    text: string,
    audioMs: number,
    ersetzungen: readonly string[],
  ): Promise<ZielZustellung> {
    // Der Mail-Befehl geht vor: er beschreibt einen anderen Zweck als das
    // Einfuegen und schliesst es aus.
    if (this.config.aufbereitung.mailbefehl) {
      const mail = erkenneMailbefehl(text, await this.activeLanguageLenient());
      if (mail !== null) {
        return this.zustellenAlsMail(
          mail.empfaenger,
          mail.betreff,
          mail.text,
          audioMs,
          ersetzungen,
        );
      }
    }

    const zielbefehl = this.config.aufbereitung.zielanwendung
      ? erkenneZielbefehl(text, await this.activeLanguageLenient())
      : null;
    if (zielbefehl !== null) {
      const aktiviert = await this.aktiviereZiel(zielbefehl.ziel);
      if (!aktiviert.ok) {
        await this.bewahreOhneEinfuegen(zielbefehl.text, audioMs, ersetzungen);
        this.showOverlay({ kind: 'error', message: aktiviert.error }, OVERLAY_ERROR_VISIBLE_MS);
        return { zielId: zielbefehl.ziel.id, pasted: false, message: aktiviert.error };
      }
      // Dem Fensterwechsel Zeit lassen, sonst geht der Tastendruck noch an
      // das alte Fenster.
      await realDelay(FENSTERWECHSEL_WARTEZEIT_MS);
    }

    const result = await this.deliverText(zielbefehl?.text ?? text, audioMs, ersetzungen);
    if (result.pasted) {
      this.showOverlay(
        {
          kind: 'done',
          message:
            zielbefehl === null
              ? texte().flow.overlayTextEingefuegt
              : texte().ziel.overlayGesendet(zielbefehl.ziel.name),
        },
        OVERLAY_DONE_VISIBLE_MS,
      );
    } else {
      this.showOverlay(
        { kind: 'error', message: result.message ?? texte().flow.overlayTextInZwischenablage },
        OVERLAY_ERROR_VISIBLE_MS,
      );
    }
    return {
      zielId: zielbefehl?.ziel.id ?? null,
      pasted: result.pasted,
      message: result.message,
    };
  }

  /**
   * Diktatsprache der aktiven Firma, fehlertolerant: jeder
   * Lese-Fehler faellt auf Deutsch zurueck und blockiert die Zustellung nie.
   */
  private async activeLanguageLenient(): Promise<DictationLanguage> {
    const companies = this.deps.companies;
    if (companies === null) {
      return 'de';
    }
    try {
      return await companies.activeSprache();
    } catch (error) {
      this.deps.logger.warn(
        `Diktatsprache nicht lesbar, es gilt Deutsch: ${error instanceof Error ? error.message : String(error)}`,
      );
      return 'de';
    }
  }

  /**
   * Stufe 1: finaler Text = Ersetzungsliste der aktiven
   * Firma (deterministisch, Literal, Wortgrenzen), dann regelbasierte
   * Aufbereitung (Interpunktion immer; Fuellwoerter/Sprachkommandos gemaess
   * globaler Schalter, Listen sprachabhaengig je Firmensprache).
   * Reine lokale String-Verarbeitung, KEIN Modell, KEIN externer Aufruf
   * (harte Guardrail). Fehler beim Laden der Ersetzungsliste blockieren die
   * Zustellung nie. Angewandte Ersetzungen werden formatiert zurueckgegeben
   * und wandern in den Front-Matter-Beleg des Diktats; geloggt werden
   * sie nie (keine Inhalte im Log).
   */
  private async processTranscriptText(
    roh: string,
  ): Promise<{ text: string; ersetzungen: readonly string[] }> {
    let text = roh;
    let ersetzungen: readonly string[] = [];
    const companies = this.deps.companies;
    if (companies !== null) {
      try {
        const protokoll = applyErsetzungenMitProtokoll(text, await companies.activeErsetzungen());
        text = protokoll.text;
        ersetzungen = protokoll.angewandt.map(formatAngewandteErsetzung);
      } catch (error) {
        this.deps.logger.warn(
          `Ersetzungsliste nicht anwendbar, Text bleibt unverändert: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return {
      text: aufbereitenText(text, this.config.aufbereitung, await this.activeLanguageLenient()),
      ersetzungen,
    };
  }

  // ---------------------------------------------------------------------
  // Zustellung: Clipboard-Sequenz + Accessibility-Check + Auto-Paste
  // ---------------------------------------------------------------------

  /**
   * Stellt einen Text zu. Der Text bleibt unabhaengig vom Ergebnis als
   * lastTranscript im RAM und in der Zwischenablage verfuegbar, wenn nicht
   * gepastet wurde (Resilienz-Primaerpfad). Ist Auto-Speichern aktiv und
   * eine Firma vorhanden, wird der Text zusaetzlich als Diktat in der
   * aktiven Firma abgelegt (ein Speicherfehler bricht die Zustellung
   * nie ab, er wird geloggt und gemeldet).
   */
  private async deliverText(
    text: string,
    audioMs = 0,
    ersetzungen: readonly string[] = [],
  ): Promise<DeliveryResult> {
    this.merkeDiktat(text, audioMs, ersetzungen);
    await this.autoSaveDictate(text, audioMs, ersetzungen);

    const paste = this.resolvePaste();
    const sequence = await runClipboardSequence(
      text,
      {
        restorePrevious: this.config.clipboard.restorePrevious,
        restoreDelayMs: this.config.clipboard.restoreDelayMs,
      },
      { clipboard, delay: realDelay, paste: paste.fn },
    );

    // Wiederherstellung laeuft im Hintergrund weiter; Ausgang nur loggen.
    void sequence.restore.then(
      (outcome) => {
        this.deps.logger.debug(`Zwischenablage-Wiederherstellung: ${outcome}`);
      },
      (error: unknown) => {
        this.deps.logger.warn(
          `Zwischenablage-Wiederherstellung fehlgeschlagen: ${describeErrorWithoutMessage(error)}`,
        );
      },
    );

    let message: string | null = paste.blockedMessage;
    let pasted = false;
    if (sequence.pasteResult !== null) {
      if (sequence.pasteResult.ok) {
        pasted = true;
      } else {
        message = sequence.pasteResult.error;
      }
    }
    if (message !== null) {
      this.deps.orchestrator.reportFlowError(message);
    } else {
      this.deps.orchestrator.notifyStatusChanged();
    }
    return { delivered: true, pasted, message };
  }

  /**
   * Auto-Speichern: legt das Diktat in der aktiven Firma ab, wenn der
   * Schalter aktiv ist und eine Firma existiert (Default AN, sobald eine
   * Firma angelegt wurde). Fehler stoppen die Zustellung nie.
   */
  private async autoSaveDictate(
    text: string,
    audioMs: number,
    ersetzungen: readonly string[] = [],
  ): Promise<void> {
    const companies = this.deps.companies;
    if (companies === null) {
      return;
    }
    try {
      if (!(await companies.isAutoSaveEnabled())) {
        return;
      }
      const sprache = await this.activeLanguageLenient();
      const saved = await companies.saveDictate({
        text,
        dauerSekunden: Math.round(audioMs / 1000),
        quelle: 'diktat',
        sprache,
        modell: transcriptModelNameFor(sprache, this.config.modell),
        ...(ersetzungen.length === 0 ? {} : { ersetzungen }),
      });
      if (!saved.ok) {
        this.deps.logger.warn(`Diktat konnte nicht gespeichert werden: ${saved.message}`);
      }
    } catch (error) {
      this.deps.logger.error(
        `Unerwarteter Fehler beim Diktat-Speichern: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Zustellung der Schnellnotiz: Der Text wird ausschliesslich als Diktat in
   * der aktiven Firma abgelegt. Er wird NICHT eingefuegt, und die
   * Zwischenablage bleibt im Erfolgsfall unberuehrt (der Nutzer hat dort
   * moeglicherweise etwas, das er noch braucht).
   *
   * Anders als beim normalen Diktat haengt das Speichern hier NICHT am
   * Auto-Speichern-Schalter: Speichern ist der einzige Zweck dieses Weges.
   *
   * Resilienz wie ueberall sonst: Geht das Speichern schief (keine Firma
   * eingerichtet, Schreibfehler), landet der Text in der Zwischenablage und die
   * Meldung sagt das. Kein diktierter Text verschwindet stillschweigend.
   */
  private async deliverAsNote(
    text: string,
    audioMs: number,
    ersetzungen: readonly string[],
  ): Promise<void> {
    this.merkeDiktat(text, audioMs, ersetzungen);

    const gespeichert = await this.saveNote(text, audioMs, ersetzungen);
    if (gespeichert.ok) {
      this.showOverlay(
        { kind: 'done', message: texte().flow.overlayNotizGespeichert },
        OVERLAY_DONE_VISIBLE_MS,
      );
      return;
    }
    await clipboard.writeText(text);
    this.showOverlay(
      { kind: 'error', message: texte().flow.notizNichtGespeichert(gespeichert.message) },
      OVERLAY_ERROR_VISIBLE_MS,
    );
  }

  /**
   * Bereitet eine Mail vor: Empfaenger im Kontaktverzeichnis der aktiven Firma
   * nachschlagen, Text und Betreff in eine mailto-Adresse geben, das
   * Standard-Mailprogramm oeffnen. VoiceWall verschickt NIE selbst; der
   * Mensch liest gegen und drueckt Senden.
   *
   * Jeder Fehlerpfad endet gleich: Es wird nichts eingefuegt und nichts
   * verschickt, der Text ist ueber Zwischenablage und Speicherung gesichert,
   * und die Meldung sagt, woran es lag. Ein unbekannter oder mehrdeutiger
   * Name fuehrt bewusst NICHT zu einem Versand an irgendwen.
   */
  private async zustellenAlsMail(
    empfaengerName: string,
    betreff: string | null,
    nachricht: string,
    audioMs: number,
    ersetzungen: readonly string[],
  ): Promise<ZielZustellung> {
    const scheitern = async (meldung: string): Promise<ZielZustellung> => {
      await this.bewahreOhneEinfuegen(nachricht, audioMs, ersetzungen);
      this.showOverlay({ kind: 'error', message: meldung }, OVERLAY_ERROR_VISIBLE_MS);
      return { zielId: 'mail', pasted: false, message: meldung };
    };

    const companies = this.deps.companies;
    if (companies === null) {
      return scheitern(texte().kontakte.keineFirma);
    }
    const kontakte = await companies.activeKontakteLenient();
    const kontakt = findeKontakt(empfaengerName, kontakte);
    if (kontakt === null) {
      // Zwischen unbekannt und mehrdeutig unterscheiden, weil die naechste
      // Handlung des Nutzers eine andere ist.
      const gleichnamige = kontakte.filter(
        (eintrag) =>
          eintrag.name.toLowerCase().replace(/\s+/g, ' ').trim() ===
          empfaengerName.toLowerCase().replace(/\s+/g, ' ').trim(),
      ).length;
      return scheitern(
        gleichnamige > 1
          ? texte().kontakte.mehrdeutigerEmpfaenger(empfaengerName)
          : texte().kontakte.unbekannterEmpfaenger(empfaengerName),
      );
    }

    try {
      await shell.openExternal(baueMailtoUrl(kontakt.adresse, betreff, nachricht));
    } catch (error) {
      return scheitern(
        texte().kontakte.mailFehler(error instanceof Error ? error.message : String(error)),
      );
    }

    // Erfolgreich vorbereitet: der Text wird trotzdem gespeichert (er ist ein
    // Diktat wie jedes andere), aber nicht eingefuegt.
    this.merkeDiktat(nachricht, audioMs, ersetzungen);
    await this.autoSaveDictate(nachricht, audioMs, ersetzungen);
    this.deps.orchestrator.notifyStatusChanged();
    this.showOverlay(
      { kind: 'done', message: texte().kontakte.overlayVorbereitet(kontakt.name) },
      OVERLAY_DONE_VISIBLE_MS,
    );
    return { zielId: 'mail', pasted: false, message: null };
  }

  /**
   * Holt die genannte Anwendung nach vorne. Ist auf dieser Plattform kein
   * Aktivierer verfuegbar (Linux), gilt das als nicht ansteuerbar.
   */
  private async aktiviereZiel(ziel: Zielanwendung): Promise<Result<void, string>> {
    if (this.zielAktivierer === null) {
      return err(texte().ziel.nichtAufDieserPlattform(ziel.name));
    }
    if (!zielIstAnsteuerbar(ziel, process.platform)) {
      return err(texte().ziel.nichtAufDieserPlattform(ziel.name));
    }
    return this.zielAktivierer.aktiviere(ziel, this.config.aufbereitung.zielanwendungStarten);
  }

  /**
   * Sichert einen Text, ohne ihn irgendwo einzufuegen: Auto-Speichern wie
   * gewohnt, dazu die Zwischenablage als Resilienzpfad. Wird gebraucht, wenn
   * die gewuenschte Zielanwendung nicht erreichbar ist; dann waere Einfuegen
   * in das gerade offene Fenster das Gegenteil dessen, was der Nutzer wollte.
   */
  private async bewahreOhneEinfuegen(
    text: string,
    audioMs: number,
    ersetzungen: readonly string[],
  ): Promise<void> {
    this.merkeDiktat(text, audioMs, ersetzungen);
    await this.autoSaveDictate(text, audioMs, ersetzungen);
    await clipboard.writeText(text);
    this.deps.orchestrator.notifyStatusChanged();
  }

  /** Speichert eine Schnellnotiz und meldet den Grund, wenn es nicht geht. */
  private async saveNote(
    text: string,
    audioMs: number,
    ersetzungen: readonly string[],
  ): Promise<ActionResult> {
    const companies = this.deps.companies;
    if (companies === null) {
      return { ok: false, message: texte().flow.firmenverwaltungFehlt };
    }
    try {
      const sprache = await this.activeLanguageLenient();
      const saved = await companies.saveDictate({
        text,
        dauerSekunden: Math.round(audioMs / 1000),
        quelle: 'diktat',
        sprache,
        modell: transcriptModelNameFor(sprache, this.config.modell),
        ...(ersetzungen.length === 0 ? {} : { ersetzungen }),
      });
      if (!saved.ok) {
        this.deps.logger.warn(`Notiz konnte nicht gespeichert werden: ${saved.message}`);
        return { ok: false, message: saved.message };
      }
      return { ok: true };
    } catch (error) {
      const grund = error instanceof Error ? error.message : String(error);
      this.deps.logger.error(`Unerwarteter Fehler beim Notiz-Speichern: ${grund}`);
      return { ok: false, message: grund };
    }
  }

  /** Letztes Transkript manuell als Diktat speichern (IPC/Test-UI). */
  private async saveLastDictate(): Promise<SaveDictateResult> {
    if (this.deps.companies === null) {
      return { ok: false, message: texte().flow.firmenverwaltungFehlt };
    }
    if (this.lastTranscript === null) {
      return { ok: false, message: texte().flow.keinDiktatVorhanden };
    }
    const sprache = await this.activeLanguageLenient();
    return this.deps.companies.saveDictate({
      text: this.lastTranscript,
      dauerSekunden: Math.round(this.lastAudioMs / 1000),
      quelle: 'diktat',
      sprache,
      modell: transcriptModelNameFor(sprache, this.config.modell),
      ...(this.lastErsetzungen.length === 0 ? {} : { ersetzungen: this.lastErsetzungen }),
    });
  }

  /**
   * Entscheidet den Paste-Weg VOR dem Versuch: Mock (Test), fehlende
   * macOS-Bedienungshilfen-Freigabe (kein osascript-Versuch, Hinweis mit
   * Deep-Link-Anleitung), nicht unterstuetzte Plattform oder echter Adapter.
   */
  private resolvePaste(): {
    fn: (() => Promise<Result<void, string>>) | null;
    blockedMessage: string | null;
  } {
    if (this.mockPasteEnabled) {
      return {
        fn: () => {
          this.mockPasteCalls += 1;
          return Promise.resolve({ ok: true as const, value: undefined });
        },
        blockedMessage: null,
      };
    }
    if (this.effectiveAccessibility() === 'missing') {
      return { fn: null, blockedMessage: accessibilityMissingMessage() };
    }
    if (this.pasteAdapter === null) {
      return { fn: null, blockedMessage: this.pasteUnsupportedMessage };
    }
    const adapter = this.pasteAdapter;
    return { fn: () => adapter.paste(), blockedMessage: null };
  }

  private effectiveAccessibility(): 'granted' | 'missing' | 'not-applicable' {
    if (this.accessibilityOverride !== null) {
      return this.accessibilityOverride ? 'granted' : 'missing';
    }
    return getAccessibilityState();
  }

  // ---------------------------------------------------------------------
  // Hotkey
  // ---------------------------------------------------------------------

  private registerHotkey(accelerator: string): boolean {
    let registered = false;
    try {
      registered = globalShortcut.register(accelerator, () => {
        this.toggle();
      });
    } catch (error) {
      this.deps.logger.error(
        `Hotkey-Registrierung fehlgeschlagen: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    this.hotkeyRegistered = registered;
    if (registered) {
      this.deps.logger.info(`Globaler Diktat-Hotkey registriert: ${accelerator}`);
    } else {
      this.deps.orchestrator.reportFlowError(texte().flow.hotkeyBelegt(accelerator));
    }
    return registered;
  }

  /**
   * Registriert den optionalen Schnellnotiz-Hotkey. Ein leerer Wert (null)
   * bedeutet: kein zweiter Hotkey, die Schnellnotiz laeuft dann nur ueber das
   * Tray-Menue. Das ist der Auslieferungszustand.
   */
  private registerNotizHotkey(accelerator: string | null): boolean {
    if (accelerator === null) {
      this.notizHotkeyRegistered = false;
      return true;
    }
    let registered = false;
    try {
      registered = globalShortcut.register(accelerator, () => {
        this.toggleNotiz();
      });
    } catch (error) {
      this.deps.logger.error(
        `Schnellnotiz-Hotkey konnte nicht registriert werden: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    this.notizHotkeyRegistered = registered;
    if (registered) {
      this.deps.logger.info(`Globaler Schnellnotiz-Hotkey registriert: ${accelerator}`);
    } else {
      this.deps.orchestrator.reportFlowError(texte().flow.hotkeyBelegt(accelerator));
    }
    return registered;
  }

  /**
   * Setzt den Schnellnotiz-Hotkey (null loescht ihn). Er darf nicht mit dem
   * Diktat-Hotkey identisch sein: derselbe Griff duerfte nicht zwei
   * verschiedene Dinge tun, und Electron wuerde die zweite Registrierung
   * ohnehin abweisen.
   */
  private async setNotizHotkey(accelerator: string | null): Promise<ActionResult> {
    let ziel: string | null = null;
    if (accelerator !== null) {
      const parsed = hotkeyAcceleratorSchema.safeParse(accelerator);
      if (!parsed.success) {
        return { ok: false, message: texte().flow.ungueltigeTastenkombination };
      }
      if (parsed.data === this.config.hotkey.accelerator) {
        return { ok: false, message: texte().flow.notizHotkeyWieDiktat };
      }
      ziel = parsed.data;
    }
    const previous = this.config.hotkey.notizAccelerator;
    if (this.notizHotkeyRegistered && previous !== null) {
      globalShortcut.unregister(previous);
      this.notizHotkeyRegistered = false;
    }
    if (!this.registerNotizHotkey(ziel)) {
      // Alte Kombination reaktivieren, damit die Schnellnotiz nicht still
      // verschwindet, nur weil die neue Kombination belegt ist.
      this.registerNotizHotkey(previous);
      this.deps.orchestrator.notifyStatusChanged();
      return {
        ok: false,
        message: texte().flow.hotkeyBelegt(ziel ?? ''),
      };
    }
    this.config = await this.deps.configWriter.update((current) => ({
      ...current,
      hotkey: { ...current.hotkey, notizAccelerator: ziel },
    }));
    this.deps.orchestrator.notifyStatusChanged();
    return { ok: true };
  }

  private async setHotkey(accelerator: string): Promise<ActionResult> {
    const parsed = hotkeyAcceleratorSchema.safeParse(accelerator);
    if (!parsed.success) {
      // Katalog-Meldung statt zod-Issue: die Schema-Meldung ist statisch
      // deutsch, der Nutzer bekommt die Meldung in der UI-Sprache.
      return { ok: false, message: texte().flow.ungueltigeTastenkombination };
    }
    const previous = this.config.hotkey.accelerator;
    if (this.hotkeyRegistered) {
      globalShortcut.unregister(previous);
      this.hotkeyRegistered = false;
    }
    const registered = this.registerHotkey(parsed.data);
    if (!registered) {
      // Alte Kombination reaktivieren, damit das Diktat nicht hotkeylos wird.
      this.registerHotkey(previous);
      this.deps.orchestrator.notifyStatusChanged();
      return {
        ok: false,
        message: texte().flow.hotkeyWechselBelegt(parsed.data, previous),
      };
    }
    this.config = await this.deps.configWriter.update((current) => ({
      ...current,
      hotkey: { ...current.hotkey, accelerator: parsed.data },
    }));
    this.deps.orchestrator.notifyStatusChanged();
    return { ok: true };
  }

  /**
   * Hotkey-Livetest fuer den Wizard: registriert die
   * Kandidaten-Kombination kurz systemweit und gibt sie sofort wieder frei.
   * Persistiert NICHTS (der Wizard schreibt erst bei "Einrichten" ueber
   * setHotkey). Ist der Kandidat der bereits aktive eigene Hotkey, gilt der
   * Test als bestanden, ohne die aktive Registrierung anzufassen.
   */
  private testHotkey(accelerator: string): ActionResult {
    const parsed = hotkeyAcceleratorSchema.safeParse(accelerator);
    if (!parsed.success) {
      return { ok: false, message: texte().flow.ungueltigeTastenkombination };
    }
    if (this.hotkeyRegistered && parsed.data === this.config.hotkey.accelerator) {
      return { ok: true };
    }
    let registered = false;
    try {
      registered = globalShortcut.register(parsed.data, () => {
        // Nur Testregistrierung: ein Druck waehrend des Tests tut nichts.
      });
    } catch (error) {
      this.deps.logger.warn(
        `Hotkey-Testregistrierung fehlgeschlagen: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!registered) {
      return { ok: false, message: texte().flow.hotkeyTestBelegt(parsed.data) };
    }
    globalShortcut.unregister(parsed.data);
    return { ok: true };
  }

  /**
   * Whisper-Modellwahl setzen (Wizard Schritt Modell): persistiert die Wahl
   * in der globalen Konfig und meldet sie dem Orchestrator (der eine ggf.
   * laufende Engine beendet, damit der naechste Start das gewaehlte Modell
   * laedt).
   */
  private async setModelChoice(choice: GlobalConfig['modell']): Promise<ActionResult> {
    this.config = await this.deps.configWriter.update((current) => ({
      ...current,
      modell: choice,
    }));
    await this.deps.orchestrator.setModelChoice(choice);
    this.deps.orchestrator.notifyStatusChanged();
    return { ok: true };
  }

  private async setClipboardRestore(enabled: boolean): Promise<ActionResult> {
    this.config = await this.deps.configWriter.update((current) => ({
      ...current,
      clipboard: { ...current.clipboard, restorePrevious: enabled },
    }));
    this.deps.orchestrator.notifyStatusChanged();
    return { ok: true };
  }

  /**
   * Schalter der Textaufbereitung setzen (Stufe 1; global).
   * Persistiert in der globalen Konfig, wirkt ab dem naechsten Diktat.
   */
  private async setAufbereitung(next: {
    fuellwoerterEntfernen: boolean;
    sprachkommandos: boolean;
  }): Promise<ActionResult> {
    this.config = await this.deps.configWriter.update((current) => ({
      ...current,
      aufbereitung: { ...current.aufbereitung, ...next },
    }));
    this.deps.orchestrator.notifyStatusChanged();
    return { ok: true };
  }

  /**
   * Sprache der Oberflaeche setzen (global, unabhaengig von der
   * Diktatsprache der Firmen). Persistiert in der globalen Konfig; der
   * Renderer wechselt live (Status-Broadcast), das Overlay erhaelt die
   * Sprache mit dem naechsten Anzeige-Zustand.
   *
   * Schreiben laeuft wie ALLE Konfig-Schreiber ueber den zentralen,
   * serialisierten Writer (Lesen-Aendern-Schreiben): der Sprachwechsel
   * passiert auch NACH der Firmen-Anlage; ein Schreiben eines veralteten
   * in-memory-Standes wuerde die vom CompanyManager nachgetragenen Felder
   * (firmen, aktiveFirma) verlieren.
   *
   * Zusaetzlich: der Main-Katalog wechselt sofort mit
   * (setUiLanguage), das Tray-Menue wird neu aufgebaut.
   */
  private async setUiSprache(sprache: UiLanguage): Promise<ActionResult> {
    this.config = await this.deps.configWriter.update((current) => ({
      ...current,
      uiSprache: sprache,
    }));
    setUiLanguage(sprache);
    this.tray?.refreshLanguage();
    this.deps.orchestrator.notifyStatusChanged();
    return { ok: true };
  }

  // ---------------------------------------------------------------------
  // Resilienz: Kopieren-Knopf
  // ---------------------------------------------------------------------

  private async copyLastTranscript(): Promise<ActionResult> {
    if (this.lastTranscript === null) {
      return { ok: false, message: texte().flow.keinDiktatVorhanden };
    }
    try {
      await clipboard.writeText(this.lastTranscript);
      return { ok: true };
    } catch (error) {
      this.deps.logger.error(
        `Kopieren in die Zwischenablage fehlgeschlagen: ${describeErrorWithoutMessage(error)}`,
      );
      return { ok: false, message: texte().flow.kopierenFehlgeschlagen };
    }
  }

  // ---------------------------------------------------------------------
  // Overlay
  // ---------------------------------------------------------------------

  private showOverlay(state: OverlayStatePayload, hideAfterMs: number | null): void {
    this.clearOverlayHideTimer();
    const overlay = this.overlay;
    if (overlay === null || overlay.isDestroyed()) {
      return;
    }
    // Sprache der Oberflaeche anhaengen: das Overlay waehlt damit
    // seine eigenen Texte; Meldungen aus dem Main-Prozess bleiben unveraendert.
    const payload: OverlayStatePayload = { ...state, uiSprache: this.config.uiSprache };
    const sendState = (): void => {
      overlay.webContents.send(IpcChannel.OverlayState, payload);
    };
    if (overlay.webContents.isLoading()) {
      overlay.webContents.once('did-finish-load', sendState);
    } else {
      sendState();
    }
    // Nie aktivierend zeigen: die Fremd-App behaelt den Fokus.
    showOverlayInactive(overlay);
    if (hideAfterMs !== null) {
      this.overlayHideTimer = setTimeout(() => {
        this.hideOverlay();
      }, hideAfterMs);
    }
  }

  private hideOverlay(): void {
    this.clearOverlayHideTimer();
    if (this.overlay !== null && !this.overlay.isDestroyed() && this.overlay.isVisible()) {
      this.overlay.hide();
    }
  }

  private clearOverlayHideTimer(): void {
    if (this.overlayHideTimer !== null) {
      clearTimeout(this.overlayHideTimer);
      this.overlayHideTimer = null;
    }
  }

  // ---------------------------------------------------------------------
  // Status + IPC
  // ---------------------------------------------------------------------

  private flowStatus(): FlowStatus {
    return {
      flowState: this.state,
      hotkey: {
        accelerator: this.config.hotkey.accelerator,
        registered: this.hotkeyRegistered,
      },
      notizHotkey: {
        accelerator: this.config.hotkey.notizAccelerator,
        registered: this.notizHotkeyRegistered,
      },
      accessibility: this.effectiveAccessibility(),
      lastTranscript: this.lastTranscript,
      clipboardRestoreEnabled: this.config.clipboard.restorePrevious,
      aufbereitung: {
        fuellwoerterEntfernen: this.config.aufbereitung.fuellwoerterEntfernen,
        wortdopplungenEntfernen: this.config.aufbereitung.wortdopplungenEntfernen,
        sprachkommandos: this.config.aufbereitung.sprachkommandos,
        zielanwendung: this.config.aufbereitung.zielanwendung,
        zielanwendungStarten: this.config.aufbereitung.zielanwendungStarten,
        mailbefehl: this.config.aufbereitung.mailbefehl,
      },
      uiLanguage: this.config.uiSprache,
    };
  }

  private registerIpcHandlers(): void {
    ipcMain.handle(IpcChannel.SetHotkey, async (_event, raw: unknown): Promise<ActionResult> => {
      const parsed = z.string().min(1).safeParse(raw);
      if (!parsed.success) {
        return { ok: false, message: texte().flow.eingabeTastenkombination };
      }
      return this.setHotkey(parsed.data);
    });

    ipcMain.handle(
      IpcChannel.SetNotizHotkey,
      async (_event, raw: unknown): Promise<ActionResult> => {
        // null ist ein gueltiger Wert: er loescht den Schnellnotiz-Hotkey.
        const parsed = z.string().min(1).nullable().safeParse(raw);
        if (!parsed.success) {
          return { ok: false, message: texte().flow.eingabeTastenkombination };
        }
        return this.setNotizHotkey(parsed.data);
      },
    );

    ipcMain.handle(
      IpcChannel.SetClipboardRestore,
      async (_event, raw: unknown): Promise<ActionResult> => {
        const parsed = z.boolean().safeParse(raw);
        if (!parsed.success) {
          return { ok: false, message: texte().flow.eingabeZwischenablage };
        }
        return this.setClipboardRestore(parsed.data);
      },
    );

    ipcMain.handle(
      IpcChannel.SetAufbereitung,
      async (_event, raw: unknown): Promise<ActionResult> => {
        const parsed = aufbereitungConfigSchema.safeParse(raw);
        if (!parsed.success) {
          return { ok: false, message: texte().flow.eingabeAufbereitung };
        }
        return this.setAufbereitung(parsed.data);
      },
    );

    // Sprache der Oberflaeche (global) setzen und persistieren.
    ipcMain.handle(
      IpcChannel.SetUiLanguage,
      async (_event, raw: unknown): Promise<ActionResult> => {
        const parsed = uiLanguageSchema.safeParse(raw);
        if (!parsed.success) {
          return { ok: false, message: texte().flow.eingabeUiSprache };
        }
        return this.setUiSprache(parsed.data);
      },
    );

    ipcMain.handle(IpcChannel.CopyLastTranscript, (): Promise<ActionResult> =>
      this.copyLastTranscript(),
    );

    // Wizard: Hotkey-Livetest ohne Persistenz.
    ipcMain.handle(IpcChannel.WizardTestHotkey, (_event, raw: unknown): ActionResult => {
      const parsed = z.string().min(1).max(100).safeParse(raw);
      if (!parsed.success) {
        return { ok: false, message: texte().flow.eingabeTastenkombination };
      }
      return this.testHotkey(parsed.data);
    });

    // Wizard: Whisper-Modellwahl persistieren.
    ipcMain.handle(
      IpcChannel.SetModelChoice,
      async (_event, raw: unknown): Promise<ActionResult> => {
        const parsed = modelChoiceSchema.safeParse(raw);
        if (!parsed.success) {
          return { ok: false, message: texte().flow.ungueltigeModellwahl };
        }
        return this.setModelChoice(parsed.data);
      },
    );

    // Letztes Transkript manuell in der aktiven Firma speichern. Der
    // Handler lebt hier (nicht im CompanyManager), weil nur der Flow das
    // letzte Transkript im RAM haelt.
    ipcMain.handle(IpcChannel.DictateSaveLast, async (): Promise<SaveDictateResult> => {
      try {
        return await this.saveLastDictate();
      } catch (error) {
        this.deps.logger.error(
          `Unerwarteter Fehler beim Diktat-Speichern: ${error instanceof Error ? error.message : String(error)}`,
        );
        return { ok: false, message: texte().generisch.internerFehler };
      }
    });

    ipcMain.handle(IpcChannel.OpenAccessibilitySettings, async (): Promise<ActionResult> => {
      const result = await openAccessibilitySettings();
      return result.ok ? { ok: true } : { ok: false, message: result.error };
    });

    ipcMain.handle(IpcChannel.RequestAccessibility, (): ActionResult => {
      const state = requestAccessibilityGrant();
      if (state === 'granted') {
        return { ok: true };
      }
      return { ok: false, message: texte().freigaben.accessibilityDialogAngezeigt };
    });

    // Kopieren-Knopf des Overlays (fire-and-forget); copyLastTranscript faengt
    // seine Fehler selbst ab, die Meldung erscheint im Overlay.
    ipcMain.on(IpcChannel.OverlayCopyLast, () => {
      void this.copyLastTranscript().then((result) => {
        if (!result.ok) {
          this.deps.logger.warn(result.message);
          this.showOverlay({ kind: 'error', message: result.message }, OVERLAY_ERROR_VISIBLE_MS);
        }
      });
    });
  }

  /** Dev-/Test-IPC: Paste-Mock, Accessibility-Override, Flow-Trigger. */
  private registerTestIpcHandlers(): void {
    this.deps.logger.warn('Test-IPC-Kanaele des Diktat-Flows sind AKTIV (nur Dev/Test).');

    ipcMain.handle(IpcChannel.DevMockPaste, (_event, raw: unknown): ActionResult => {
      const parsed = z.boolean().safeParse(raw);
      if (!parsed.success) {
        return { ok: false, message: texte().flow.eingabePasteMock };
      }
      this.mockPasteEnabled = parsed.data;
      return { ok: true };
    });

    ipcMain.handle(IpcChannel.DevGetPasteCalls, (): number => this.mockPasteCalls);

    ipcMain.handle(IpcChannel.DevSetAccessibility, (_event, raw: unknown): ActionResult => {
      const parsed = z.boolean().nullable().safeParse(raw);
      if (!parsed.success) {
        return { ok: false, message: texte().flow.eingabeAccessibilityOverride };
      }
      this.accessibilityOverride = parsed.data;
      return { ok: true };
    });

    ipcMain.handle(
      IpcChannel.DevRunDictationResult,
      async (_event, raw: unknown): Promise<DeliveryResult> => {
        const parsed = z.string().min(1).safeParse(raw);
        if (!parsed.success) {
          return { delivered: false, pasted: false, message: texte().flow.ungueltigerText };
        }
        // Wie ein echtes Diktat: Ersetzungen + Aufbereitung vor Zustellung.
        const processed = await this.processTranscriptText(parsed.data);
        if (processed.text.length === 0) {
          return {
            delivered: false,
            pasted: false,
            message: texte().flow.aufbereiteterTextLeer,
          };
        }
        return this.deliverText(processed.text, 0, processed.ersetzungen);
      },
    );

    ipcMain.handle(
      IpcChannel.DevRunNoteResult,
      async (_event, raw: unknown): Promise<ActionResult> => {
        const parsed = z.string().min(1).safeParse(raw);
        if (!parsed.success) {
          return { ok: false, message: texte().flow.ungueltigerText };
        }
        // Wie eine echte Schnellnotiz: Ersetzungen + Aufbereitung, dann
        // ausschliesslich speichern (kein Clipboard, kein Paste).
        const processed = await this.processTranscriptText(parsed.data);
        if (processed.text.length === 0) {
          return { ok: false, message: texte().flow.aufbereiteterTextLeer };
        }
        return this.saveNote(processed.text, 0, processed.ersetzungen);
      },
    );

    ipcMain.handle(
      IpcChannel.DevRunTargetedResult,
      async (_event, raw: unknown): Promise<ZielZustellung> => {
        const parsed = z.string().min(1).safeParse(raw);
        if (!parsed.success) {
          return { zielId: null, pasted: false, message: texte().flow.ungueltigerText };
        }
        // Genau derselbe Weg wie im echten Diktat, inklusive Zielerkennung.
        const processed = await this.processTranscriptText(parsed.data);
        if (processed.text.length === 0) {
          return { zielId: null, pasted: false, message: texte().flow.aufbereiteterTextLeer };
        }
        return this.zustellenMitZiel(processed.text, 0, processed.ersetzungen);
      },
    );

    // Kompletter Diktat-Beweis aus PCM (Stufe 1): Engine-Injektion (mit
    // Woerterbuch-Prompt und VAD-Schleuse), dann Ersetzungen, Aufbereitung
    // und echte Zustellung. Stille liefert delivered=false und text=null.
    ipcMain.handle(
      IpcChannel.DevDictatePcm,
      async (_event, raw: unknown): Promise<DevDictateResult> => {
        const pcm = toArrayBuffer(raw);
        if (pcm === null) {
          return {
            delivered: false,
            pasted: false,
            text: null,
            message: texte().stt.keinPcmPuffer,
          };
        }
        const transcribed = await this.deps.orchestrator.transcribeInjectedPcm(pcm);
        if (!transcribed.ok) {
          return { delivered: false, pasted: false, text: null, message: transcribed.message };
        }
        if (transcribed.transcript === null) {
          return {
            delivered: false,
            pasted: false,
            text: null,
            message: texte().flow.vadStille,
          };
        }
        const processed = await this.processTranscriptText(transcribed.transcript.text);
        if (processed.text.length === 0) {
          return {
            delivered: false,
            pasted: false,
            text: null,
            message: texte().flow.aufbereiteterTextLeer,
          };
        }
        const delivery = await this.deliverText(
          processed.text,
          transcribed.transcript.audioMs,
          processed.ersetzungen,
        );
        return {
          delivered: delivery.delivered,
          pasted: delivery.pasted,
          text: processed.text,
          message: delivery.message,
        };
      },
    );
  }
}
