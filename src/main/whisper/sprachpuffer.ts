/**
 * Sprachpuffer des kontinuierlichen Modus: sammelt PCM-Chunks, erkennt per VAD
 * das Ende eines Sprachsegments und gibt es an die Transkription.
 *
 * Reihenfolge-Regel: Jeder Schritt läuft über EINE Warteschlange, auch das
 * Anhängen eines Chunks. Ein Chunk, der während einer laufenden Transkription
 * eintrifft, kommt dadurch erst danach in den Puffer und gehört zum nächsten
 * Segment.
 *
 * Schnitt-Regel: Ein Segment endet in einer Sprechpause (schnitt.ts). Bleibt sie
 * bis zur Höchstlänge aus, genügt eine kurze Pause im Fenster. Gibt es auch die
 * nicht, endet das Segment nach einem Wort (naht.ts). Was hinter dem Schnitt
 * liegt, bleibt im Puffer und eröffnet das nächste Segment.
 *
 * VAD und Transkription werden hereingereicht, damit der Ablauf ohne Modell
 * prüfbar ist.
 */
import type { VadSegment } from '@fugood/whisper.node';
import { TARGET_SAMPLE_RATE } from '../../shared/pcm';
import { ohneVorlauf, teileFenster, type Naht, type Wort } from './naht';
import { besteSprechpause, findeSegmentende, sprachdauerMs } from './schnitt';
import type { VadTuning } from './segmenter';

export interface SprachpufferAnschluesse {
  readonly tuning: VadTuning;
  /** Sprachabschnitte im Ton; `fein` findet auch kurze Pausen und Wörter. */
  readonly detectSpeech: (pcm: ArrayBuffer, fein: boolean) => Promise<VadSegment[]>;
  readonly transcribe: (pcm: ArrayBuffer) => Promise<{ text: string; durationMs: number }>;
  /** Wie `transcribe`, mit den Zeiten jedes Wortes. */
  readonly transcribeWoerter: (
    pcm: ArrayBuffer,
  ) => Promise<{ woerter: Wort[]; durationMs: number }>;
  readonly onTranscript: (transcript: {
    text: string;
    durationMs: number;
    audioMs: number;
  }) => void;
  readonly onSilence: () => void;
  /** Ton ließ sich nicht verarbeiten: Im Text fehlt ab jetzt ein Stück. */
  readonly onVerlust: () => void;
}

/** Reiht eine Aufgabe in die gemeinsame Verarbeitungskette ein. */
export type Einreihen = (aufgabe: () => Promise<void>) => void;

/** Längere Stille vor dem ersten Wort wird bei Höchstlänge abgetrennt. */
const MAX_VORLAUF_S = 1;
/** Stille, die beim Abtrennen vor dem ersten Wort stehen bleibt. */
const VORLAUF_S = 0.3;

function nulle(pcm: ArrayBuffer): void {
  new Int16Array(pcm).fill(0);
}

export class Sprachpuffer {
  private chunks: Int16Array[] = [];
  private samples = 0;
  /** Abtastwerte, die dem Puffer entnommen sind und gerade verschriftet werden. */
  private inArbeit = 0;
  /** Angenommene Chunks, die noch nicht im Puffer liegen. */
  private readonly wartend = new Set<Int16Array>();
  /** Wartende Chunks bis zum nächsten Abschluss oder Zurücksetzen. */
  private folge = { wartend: 0 };
  /** Gesetzt, wenn der Puffer mit schon verschriftetem Vorlauf beginnt. */
  private naht: Naht | null = null;
  /** Zählt bei jedem Verwerfen weiter; ältere Schritte gelten dann nicht mehr. */
  private stand = 0;

  constructor(
    private readonly einreihen: Einreihen,
    private readonly anschluesse: SprachpufferAnschluesse,
  ) {}

  /** Nimmt einen Chunk an und prüft danach, ob ein Segment abgeschlossen ist. */
  push(pcm: ArrayBuffer): void {
    const chunk = new Int16Array(pcm);
    const { folge, stand } = this;
    folge.wartend += 1;
    this.wartend.add(chunk);
    this.einreihen(async () => {
      if (stand !== this.stand) {
        return;
      }
      folge.wartend -= 1;
      this.wartend.delete(chunk);
      this.chunks.push(chunk);
      this.samples += chunk.length;
      // Liegen schon weitere Chunks bereit, sieht ihre Prüfung diesen mit: Die
      // Erkennung liefert jede Pause im Puffer, nicht nur die am Ende.
      let weiter = true;
      while (weiter && (folge.wartend === 0 || this.istUeberlang())) {
        weiter = await this.schneideSegment(stand);
      }
    });
  }

  /**
   * Verarbeitet den Rest des Puffers, unabhängig von einer Sprechpause. Den Text
   * daraus muss der Aufrufer durch `bereinige` schicken.
   */
  flush(
    verarbeite: (pcm: ArrayBuffer, bereinige: (text: string) => string) => Promise<void>,
    danach: () => void,
  ): void {
    this.folge = { wartend: 0 };
    const { stand } = this;
    this.einreihen(async () => {
      try {
        if (stand === this.stand && this.samples > 0) {
          const pcm = this.entnimm(this.samples);
          this.inArbeit = pcm.byteLength / 2;
          try {
            await verarbeite(pcm, (text) => this.bereinige(text));
          } catch (error) {
            this.anschluesse.onVerlust();
            throw error;
          } finally {
            nulle(pcm);
            this.inArbeit = 0;
            this.naht = null;
          }
        }
      } finally {
        // Auch nach einem Fehler melden, sonst wartete der Aufrufer umsonst.
        danach();
      }
    });
  }

  /** Verwirft alles, was bis zu diesem Aufruf eingegangen ist. */
  reset(): void {
    this.folge = { wartend: 0 };
    this.einreihen(() => {
      this.leeren();
      return Promise.resolve();
    });
  }

  /**
   * Verwirft sofort alles, auch was noch in der Warteschlange steht. Ein schon
   * laufender Schritt rechnet zu Ende, sein Ergebnis zählt nicht mehr.
   */
  verwerfen(): void {
    this.stand += 1;
    this.folge = { wartend: 0 };
    for (const chunk of this.wartend) {
      chunk.fill(0);
    }
    this.wartend.clear();
    this.leeren();
  }

  /** Angenommener Ton, der noch nicht verschriftet ist, in Millisekunden. */
  rueckstandMs(): number {
    let offen = this.samples + this.inArbeit;
    for (const chunk of this.wartend) {
      offen += chunk.length;
    }
    return (offen / TARGET_SAMPLE_RATE) * 1000;
  }

  /** Nullt die Chunks aktiv und setzt den Puffer zurück. */
  private leeren(): void {
    for (const chunk of this.chunks) {
      chunk.fill(0);
    }
    this.chunks = [];
    this.samples = 0;
    this.naht = null;
  }

  private istUeberlang(): boolean {
    return this.samples >= this.anschluesse.tuning.maxSpeechDurationS * TARGET_SAMPLE_RATE;
  }

  private kopie(anzahl: number): ArrayBuffer {
    const combined = new Int16Array(anzahl);
    let offset = 0;
    for (const chunk of this.chunks) {
      if (offset >= anzahl) {
        break;
      }
      combined.set(chunk.subarray(0, anzahl - offset), offset);
      offset += chunk.length;
    }
    return combined.buffer;
  }

  /** Nimmt die ersten `anzahl` Abtastwerte heraus und nullt sie im Puffer. */
  private entnimm(anzahl: number): ArrayBuffer {
    const kopf = this.kopie(anzahl);
    this.entferne(anzahl);
    return kopf;
  }

  private entferne(anzahl: number): void {
    let offen = Math.min(anzahl, this.samples);
    this.samples -= offen;
    while (offen > 0) {
      const chunk = this.chunks[0];
      if (chunk === undefined) {
        return;
      }
      chunk.subarray(0, offen).fill(0);
      if (chunk.length > offen) {
        this.chunks[0] = chunk.subarray(offen);
        return;
      }
      offen -= chunk.length;
      this.chunks.shift();
    }
  }

  /**
   * Sucht ein abgeschlossenes Segment und verschriftet es. True, wenn dahinter
   * schon das nächste stehen kann.
   */
  private async schneideSegment(stand: number): Promise<boolean> {
    const { tuning, detectSpeech } = this.anschluesse;
    const dauer = this.samples / TARGET_SAMPLE_RATE;
    if (dauer < (tuning.minSpeechDurationMs + tuning.minSilenceDurationMs) / 1000) {
      return false;
    }
    const pcm = this.kopie(this.samples);
    let schnitt: number | null;
    try {
      const abschnitte = await detectSpeech(pcm, false);
      schnitt = findeSegmentende(dauer, abschnitte, tuning);
      if (schnitt === null && this.istUeberlang()) {
        schnitt = await this.schneideUeberlaenge(pcm, abschnitte, stand);
      }
    } catch (error) {
      if (stand === this.stand && this.istUeberlang()) {
        // Ohne Erkennung gibt es keinen Schnitt; wachsen darf der Puffer nicht.
        this.leeren();
        this.anschluesse.onVerlust();
      }
      throw error;
    } finally {
      nulle(pcm);
    }
    if (schnitt === null || stand !== this.stand) {
      return false;
    }
    await this.verschrifte(this.entnimm(Math.round(schnitt * TARGET_SAMPLE_RATE)), stand);
    return true;
  }

  /**
   * Höchstlänge ohne Segmentende: liefert den Schnitt in einer kurzen Pause oder
   * null, wenn der Puffer hier schon gekürzt wurde. In jedem Fall ist er danach
   * wieder kürzer als die Höchstlänge.
   */
  private async schneideUeberlaenge(
    pcm: ArrayBuffer,
    abschnitte: readonly VadSegment[],
    stand: number,
  ): Promise<number | null> {
    const { tuning, detectSpeech } = this.anschluesse;
    const dauer = this.samples / TARGET_SAMPLE_RATE;
    if (sprachdauerMs(abschnitte) < tuning.minSpeechDurationMs) {
      // Nur Stille oder ein Geräusch, kein Text. Am Ende kann gerade ein Wort
      // beginnen, das für den VAD noch zu kurz ist: das jüngste Stück bleibt.
      const rest = (tuning.minSpeechDurationMs + tuning.minSilenceDurationMs) / 1000;
      this.entferne(Math.round((dauer - rest) * TARGET_SAMPLE_RATE));
      return null;
    }
    const fein = await detectSpeech(pcm, true);
    if (stand !== this.stand) {
      return null;
    }
    const beginn = (fein[0] ?? abschnitte[0])?.t0 ?? 0;
    if (beginn / 100 >= MAX_VORLAUF_S) {
      this.entferne(Math.round((beginn / 100 - VORLAUF_S) * TARGET_SAMPLE_RATE));
      return null;
    }
    const pause = besteSprechpause(dauer, fein, tuning);
    if (pause === null) {
      await this.schneideImRedefluss(pcm, stand);
    }
    return pause;
  }

  /** Verschriftet das Fenster und behält, was hinter dem letzten sicheren Wort liegt. */
  private async schneideImRedefluss(pcm: ArrayBuffer, stand: number): Promise<void> {
    const { transcribeWoerter } = this.anschluesse;
    let ergebnis: { woerter: Wort[]; durationMs: number };
    try {
      ergebnis = await this.mitZweitemVersuch(() => transcribeWoerter(pcm), stand);
    } catch (error) {
      if (stand === this.stand) {
        this.leeren();
      }
      throw error;
    }
    if (stand !== this.stand) {
      return;
    }
    const { text, schnitt, naht } = teileFenster(
      ergebnis.woerter,
      this.samples / TARGET_SAMPLE_RATE,
    );
    this.entferne(Math.round(schnitt * TARGET_SAMPLE_RATE));
    this.melde(text, ergebnis.durationMs, schnitt * 1000);
    this.naht = naht;
  }

  private async verschrifte(pcm: ArrayBuffer, stand: number): Promise<void> {
    const { transcribe } = this.anschluesse;
    this.inArbeit = pcm.byteLength / 2;
    try {
      const { text, durationMs } = await this.mitZweitemVersuch(() => transcribe(pcm), stand);
      if (stand === this.stand) {
        this.melde(text, durationMs, (pcm.byteLength / 2 / TARGET_SAMPLE_RATE) * 1000);
      }
    } finally {
      nulle(pcm);
      this.inArbeit = 0;
    }
  }

  /** Speicher- oder Grafikengpässe gehen oft vorbei; erst danach fehlt ein Stück. */
  private async mitZweitemVersuch<T>(schritt: () => Promise<T>, stand: number): Promise<T> {
    try {
      return await schritt().catch((error: unknown) => {
        if (stand !== this.stand) {
          throw error;
        }
        return schritt();
      });
    } catch (error) {
      if (stand === this.stand) {
        this.naht = null;
        this.anschluesse.onVerlust();
      }
      throw error;
    }
  }

  private melde(text: string, durationMs: number, audioMs: number): void {
    const neu = this.bereinige(text);
    if (neu.length > 0) {
      this.anschluesse.onTranscript({ text: neu, durationMs, audioMs });
    } else {
      this.anschluesse.onSilence();
    }
  }

  /** Nimmt aus dem ersten Text nach einem Schnitt im Redefluss, was schon da ist. */
  private bereinige(text: string): string {
    const { naht } = this;
    this.naht = null;
    return naht === null ? text : ohneVorlauf(text, naht);
  }
}
