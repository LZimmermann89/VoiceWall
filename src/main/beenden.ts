/**
 * Fragt nach, bevor die App mitten in einem Diktat endet: Was noch nicht
 * erkannt ist, waere sonst ohne Rueckfrage weg.
 */
export interface BeendenWaechter {
  /** Fuer `before-quit`: false haelt das Beenden auf und stellt die Frage. */
  readonly darfBeenden: () => boolean;
  /** Ab jetzt nicht mehr fragen (der Rechner faehrt herunter). */
  readonly ohneFrage: () => void;
}

export function createBeendenWaechter(deps: {
  readonly istBeschaeftigt: () => boolean;
  /** Stellt die Frage; true heisst: verwerfen und beenden. */
  readonly frage: () => Promise<boolean>;
  readonly beende: () => void;
}): BeendenWaechter {
  let entschieden = false;
  let frageOffen = false;

  const stelleFrage = async (): Promise<void> => {
    frageOffen = true;
    try {
      entschieden = await deps.frage();
    } finally {
      frageOffen = false;
    }
    if (entschieden) {
      deps.beende();
    }
  };

  return {
    darfBeenden: () => {
      if (entschieden || !deps.istBeschaeftigt()) {
        return true;
      }
      if (!frageOffen) {
        void stelleFrage();
      }
      return false;
    },
    ohneFrage: () => {
      entschieden = true;
    },
  };
}
