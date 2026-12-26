/**
 * Beenden mitten in einem Diktat: Erst fragen, dann beenden. Ohne laufendes
 * Diktat, nach der Entscheidung und beim Herunterfahren fragt niemand.
 */
import { describe, expect, it, vi } from 'vitest';
import { createBeendenWaechter } from '../../src/main/beenden';

function baue(beschaeftigt: boolean) {
  const antworten: ((verwerfen: boolean) => void)[] = [];
  const zustand = { beschaeftigt };
  const beende = vi.fn();
  const waechter = createBeendenWaechter({
    istBeschaeftigt: () => zustand.beschaeftigt,
    frage: () =>
      new Promise((antwort) => {
        antworten.push(antwort);
      }),
    beende,
  });
  return { waechter, antworten, beende, zustand };
}

const ruhe = (): Promise<void> => new Promise((weiter) => setTimeout(weiter, 0));

describe('Beenden mit Rueckfrage', () => {
  it('ohne laufendes Diktat endet die App sofort', () => {
    const { waechter, antworten } = baue(false);
    expect(waechter.darfBeenden()).toBe(true);
    expect(antworten).toHaveLength(0);
  });

  it('"Diktat fertigstellen" haelt das Beenden auf, das naechste Mal fragt sie wieder', async () => {
    const { waechter, antworten, beende, zustand } = baue(true);
    expect(waechter.darfBeenden()).toBe(false);
    antworten[0]?.(false);
    await ruhe();
    expect(beende).not.toHaveBeenCalled();
    expect(waechter.darfBeenden()).toBe(false);
    expect(antworten).toHaveLength(2);
    antworten[1]?.(false);
    await ruhe();
    zustand.beschaeftigt = false;
    expect(waechter.darfBeenden()).toBe(true);
  });

  it('"Verwerfen und beenden" beendet ohne zweite Frage', async () => {
    const { waechter, antworten, beende } = baue(true);
    waechter.darfBeenden();
    antworten[0]?.(true);
    await ruhe();
    expect(beende).toHaveBeenCalledOnce();
    expect(waechter.darfBeenden()).toBe(true);
    expect(antworten).toHaveLength(1);
  });

  it('mehrfaches Beenden stellt die Frage nur einmal', () => {
    const { waechter, antworten } = baue(true);
    expect(waechter.darfBeenden()).toBe(false);
    expect(waechter.darfBeenden()).toBe(false);
    expect(antworten).toHaveLength(1);
  });

  it('faehrt der Rechner herunter, wird nicht gefragt', () => {
    const { waechter, antworten } = baue(true);
    waechter.ohneFrage();
    expect(waechter.darfBeenden()).toBe(true);
    expect(antworten).toHaveLength(0);
  });
});
