/**
 * Lebenszeichen der Engine: Es kommt nur, solange der Prozess Rechenzeit
 * verbraucht. Ein haengender Prozess darf nicht wie ein rechnender aussehen.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FORTSCHRITT_TAKT_MS,
  Fortschrittsmelder,
  RECHENZEIT_SCHWELLE_MS,
} from '../../src/main/whisper/fortschritt';

describe('Fortschrittsmelder', () => {
  let rechenzeit = 0;
  let meldungen = 0;
  let melder: Fortschrittsmelder;
  /** Laesst Takte vergehen, in denen je `verbrauch` Millisekunden gerechnet wird. */
  const takte = (anzahl: number, verbrauch: number): void => {
    for (let i = 0; i < anzahl; i += 1) {
      rechenzeit += verbrauch;
      vi.advanceTimersByTime(FORTSCHRITT_TAKT_MS);
    }
  };

  beforeEach(() => {
    vi.useFakeTimers();
    rechenzeit = 0;
    meldungen = 0;
    melder = new Fortschrittsmelder(
      () => rechenzeit,
      () => {
        meldungen += 1;
      },
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('meldet je Takt, solange gerechnet wird, und schweigt im Stillstand', () => {
    melder.beginne();
    takte(3, RECHENZEIT_SCHWELLE_MS);
    expect(meldungen).toBe(3);
    takte(5, RECHENZEIT_SCHWELLE_MS - 1);
    expect(meldungen).toBe(3);
    takte(1, 100);
    expect(meldungen).toBe(4);
  });

  it('zaehlt nur Rechenzeit ab dem Beginn des Wartens', () => {
    rechenzeit = 90_000;
    melder.beginne();
    takte(2, 0);
    expect(meldungen).toBe(0);
  });

  it('misst bis zum letzten offenen Abschluss und dann nicht mehr', () => {
    melder.beginne();
    melder.beginne();
    melder.beende();
    takte(1, 100);
    expect(meldungen).toBe(1);
    melder.beende();
    expect(vi.getTimerCount()).toBe(0);
    takte(2, 100);
    expect(meldungen).toBe(1);
  });
});
