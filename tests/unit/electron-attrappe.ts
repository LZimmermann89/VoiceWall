/**
 * Electron-Attrappe fuer Tests, die FlowController und Orchestrator ohne
 * Fenster, Tray, Mikrofon und Engine-Prozess laufen lassen. Einbinden mit
 *
 *   vi.mock('electron', async () => (await import('./electron-attrappe')).electron);
 *
 * Nachgebildet ist nur, was der Diktat-Ablauf benutzt. `zustand` haelt fest,
 * was der Code tut, und steuert die Zeitpunkte, an denen Aufnahmefenster und
 * Engine bereit werden.
 */
import { EventEmitter } from 'node:events';

type Rueckruf = (...argumente: unknown[]) => unknown;

/** Nur das Ereignisargument, das die Handler ohnehin nicht auswerten. */
export const EREIGNIS = {};

export const zustand = {
  kuerzel: new Map<string, () => void>(),
  /** ipcMain.on */
  ipc: new Map<string, Rueckruf>(),
  /** ipcMain.handle */
  handler: new Map<string, Rueckruf>(),
  /** powerMonitor.on (lock-screen, suspend) */
  energie: new Map<string, () => void>(),
  zwischenablage: '',
  schreibfehler: null as Error | null,
  /** Alle Anzeige-Zustaende des Overlays in Reihenfolge. */
  overlay: [] as unknown[],
  /** Beschriftung des obersten Eintrags im Tray-Menue. */
  trayEintrag: '',
  aufnahmefenster: [] as Fenster[],
  /** Neue Aufnahmefenster bleiben im Ladezustand, bis `fertigGeladen` kommt. */
  aufnahmefensterLaedt: false,
  engines: [] as EngineProzess[],
  /** Neue Engines warten auf `bereit()`, statt sich sofort zu melden. */
  engineLaedt: false,
  /** Abschluesse (flush) warten auf `abgeschlossen()`. */
  abschlussWartet: false,
};

export function setzeAttrappeZurueck(): void {
  for (const sammlung of [zustand.kuerzel, zustand.ipc, zustand.handler, zustand.energie]) {
    sammlung.clear();
  }
  Object.assign(zustand, {
    zwischenablage: 'VORHER',
    schreibfehler: null,
    overlay: [],
    trayEintrag: '',
    aufnahmefenster: [],
    aufnahmefensterLaedt: false,
    engines: [],
    engineLaedt: false,
    abschlussWartet: false,
  });
}

/**
 * Fenster. Das Aufnahmefenster (capture.html) verhaelt sich zum Main-Prozess
 * wie das echte: Vor dem Laden gehen Nachrichten verloren, danach oeffnet
 * capture:start das Mikrofon und meldet capture:started.
 */
export class Fenster extends EventEmitter {
  private laedt = false;
  private zerstoert = false;
  private istAufnahmefenster = false;
  /** Zahl der angekommenen Startbefehle. */
  starts = 0;
  mikrofonOffen = false;

  readonly webContents = Object.assign(new EventEmitter(), {
    isLoading: (): boolean => this.laedt,
    send: (kanal: string, inhalt?: unknown): void => {
      if (this.zerstoert) {
        throw new TypeError('Object has been destroyed');
      }
      if (this.istAufnahmefenster) {
        this.empfange(kanal);
      } else if (kanal === 'overlay:state') {
        zustand.overlay.push(inhalt);
      }
    },
  });

  private empfange(kanal: string): void {
    if (this.laedt) {
      return;
    }
    if (kanal === 'capture:start') {
      this.starts += 1;
      this.mikrofonOffen = true;
      zustand.ipc.get('capture:started')?.(EREIGNIS);
    } else if (kanal === 'capture:stop') {
      this.mikrofonOffen = false;
    }
  }

  fertigGeladen(): void {
    this.laedt = false;
    this.webContents.emit('did-finish-load');
  }

  loadFile = (pfad: string): Promise<void> => {
    if (pfad.endsWith('capture.html')) {
      this.istAufnahmefenster = true;
      this.laedt = zustand.aufnahmefensterLaedt;
      zustand.aufnahmefenster.push(this);
    }
    return Promise.resolve();
  };
  loadURL = (pfad: string): Promise<void> => this.loadFile(pfad);
  isDestroyed = (): boolean => this.zerstoert;
  destroy = (): void => {
    this.zerstoert = true;
    this.mikrofonOffen = false;
    this.emit('closed');
  };
  isVisible = (): boolean => false;
  setAlwaysOnTop = (): void => undefined;
  setVisibleOnAllWorkspaces = (): void => undefined;
  setBounds = (): void => undefined;
  showInactive = (): void => undefined;
  hide = (): void => undefined;
}

/** Engine-Prozess: antwortet auf init und flush, sonst nur Protokoll. */
export class EngineProzess extends EventEmitter {
  readonly stdout = new EventEmitter();
  readonly stderr = new EventEmitter();
  /** Noch nicht beantwortete Abschluesse. */
  private readonly offen: string[] = [];
  beendet = false;

  postMessage = (befehl: { type: string; requestId?: string }): void => {
    if (befehl.type === 'init' && !zustand.engineLaedt) {
      queueMicrotask(this.bereit);
    }
    if (befehl.type === 'flush' && befehl.requestId !== undefined) {
      this.offen.push(befehl.requestId);
      if (!zustand.abschlussWartet) {
        queueMicrotask(this.abgeschlossen);
      }
    }
  };
  /** Beantwortet den aeltesten offenen Abschluss. */
  abgeschlossen = (): void => {
    const requestId = this.offen.shift();
    if (requestId !== undefined) {
      this.emit('message', { type: 'flush-done', requestId });
    }
  };
  bereit = (): void => {
    if (!this.beendet) {
      this.emit('message', { type: 'ready' });
    }
  };
  verschriftet = (text: string): void => {
    this.emit('message', { type: 'transcript', text, durationMs: 10, audioMs: 1000 });
  };
  abgestuerzt = (): void => {
    this.beendet = true;
    this.emit('exit', 1);
  };
  kill = (): boolean => {
    if (!this.beendet) {
      this.beendet = true;
      this.emit('exit', 0);
    }
    return true;
  };
}

class Tray {
  setToolTip = (): void => undefined;
  setContextMenu = (menue: readonly { label?: string }[]): void => {
    zustand.trayEintrag = menue[0]?.label ?? '';
  };
  setImage = (): void => undefined;
  destroy = (): void => undefined;
}

export const electron = {
  app: { isPackaged: false },
  BrowserWindow: Fenster,
  Tray,
  Menu: { buildFromTemplate: (vorlage: unknown): unknown => vorlage },
  nativeImage: {
    createEmpty: (): object => ({
      addRepresentation: (): void => undefined,
      setTemplateImage: (): void => undefined,
    }),
  },
  screen: {
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }),
  },
  powerMonitor: {
    on: (ereignis: string, rueckruf: () => void): void => {
      zustand.energie.set(ereignis, rueckruf);
    },
  },
  shell: {},
  systemPreferences: { isTrustedAccessibilityClient: (): boolean => true },
  utilityProcess: {
    fork: (): EngineProzess => {
      const prozess = new EngineProzess();
      zustand.engines.push(prozess);
      return prozess;
    },
  },
  ipcMain: {
    handle: (kanal: string, rueckruf: Rueckruf): void => {
      zustand.handler.set(kanal, rueckruf);
    },
    on: (kanal: string, rueckruf: Rueckruf): void => {
      zustand.ipc.set(kanal, rueckruf);
    },
  },
  globalShortcut: {
    register: (kuerzel: string, rueckruf: () => void): boolean => {
      zustand.kuerzel.set(kuerzel, rueckruf);
      return true;
    },
    unregisterAll: (): void => {
      zustand.kuerzel.clear();
    },
  },
  clipboard: {
    readText: (): Promise<string> => Promise.resolve(zustand.zwischenablage),
    writeText: (text: string): Promise<void> => {
      if (zustand.schreibfehler !== null) {
        return Promise.reject(zustand.schreibfehler);
      }
      zustand.zwischenablage = text;
      return Promise.resolve();
    },
  },
};
