/**
 * Lebenszeichen der Engine, waehrend der Main-Prozess auf den Abschluss eines
 * Diktats wartet.
 *
 * whisper.cpp meldet innerhalb eines Abschnitts keinen Fortschritt, und auf
 * einem langsamen Rechner dauert schon einer Minuten. Ob die Engine noch
 * arbeitet, zeigt ihre verbrauchte Rechenzeit: Waechst sie, wird gerechnet;
 * steht sie, haengt der Prozess.
 */

/** Abstand der Messungen. */
export const FORTSCHRITT_TAKT_MS = 1000;
/**
 * Rechenzeit je Takt, ab der die Engine als rechnend gilt. Im Leerlauf bleibt
 * sie unter 1 ms, beim Verschriften liegt sie auch auf der Grafikkarte bei
 * 80 ms und mehr.
 */
export const RECHENZEIT_SCHWELLE_MS = 5;

export class Fortschrittsmelder {
  private offen = 0;
  private stand = 0;
  private takt: NodeJS.Timeout | null = null;

  constructor(
    /** Bisher verbrauchte Rechenzeit des Prozesses in Millisekunden. */
    private readonly rechenzeitMs: () => number,
    private readonly melde: () => void,
  ) {}

  /** Ein weiterer Abschluss wird erwartet. */
  beginne(): void {
    this.offen += 1;
    if (this.takt !== null) {
      return;
    }
    this.stand = this.rechenzeitMs();
    this.takt = setInterval(() => {
      const jetzt = this.rechenzeitMs();
      if (jetzt - this.stand >= RECHENZEIT_SCHWELLE_MS) {
        this.melde();
      }
      this.stand = jetzt;
    }, FORTSCHRITT_TAKT_MS);
  }

  /** Ein Abschluss ist erledigt; ohne weitere endet die Messung. */
  beende(): void {
    this.offen -= 1;
    if (this.offen === 0 && this.takt !== null) {
      clearInterval(this.takt);
      this.takt = null;
    }
  }
}
