/**
 * Abfrage des vordersten Programms: feste Befehle ohne Interpolation, und
 * alles, was keine Kennung ist, gilt als "nicht zu ermitteln".
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Rueckruf = (fehler: Error | null, ausgabe: string) => void;
const execFile = vi.fn();
vi.mock('node:child_process', () => ({ execFile }));

const { createVordergrundAbfrage } = await import('../../src/main/paste/vordergrund');

const antworte = (fehler: Error | null, ausgabe: string): void => {
  execFile.mockImplementation(
    (_programm: string, _argumente: string[], _o: object, r: Rueckruf) => {
      r(fehler, ausgabe);
    },
  );
};

describe('vorderstes Programm', () => {
  beforeEach(() => {
    execFile.mockReset();
  });

  it('macOS: Kennung des Programms, ohne Freigabe', async () => {
    antworte(null, 'ASN:0x0-0x1e01e:\n');
    expect(await createVordergrundAbfrage('darwin')?.()).toBe('ASN:0x0-0x1e01e:');
    expect(execFile.mock.calls[0]?.slice(0, 2)).toEqual(['/usr/bin/lsappinfo', ['front']]);
  });

  it('Windows: Nummer des Fensters', async () => {
    antworte(null, '1311768\r\n');
    expect(await createVordergrundAbfrage('win32')?.()).toBe('1311768');
    expect(execFile.mock.calls[0]?.[0]).toBe('powershell.exe');
  });

  it.each([
    ['darwin', null, '[ NULL ]'],
    ['darwin', null, ''],
    ['darwin', new Error('Zeit abgelaufen'), 'ASN:0x0-0x1e01e:'],
    ['win32', null, '0'],
    ['win32', null, 'Add-Type : Zugriff verweigert'],
  ] as const)(
    '%s ohne brauchbare Antwort (%s, "%s"): nicht zu ermitteln',
    async (system, fehler, ausgabe) => {
      antworte(fehler, ausgabe);
      expect(await createVordergrundAbfrage(system)?.()).toBeNull();
    },
  );

  it('Linux: keine Abfrage', () => {
    expect(createVordergrundAbfrage('linux')).toBeNull();
  });
});
