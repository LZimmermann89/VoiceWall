/**
 * Fragt, welches Programm gerade vorn ist. Der FlowController merkt sich die
 * Antwort beim Stopp und vergleicht sie, wenn die Erkennung lange gebraucht
 * hat: Wer inzwischen in einem anderen Programm arbeitet, soll den Text nicht
 * dort hineingetippt bekommen.
 *
 * Verglichen wird nur eine Kennung (macOS: Programm, Windows: Fenster). Namen
 * und Fenstertitel werden weder gelesen noch protokolliert.
 *
 * Sicherheitsregel wie bei den Paste-Adaptern: execFile mit festen Literalen,
 * keine Interpolation. Auf macOS braucht die Abfrage keine Freigabe.
 */
import { execFile } from 'node:child_process';

/** Kennung des vordersten Programms oder null, wenn sie nicht zu ermitteln ist. */
export type VordergrundAbfrage = () => Promise<string | null>;

const FRIST_MS = 5000;

/** Statisches PowerShell-Kommando: Nummer des vordersten Fensters. */
const VORDERGRUND_COMMAND =
  'Add-Type -Name Fenster -Namespace VoiceWall -MemberDefinition \'[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();\'; [VoiceWall.Fenster]::GetForegroundWindow().ToInt64()';

function frage(
  programm: string,
  argumente: readonly string[],
  gueltig: RegExp,
): Promise<string | null> {
  return new Promise((antwort) => {
    execFile(
      programm,
      [...argumente],
      { timeout: FRIST_MS, windowsHide: true },
      (error, stdout) => {
        const kennung = stdout.trim();
        antwort(error === null && gueltig.test(kennung) ? kennung : null);
      },
    );
  });
}

/** Waehlt die Abfrage fuer die Plattform; null, wo es keine gibt (Linux). */
export function createVordergrundAbfrage(platform: NodeJS.Platform): VordergrundAbfrage | null {
  switch (platform) {
    case 'darwin':
      return () => frage('/usr/bin/lsappinfo', ['front'], /^ASN:0x[0-9a-f]+-0x[0-9a-f]+:?$/i);
    case 'win32':
      return () =>
        frage(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-ExecutionPolicy',
            'Bypass',
            '-Command',
            VORDERGRUND_COMMAND,
          ],
          // 0 heisst: Gerade ist kein Fenster vorn.
          /^-?[1-9]\d*$/,
        );
    default:
      return null;
  }
}
