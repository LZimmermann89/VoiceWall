/** Dauer als Minuten und Sekunden, z. B. 135 als "2:15". */
export function minutenUndSekunden(sekunden: number): string {
  const ganze = Math.max(0, Math.round(sekunden));
  return `${String(Math.floor(ganze / 60))}:${String(ganze % 60).padStart(2, '0')}`;
}
