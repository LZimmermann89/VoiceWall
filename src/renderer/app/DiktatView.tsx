/**
 * Ansicht "Diktat": der operative Kopfbereich der Verwaltung. Buendelt
 * die bisherige Hauptansicht-Funktionalitaet (Aufnahme-Status, letztes Diktat
 * mit Kopieren-Knopf, Hotkey-Anzeige und -Aenderung, Zwischenablage-Schalter,
 * Testaufnahme als Funktionsbeleg) als eigene Ansicht neben dem Register.
 *
 * Aufbau wie ein nummeriertes Pruefprotokoll (Diktat, Status, Funktionsbeleg).
 * Genau eine sichtbare H1 traegt die App-Shell; hier nur H2/H3.
 */
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import type { CompanyListView } from '../../shared/company';
import type { AppStatus, ModelProgress, SystemInfo, TranscriptPayload } from '../../shared/schema';
import type { Ersetzung } from '../../shared/vokabular';
import type { Kontakt } from '../../shared/mailbefehl';
import { zieleFuerPlattform } from '../../shared/zielanwendung';
import { formatAccelerator, formatBytes } from './format';
import { useSprache } from './i18n';
import { useToast } from './Toasts';

interface TranscriptLine {
  readonly text: string;
  readonly durationMs: number;
  readonly audioMs: number;
}

/** Deterministischer Vergleichsstand des Wörterbuch-Editors. */
function vokabularStand(begriffe: readonly string[], ersetzungen: readonly Ersetzung[]): string {
  return JSON.stringify({
    begriffe,
    ersetzungen: ersetzungen.map((regel) => ({ von: regel.von, zu: regel.zu })),
  });
}

interface DiktatViewProps {
  readonly status: AppStatus | null;
  readonly companies: CompanyListView | null;
  readonly progress: ModelProgress | null;
  readonly systemInfo: SystemInfo | null;
  readonly onRefreshStatus: () => Promise<void>;
  readonly onRefreshCompanies: () => Promise<void>;
}

export function DiktatView(props: DiktatViewProps): ReactElement {
  const { status, companies, progress, systemInfo, onRefreshStatus, onRefreshCompanies } = props;
  const { sprache: uiSprache, texte } = useSprache();
  const t = texte.diktat;
  // Sofortmeldungen: Fehler jeder Aktion und der Wörterbuch-Ausgang
  // erscheinen zusätzlich als Toast (die Inline-Anzeigen bleiben erhalten).
  const { showError, showSuccess } = useToast();

  const [transcripts, setTranscripts] = useState<TranscriptLine[]>([]);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hotkeyInput, setHotkeyInput] = useState('');
  const [notizHotkeyInput, setNotizHotkeyInput] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const levelDecay = useRef<number | null>(null);

  // Fach-Woerterbuch der aktiven Firma (Stufe 1).
  const [begriffe, setBegriffe] = useState<string[]>([]);
  const [ersetzungen, setErsetzungen] = useState<Ersetzung[]>([]);
  const [begriffInput, setBegriffInput] = useState('');
  const [vonInput, setVonInput] = useState('');
  const [zuInput, setZuInput] = useState('');
  const [vokabularError, setVokabularError] = useState<string | null>(null);
  const [vokabularNotice, setVokabularNotice] = useState<string | null>(null);
  // Zuletzt geladener/gespeicherter Stand: Grundlage der sichtbaren
  // "noch nicht gespeichert"-Warnung (Praxistest-Befund: Eintraege
  // WIRKEN nach "Hinzufügen" gespeichert, sind es aber erst nach
  // "Wörterbuch speichern").
  const [gespeicherterStand, setGespeicherterStand] = useState<string>(vokabularStand([], []));

  // Kontaktverzeichnis der aktiven Firma (Empfaenger des Mail-Befehls).
  const [kontakte, setKontakte] = useState<Kontakt[]>([]);
  const [kontaktNameInput, setKontaktNameInput] = useState('');
  const [kontaktAdresseInput, setKontaktAdresseInput] = useState('');
  const [kontakteError, setKontakteError] = useState<string | null>(null);
  const [kontakteNotice, setKontakteNotice] = useState<string | null>(null);
  const [kontakteStand, setKontakteStand] = useState<string>('[]');

  useEffect(() => {
    const offTranscript = window.voicewall.onTranscript((payload: TranscriptPayload) => {
      setTranscripts((previous) => [
        ...previous,
        { text: payload.text, durationMs: payload.durationMs, audioMs: payload.audioMs },
      ]);
    });
    const offLevel = window.voicewall.onAudioLevel(({ rms }) => {
      setLevel(rms);
    });
    const offError = window.voicewall.onError(setError);
    return () => {
      offTranscript();
      offLevel();
      offError();
    };
  }, []);

  // Pegel langsam abklingen lassen, damit die Anzeige nicht springt.
  useEffect(() => {
    levelDecay.current = window.setInterval(() => {
      setLevel((current) => (current > 0.001 ? current * 0.8 : 0));
    }, 150);
    return () => {
      if (levelDecay.current !== null) {
        window.clearInterval(levelDecay.current);
      }
    };
  }, []);

  // Vokabular der aktiven Firma laden (bei Firmenwechsel neu).
  const aktiveFirma = companies?.aktiveFirma ?? null;
  useEffect(() => {
    let cancelled = false;
    setVokabularError(null);
    setVokabularNotice(null);
    setKontakteError(null);
    setKontakteNotice(null);
    if (aktiveFirma === null) {
      setBegriffe([]);
      setErsetzungen([]);
      setGespeicherterStand(vokabularStand([], []));
      setKontakte([]);
      setKontakteStand('[]');
      return;
    }
    void window.voicewall.getKontakte().then((result) => {
      if (cancelled) {
        return;
      }
      if (result.ok) {
        setKontakte([...result.kontakte.kontakte]);
        setKontakteStand(JSON.stringify(result.kontakte.kontakte));
      } else {
        setKontakteError(result.message);
      }
    });
    void window.voicewall.getVokabular().then((result) => {
      if (cancelled) {
        return;
      }
      if (result.ok) {
        setBegriffe([...result.vokabular.begriffe]);
        setErsetzungen([...result.vokabular.ersetzungen]);
        setGespeicherterStand(
          vokabularStand(result.vokabular.begriffe, result.vokabular.ersetzungen),
        );
      } else {
        setVokabularError(result.message);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [aktiveFirma]);

  const runAction = useCallback(
    async (action: () => Promise<{ ok: boolean; message?: string }>) => {
      setBusy(true);
      setError(null);
      try {
        const result = await action();
        if (!result.ok && result.message !== undefined) {
          setError(result.message);
          // Sofort sichtbar, unabhaengig von der Scroll-Position.
          showError(result.message);
        }
      } finally {
        setBusy(false);
        await onRefreshStatus();
      }
    },
    [onRefreshStatus, showError],
  );

  const modelsReady = status?.modelsReady ?? false;
  const engineReady = status?.engineReady ?? false;
  const dictationActive = status?.dictationActive ?? false;
  // Diktat und Testaufnahme teilen sich das Mikrofon: Die Knoepfe ruhen so lange.
  const diktatLaeuft = (status?.flowState ?? 'idle') !== 'idle';
  const hotkey = status?.hotkey ?? null;
  const notizHotkey = status?.notizHotkey ?? null;
  const accessibility = status?.accessibility ?? 'not-applicable';
  const lastTranscript = status?.lastTranscript ?? null;
  const clipboardRestoreEnabled = status?.clipboardRestoreEnabled ?? true;
  const aufbereitung = status?.aufbereitung ?? {
    zeichensetzung: true,
    fuellwoerterEntfernen: true,
    wortdopplungenEntfernen: false,
    sprachkommandos: false,
    zielanwendung: false,
    zielanwendungStarten: false,
    mailbefehl: false,
  };
  const flowState = status?.flowState ?? 'idle';
  const platform = systemInfo?.platform ?? 'darwin';
  const hasCompany = (companies?.firmen.length ?? 0) > 0;
  // Sichtbare Warnung fuer ungespeicherte Woerterbuch-Aenderungen.
  const vokabularDirty = vokabularStand(begriffe, ersetzungen) !== gespeicherterStand;
  const levelBucket = Math.min(20, Math.round(Math.min(1, level * 1.4) * 20));

  return (
    <div className="view-body">
      <h2 className="view-title" tabIndex={-1}>
        {t.titel}
      </h2>
      <p className="lede">{t.lede}</p>

      {/* 01 Systemweites Diktat ---------------------------------------- */}
      <section className="main-section" aria-label={t.abschnittDiktatAria}>
        <div className="section-head">
          <span className="section-no">01</span>
          <h3>{t.abschnittDiktat}</h3>
        </div>
        <ul className="status-list">
          <li>
            {t.hotkeyZeile}{' '}
            <strong className="mono" data-testid="hotkey-current">
              {hotkey?.accelerator ?? t.hotkeyUnbekannt}
            </strong>{' '}
            {hotkey !== null && (
              <span className="notice">
                ({formatAccelerator(hotkey.accelerator, platform, uiSprache)}
                {') '}
              </span>
            )}
            {hotkey !== null && !hotkey.registered && (
              <span className="warn-text" data-testid="hotkey-conflict">
                {t.hotkeyKonflikt}
              </span>
            )}
          </li>
          <li>
            {t.notizZeile}{' '}
            <strong className="mono" data-testid="notiz-hotkey-current">
              {notizHotkey?.accelerator ?? t.notizNichtVergeben}
            </strong>{' '}
            {notizHotkey?.accelerator != null && (
              <span className="notice">
                ({formatAccelerator(notizHotkey.accelerator, platform, uiSprache)}
                {') '}
              </span>
            )}
            {notizHotkey?.accelerator != null && !notizHotkey.registered && (
              <span className="warn-text" data-testid="notiz-hotkey-conflict">
                {t.hotkeyKonflikt}
              </span>
            )}
          </li>
          <li>
            {t.zustandZeile}{' '}
            <strong data-testid="flow-state">{texte.format.flowState[flowState]}</strong>
          </li>
        </ul>
        <div className="actions">
          <label htmlFor="hotkey-input">{t.neueKombination}</label>
          <input
            id="hotkey-input"
            type="text"
            value={hotkeyInput}
            placeholder={t.hotkeyPlatzhalter}
            onChange={(event) => {
              setHotkeyInput(event.target.value);
            }}
          />
          <button
            type="button"
            disabled={busy || hotkeyInput.trim().length === 0}
            onClick={() => void runAction(() => window.voicewall.setHotkey(hotkeyInput.trim()))}
          >
            {t.hotkeyUebernehmen}
          </button>
        </div>
        <div className="actions">
          <label className="switch-row">
            <input
              type="checkbox"
              checked={clipboardRestoreEnabled}
              disabled={busy}
              onChange={(event) =>
                void runAction(() => window.voicewall.setClipboardRestore(event.target.checked))
              }
            />{' '}
            {t.clipboardWiederherstellen}
          </label>
        </div>
        <h4>{t.notizAbschnitt}</h4>
        <p className="notice">{t.notizErklaerung}</p>
        <div className="actions">
          <label htmlFor="notiz-hotkey-input">{t.notizFeldLabel}</label>
          <input
            id="notiz-hotkey-input"
            type="text"
            value={notizHotkeyInput}
            placeholder={t.notizPlatzhalter}
            onChange={(event) => {
              setNotizHotkeyInput(event.target.value);
            }}
          />
          <button
            type="button"
            data-testid="notiz-hotkey-apply"
            disabled={busy || notizHotkeyInput.trim().length === 0}
            onClick={() =>
              void runAction(() => window.voicewall.setNotizHotkey(notizHotkeyInput.trim()))
            }
          >
            {t.notizUebernehmen}
          </button>{' '}
          <button
            type="button"
            data-testid="notiz-hotkey-clear"
            disabled={busy || notizHotkey?.accelerator == null}
            onClick={() => {
              setNotizHotkeyInput('');
              void runAction(() => window.voicewall.setNotizHotkey(null));
            }}
          >
            {t.notizEntfernen}
          </button>
        </div>
        {accessibility === 'missing' && (
          <div className="accessibility-hint" data-testid="accessibility-hint">
            <p>{t.accessibilityHinweis}</p>
            <button
              type="button"
              disabled={busy}
              data-testid="request-accessibility"
              onClick={() => void runAction(() => window.voicewall.requestAccessibility())}
            >
              {t.freigabeAnfordern}
            </button>{' '}
            <button
              type="button"
              disabled={busy}
              onClick={() => void runAction(() => window.voicewall.openAccessibilitySettings())}
            >
              {t.systemeinstellungen}
            </button>{' '}
            <button
              type="button"
              disabled={busy}
              data-testid="relaunch-app"
              onClick={() => void runAction(() => window.voicewall.relaunchApp())}
            >
              {t.neuStarten}
            </button>
          </div>
        )}
        <h4 className="visually-hidden">{t.letztesDiktat}</h4>
        {lastTranscript === null ? (
          <p className="placeholder" data-testid="last-transcript-empty">
            {t.keinDiktat}
          </p>
        ) : (
          <div className="last-transcript" data-testid="last-transcript">
            <p className="transcript-text">{lastTranscript}</p>
            <div className="actions">
              <button
                type="button"
                disabled={busy}
                data-testid="copy-last-transcript"
                onClick={() =>
                  void runAction(async () => {
                    const result = await window.voicewall.copyLastTranscript();
                    if (result.ok) {
                      setNotice(t.kopiertHinweis);
                    }
                    return result;
                  })
                }
              >
                {t.kopieren}
              </button>
              <button
                type="button"
                disabled={busy || !hasCompany}
                data-testid="save-last-dictate"
                onClick={() =>
                  void runAction(async () => {
                    const result = await window.voicewall.saveLastDictate();
                    if (result.ok) {
                      setNotice(t.gespeichertHinweis(result.pfad));
                      await onRefreshCompanies();
                      return { ok: true as const };
                    }
                    return result;
                  })
                }
              >
                {t.alsDiktatSpeichern}
              </button>
            </div>
          </div>
        )}
        {notice !== null && <p className="notice">{notice}</p>}
      </section>

      {/* 02 Status ----------------------------------------------------- */}
      <section className="main-section" aria-label={t.abschnittStatus}>
        <div className="section-head">
          <span className="section-no">02</span>
          <h3>{t.abschnittStatus}</h3>
        </div>
        <ul className="status-list">
          <li>
            {t.statusEinwilligung}{' '}
            <strong>
              {status?.consentGranted ? t.einwilligungErteilt : t.einwilligungAusstehend}
            </strong>
          </li>
          <li>
            {t.statusMikrofon} <strong>{status?.microphoneState ?? t.mikrofonUnbekannt}</strong>
          </li>
          <li>
            {t.statusDiktatsprache}{' '}
            <strong data-testid="dictation-language">
              {status?.dictationLanguage === 'en' ? t.spracheEnglisch : t.spracheDeutsch}
            </strong>
          </li>
          <li>
            {t.statusModelle}{' '}
            <strong>{modelsReady ? t.modelleVorhanden : t.modelleUnvollstaendig}</strong>
          </li>
          <li>
            {t.statusEngine}{' '}
            <strong>{engineReady ? t.engineBereit : t.engineNichtGestartet}</strong>
          </li>
        </ul>
        {status?.engineHinweis != null && (
          <p className="notice" data-testid="engine-hinweis" aria-live="polite">
            {status.engineHinweis}
          </p>
        )}
        {status?.models.map((model) => (
          <p key={model.id} className="model-line">
            {model.label}:{' '}
            {model.present
              ? t.modellVorhanden
              : t.modellFehlt(formatBytes(model.byteSize, uiSprache))}
          </p>
        ))}
        {progress !== null && !modelsReady && (
          <div aria-live="polite">
            <progress max={100} value={progress.percent ?? 0} aria-label={t.downloadAria} />
            <p className="progress-line">
              {t.progressZeile(
                progress.label,
                formatBytes(progress.receivedBytes, uiSprache),
                progress.totalBytes !== null ? formatBytes(progress.totalBytes, uiSprache) : null,
                progress.percent !== null ? progress.percent.toFixed(0) : null,
              )}
            </p>
          </div>
        )}
      </section>

      {/* 03 Funktionsbeleg --------------------------------------------- */}
      <section className="main-section" aria-label={t.abschnittFunktionsbelegAria}>
        <div className="section-head">
          <span className="section-no">03</span>
          <h3>{t.abschnittFunktionsbeleg}</h3>
        </div>
        <div className="actions">
          <button
            type="button"
            disabled={busy || (status?.consentGranted ?? false)}
            onClick={() => void runAction(() => window.voicewall.grantConsent())}
          >
            {t.einwilligungErteilen}
          </button>
          <button
            type="button"
            disabled={busy || !(status?.consentGranted ?? false) || modelsReady}
            onClick={() => void runAction(() => window.voicewall.prepareModels())}
          >
            {t.modelleLaden}
          </button>
          <button
            type="button"
            disabled={busy || !engineReady || dictationActive || diktatLaeuft}
            onClick={() => void runAction(() => window.voicewall.startDictation())}
          >
            {t.testaufnahmeStarten}
          </button>
          <button
            type="button"
            disabled={busy || !dictationActive || diktatLaeuft}
            onClick={() => void runAction(() => window.voicewall.stopDictation())}
          >
            {t.testaufnahmeStoppen}
          </button>
        </div>
        <p className="notice">{t.lokalHinweis}</p>
        <div className="level-track" aria-hidden="true">
          <div className={`level-fill lvl-${String(levelBucket)}`} data-testid="level-fill" />
        </div>
        {transcripts.length === 0 ? (
          <p className="placeholder" data-testid="transcript-empty">
            {t.keinTranskript}
          </p>
        ) : (
          <ol className="transcript-list" data-testid="transcript-list">
            {transcripts.map((line, index) => (
              <li key={`${String(index)}-${line.text}`}>
                <span className="transcript-text">{line.text}</span>
                <span className="transcript-meta">
                  {t.transkriptMeta(line.durationMs, (line.audioMs / 1000).toFixed(1))}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>

      {/* 04 Wörterbuch und Aufbereitung ---------------------------------- */}
      <section className="main-section" aria-label={t.abschnittWoerterbuch}>
        <div className="section-head">
          <span className="section-no">04</span>
          <h3>{t.abschnittWoerterbuch}</h3>
        </div>
        <p className="notice">{t.woerterbuchHinweis}</p>
        <div className="actions">
          <label className="switch-row">
            <input
              type="checkbox"
              data-testid="switch-zeichensetzung"
              checked={aufbereitung.zeichensetzung}
              disabled={busy}
              onChange={(event) =>
                void runAction(() =>
                  window.voicewall.setAufbereitung({
                    ...aufbereitung,
                    zeichensetzung: event.target.checked,
                  }),
                )
              }
            />{' '}
            {t.zeichensetzungLabel}
          </label>
        </div>
        <div className="actions">
          <label className="switch-row">
            <input
              type="checkbox"
              data-testid="switch-fuellwoerter"
              checked={aufbereitung.fuellwoerterEntfernen}
              disabled={busy}
              onChange={(event) =>
                void runAction(() =>
                  window.voicewall.setAufbereitung({
                    ...aufbereitung,
                    fuellwoerterEntfernen: event.target.checked,
                  }),
                )
              }
            />{' '}
            {t.fuellwoerterLabel}
          </label>
        </div>
        <div className="actions">
          <label className="switch-row">
            <input
              type="checkbox"
              data-testid="switch-wortdopplungen"
              checked={aufbereitung.wortdopplungenEntfernen}
              disabled={busy}
              onChange={(event) =>
                void runAction(() =>
                  window.voicewall.setAufbereitung({
                    ...aufbereitung,
                    wortdopplungenEntfernen: event.target.checked,
                  }),
                )
              }
            />{' '}
            {t.wortdopplungenLabel}
          </label>
        </div>
        <div className="actions">
          <label className="switch-row">
            <input
              type="checkbox"
              data-testid="switch-sprachkommandos"
              checked={aufbereitung.sprachkommandos}
              disabled={busy}
              onChange={(event) =>
                void runAction(() =>
                  window.voicewall.setAufbereitung({
                    ...aufbereitung,
                    sprachkommandos: event.target.checked,
                  }),
                )
              }
            />{' '}
            {t.sprachkommandosLabel}
          </label>
        </div>
        <div className="actions">
          <label className="switch-row">
            <input
              type="checkbox"
              data-testid="switch-zielanwendung"
              checked={aufbereitung.zielanwendung}
              disabled={busy}
              onChange={(event) =>
                void runAction(() =>
                  window.voicewall.setAufbereitung({
                    ...aufbereitung,
                    zielanwendung: event.target.checked,
                  }),
                )
              }
            />{' '}
            {t.zielanwendungLabel}
          </label>
        </div>
        {aufbereitung.zielanwendung && (
          <div className="actions">
            <label className="switch-row">
              <input
                type="checkbox"
                data-testid="switch-zielanwendung-starten"
                checked={aufbereitung.zielanwendungStarten}
                disabled={busy}
                onChange={(event) =>
                  void runAction(() =>
                    window.voicewall.setAufbereitung({
                      ...aufbereitung,
                      zielanwendungStarten: event.target.checked,
                    }),
                  )
                }
              />{' '}
              {t.zielanwendungStartenLabel}
            </label>
          </div>
        )}
        {aufbereitung.zielanwendung && (
          <p className="notice" data-testid="ziel-liste">
            {t.zielanwendungVerfuegbar}{' '}
            {zieleFuerPlattform(platform)
              .map((ziel) => ziel.name)
              .join(', ')}
          </p>
        )}
        <div className="actions">
          <label className="switch-row">
            <input
              type="checkbox"
              data-testid="switch-mailbefehl"
              checked={aufbereitung.mailbefehl}
              disabled={busy}
              onChange={(event) =>
                void runAction(() =>
                  window.voicewall.setAufbereitung({
                    ...aufbereitung,
                    mailbefehl: event.target.checked,
                  }),
                )
              }
            />{' '}
            {t.mailbefehlLabel}
          </label>
        </div>
        <h4>{t.fachwoerterbuchTitel}</h4>
        {!hasCompany ? (
          <p className="placeholder">{t.fachwoerterbuchKeineFirma}</p>
        ) : (
          <>
            <p className="notice">{t.fachwoerterbuchHinweis}</p>
            <p className="notice" data-testid="vocab-erwartung">
              {t.fachwoerterbuchErwartung}
            </p>
            {begriffe.length > 0 && (
              <ul className="status-list" data-testid="vocab-begriffe">
                {begriffe.map((begriff, index) => (
                  <li key={`${String(index)}-${begriff}`}>
                    <span className="mono">{begriff}</span>{' '}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setBegriffe((prev) => prev.filter((_, i) => i !== index));
                      }}
                    >
                      {t.entfernen}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="actions">
              <label htmlFor="vocab-begriff-input">{t.neuerBegriff}</label>
              <input
                id="vocab-begriff-input"
                data-testid="vocab-begriff-input"
                type="text"
                maxLength={80}
                value={begriffInput}
                placeholder={t.begriffPlatzhalter}
                onChange={(event) => {
                  setBegriffInput(event.target.value);
                }}
              />
              <button
                type="button"
                data-testid="vocab-add-begriff"
                disabled={busy || begriffInput.trim().length === 0}
                onClick={() => {
                  setBegriffe((prev) => [...prev, begriffInput.trim()]);
                  setBegriffInput('');
                }}
              >
                {t.hinzufuegen}
              </button>
            </div>
            {ersetzungen.length > 0 && (
              <ul className="status-list" data-testid="vocab-ersetzungen">
                {ersetzungen.map((regel, index) => (
                  <li key={`${String(index)}-${regel.von}`}>
                    <span className="mono">{regel.von}</span> {'->'}{' '}
                    <span className="mono">{regel.zu}</span>{' '}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setErsetzungen((prev) => prev.filter((_, i) => i !== index));
                      }}
                    >
                      {t.entfernen}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="actions">
              <label htmlFor="vocab-von-input">{t.ersetzungVon}</label>
              <input
                id="vocab-von-input"
                data-testid="vocab-von-input"
                type="text"
                maxLength={80}
                value={vonInput}
                placeholder={t.ersetzungVonPlatzhalter}
                onChange={(event) => {
                  setVonInput(event.target.value);
                }}
              />
              <label htmlFor="vocab-zu-input">{t.ersetzungZu}</label>
              <input
                id="vocab-zu-input"
                data-testid="vocab-zu-input"
                type="text"
                maxLength={80}
                value={zuInput}
                placeholder={t.ersetzungZuPlatzhalter}
                onChange={(event) => {
                  setZuInput(event.target.value);
                }}
              />
              <button
                type="button"
                data-testid="vocab-add-ersetzung"
                disabled={busy || vonInput.trim().length === 0}
                onClick={() => {
                  setErsetzungen((prev) => [...prev, { von: vonInput, zu: zuInput }]);
                  setVonInput('');
                  setZuInput('');
                }}
              >
                {t.hinzufuegen}
              </button>
            </div>
            <div className="actions">
              <button
                type="button"
                data-testid="vocab-save"
                disabled={busy}
                onClick={() =>
                  void runAction(async () => {
                    setVokabularError(null);
                    setVokabularNotice(null);
                    const result = await window.voicewall.saveVokabular({
                      begriffe,
                      ersetzungen,
                    });
                    if (result.ok) {
                      setVokabularNotice(t.woerterbuchGespeichert);
                      setGespeicherterStand(vokabularStand(begriffe, ersetzungen));
                      // Erfolg sofort sichtbar bestaetigen.
                      showSuccess(t.woerterbuchGespeichert);
                    } else {
                      setVokabularError(result.message);
                      showError(result.message);
                    }
                    return { ok: true };
                  })
                }
              >
                {t.woerterbuchSpeichern}
              </button>
              {vokabularDirty && (
                <span className="warn-text" data-testid="vocab-dirty" aria-live="polite">
                  {t.woerterbuchUngespeichert}
                </span>
              )}
            </div>
            {vokabularNotice !== null && (
              <p className="notice" data-testid="vocab-notice">
                {vokabularNotice}
              </p>
            )}
            {vokabularError !== null && (
              <p className="warn-text" data-testid="vocab-error">
                {vokabularError}
              </p>
            )}
          </>
        )}

        <h4>{t.kontakteTitel}</h4>
        {!hasCompany ? (
          <p className="placeholder">{t.kontakteKeineFirma}</p>
        ) : (
          <>
            <p className="notice">{t.kontakteHinweis}</p>
            {kontakte.length > 0 ? (
              <ul className="status-list" data-testid="kontakte-liste">
                {kontakte.map((kontakt, index) => (
                  // Der Index als Schluessel ist hier richtig: die Zeilen sind
                  // direkt editierbar, ein Schluessel aus dem Inhalt wuerde das
                  // Feld bei jedem Tastendruck neu aufbauen.
                  <li key={`kontakt-${String(index)}`}>
                    <input
                      type="text"
                      aria-label={t.kontakteNameLabel}
                      data-testid={`kontakt-name-${String(index)}`}
                      maxLength={80}
                      value={kontakt.name}
                      disabled={busy}
                      onChange={(event) => {
                        const wert = event.target.value;
                        setKontakte((prev) =>
                          prev.map((eintrag, i) =>
                            i === index ? { ...eintrag, name: wert } : eintrag,
                          ),
                        );
                      }}
                    />{' '}
                    <input
                      type="email"
                      aria-label={t.kontakteAdresseLabel}
                      data-testid={`kontakt-adresse-${String(index)}`}
                      maxLength={254}
                      value={kontakt.adresse}
                      disabled={busy}
                      onChange={(event) => {
                        const wert = event.target.value;
                        setKontakte((prev) =>
                          prev.map((eintrag, i) =>
                            i === index ? { ...eintrag, adresse: wert } : eintrag,
                          ),
                        );
                      }}
                    />{' '}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setKontakte((prev) => prev.filter((_, i) => i !== index));
                      }}
                    >
                      {t.kontakteEntfernen}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="placeholder">{t.kontakteLeer}</p>
            )}
            <div className="actions">
              <label htmlFor="kontakt-name-input">{t.kontakteNameLabel}</label>
              <input
                id="kontakt-name-input"
                data-testid="kontakt-name-input"
                type="text"
                maxLength={80}
                value={kontaktNameInput}
                onChange={(event) => {
                  setKontaktNameInput(event.target.value);
                }}
              />
              <label htmlFor="kontakt-adresse-input">{t.kontakteAdresseLabel}</label>
              <input
                id="kontakt-adresse-input"
                data-testid="kontakt-adresse-input"
                type="email"
                maxLength={254}
                value={kontaktAdresseInput}
                onChange={(event) => {
                  setKontaktAdresseInput(event.target.value);
                }}
              />
              <button
                type="button"
                data-testid="kontakt-add"
                disabled={
                  busy ||
                  kontaktNameInput.trim().length === 0 ||
                  kontaktAdresseInput.trim().length === 0
                }
                onClick={() => {
                  setKontakte((prev) => [
                    ...prev,
                    { name: kontaktNameInput.trim(), adresse: kontaktAdresseInput.trim() },
                  ]);
                  setKontaktNameInput('');
                  setKontaktAdresseInput('');
                }}
              >
                {t.kontakteHinzufuegen}
              </button>
            </div>
            <div className="actions">
              <button
                type="button"
                data-testid="kontakte-save"
                disabled={busy}
                onClick={() =>
                  void runAction(async () => {
                    setKontakteError(null);
                    setKontakteNotice(null);
                    const result = await window.voicewall.saveKontakte({ kontakte });
                    if (result.ok) {
                      setKontakteNotice(t.kontakteGespeichert);
                      setKontakteStand(JSON.stringify(kontakte));
                      showSuccess(t.kontakteGespeichert);
                    } else {
                      setKontakteError(result.message);
                      showError(result.message);
                    }
                    return { ok: true };
                  })
                }
              >
                {t.kontakteSpeichern}
              </button>
              {JSON.stringify(kontakte) !== kontakteStand && (
                <span className="warn-text" data-testid="kontakte-dirty" aria-live="polite">
                  {t.kontakteNichtGespeichert}
                </span>
              )}
            </div>
            <p className="notice">{t.kontakteImportHinweis}</p>
            <div className="actions">
              <button
                type="button"
                data-testid="kontakte-import"
                disabled={busy}
                onClick={() =>
                  void runAction(async () => {
                    setKontakteError(null);
                    setKontakteNotice(null);
                    const result = await window.voicewall.importKontakteCsv();
                    if (result.ok) {
                      // Nach dem Import den gespeicherten Stand neu laden:
                      // zusammengefuehrt wurde im Main-Prozess.
                      const geladen = await window.voicewall.getKontakte();
                      if (geladen.ok) {
                        setKontakte([...geladen.kontakte.kontakte]);
                        setKontakteStand(JSON.stringify(geladen.kontakte.kontakte));
                      }
                      const meldung = t.kontakteImportErfolg(
                        result.neu,
                        result.aktualisiert,
                        result.verworfen.length,
                      );
                      setKontakteNotice(
                        result.verworfen.length === 0
                          ? meldung
                          : `${meldung} ${result.verworfen.join(' ')}`,
                      );
                      showSuccess(meldung);
                    } else {
                      setKontakteError(result.message);
                      showError(result.message);
                    }
                    return { ok: true };
                  })
                }
              >
                {t.kontakteImport}
              </button>{' '}
              <button
                type="button"
                data-testid="kontakte-export"
                disabled={busy}
                onClick={() => void runAction(() => window.voicewall.exportKontakteCsv())}
              >
                {t.kontakteExport}
              </button>
            </div>
            {kontakteNotice !== null && (
              <p className="notice" data-testid="kontakte-notice">
                {kontakteNotice}
              </p>
            )}
            {kontakteError !== null && (
              <p className="warn-text" data-testid="kontakte-error">
                {kontakteError}
              </p>
            )}
          </>
        )}
      </section>

      {error !== null && (
        <section aria-label={t.fehlerAria} className="error-box" data-testid="error-box">
          <h3>{t.fehlerTitel}</h3>
          <p>{error}</p>
        </section>
      )}
    </div>
  );
}
