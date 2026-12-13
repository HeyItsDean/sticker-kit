import { useEffect, useRef, useState } from 'react';
import { emitJourney } from '../journey/events';
import { exportToShare, receiveJourney, sendJourney } from '../journey/track';
import { exportBackup, receiveCollections, runSync, sendCollections, type Library, type Offer, type SyncProgress, type SyncReport } from '@stickerkit/core';
import { makeCode, normalizeCode, pairingPayload } from '../sync/code';
import { qrImage } from '../sync/qr';
import { FIRST_MESSAGE_MS, LINGER_MS, openLink, type Link } from '../sync/link';
import { APP_VERSION } from '../version';
import { openBleLink, type BleAdapter } from '../sync/ble';
import { webBluetooth, webBluetoothAvailable } from '../sync/webBluetooth';
import { runWithResume, MAX_RESUMES } from '../sync/resume';
import { keepAwake } from '../sync/awake';
import { SpeedMeter, formatBytes, formatEta, formatSpeed } from '../sync/speed';
import type { Platform } from '../platform';
import { Dialog } from './Dialog';
import { Icon } from './Icon';
import { QrScanner } from './QrScanner';

interface Props {
  lib: Library;
  platform: Platform;
  /** Whole-library sync (the default), sending some collections once, or receiving them. */
  mode?: { type: 'sync' } | { type: 'send'; ids: string[] } | { type: 'receive' };
  /** Stickers this device had never seen, once they have arrived, so the app can open them as a pack. */
  /** `owned` are stickers received that this device already had: merged into the existing ones, never copied. */
  onReceived?(ids: string[], source: 'sync' | 'send', owned?: string[]): void;
  /** Sending only: show how the pack will open for the person who gets it. */
  onPreview?(collectionIds: string[]): void;
  onClose(): void;
}

type Via = 'internet' | 'bluetooth';

type Phase =
  | { step: 'choose' }
  | { step: 'scanning' }
  | { step: 'waiting'; code: string; host: boolean }
  | { step: 'syncing' }
  | { step: 'offer'; offer: Offer }
  | { step: 'done'; report: SyncReport }
  | { step: 'sent'; message: string }
  | { step: 'error'; message: string; code: string; host: boolean; via: Via };

interface LogLine {
  at: number;
  text: string;
  level: 'info' | 'warn' | 'error';
}

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** What is happening and what has happened, so a stuck sync can be told apart from a slow one. */
function Progress({ now, progress, lines, running, meter, note }: { now: LogLine | undefined; progress: SyncProgress | null; lines: LogLine[]; running: boolean; meter: SpeedMeter; note: string }) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [running]);
  void tick;
  const quiet = running && now ? Math.round((Date.now() - now.at) / 1000) : 0;
  const bytesTotal = progress?.bytesTotal;
  const bytesDone = progress?.bytesDone ?? 0;
  // With picture sizes known, the bar follows bytes, which stays smooth when one file is big.
  const total = bytesTotal || progress?.total;
  const done = bytesTotal ? bytesDone : (progress?.done ?? 0);
  const speed = meter.speed();
  const eta = bytesTotal ? meter.eta(bytesTotal) : null;
  return (
    <>
      {note && <p className="update-status">{note}</p>}
      {progress && !note && <p className="update-status">{progress.text}…</p>}
      {total ? <progress className="bar" aria-label={progress?.text} value={done} max={total} /> : running ? <progress className="bar" aria-label="Working" /> : null}
      {bytesTotal ? (
        <p className="hint">
          {formatBytes(bytesDone)} of {formatBytes(bytesTotal)}
          {speed ? ` · ${formatSpeed(speed)}` : ''}
          {eta !== null ? ` · ${formatEta(eta)}` : ''}
        </p>
      ) : total ? (
        <p className="hint">{progress?.done ?? 0} of {total}</p>
      ) : null}
      {running && quiet >= 10 && !note && <p className="hint">Nothing new for {quiet}s. Slow connection, or the other device is busy.</p>}
      {running && <p className="hint">Keep Sticker Kit open. The screen stays on while this runs.</p>}
      <LogView lines={lines} />
    </>
  );
}

function LogView({ lines }: { lines: LogLine[] }) {
  const [copied, setCopied] = useState(false);
  if (!lines.length) return null;
  // The header says which build and device this log came from, so one pasted log is enough to work from.
  const header = `Sticker Kit ${APP_VERSION} · ${typeof navigator === 'undefined' ? '' : navigator.userAgent}\nOnline: ${typeof navigator === 'undefined' ? '?' : navigator.onLine}`;
  const text = `${header}\n${lines.map((l) => `${clock(l.at)}  ${l.level === 'info' ? '' : `[${l.level}] `}${l.text}`).join('\n')}`;
  return (
    <details className="sync-log">
      <summary>Details ({lines.length})</summary>
      <ol className="sync-log-lines">
        {lines.map((l, i) => (
          <li key={i} className={l.level === 'info' ? undefined : l.level === 'error' ? 'error' : 'hint'}>
            <time>{clock(l.at)}</time> {l.text}
          </li>
        ))}
      </ol>
      <button
        type="button"
        className="button"
        onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => undefined)}
      >
        {copied ? 'Copied' : 'Copy diagnostics'}
      </button>
    </details>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function summary({ stickers, collections, merged, filesReceived, filesSent, filesFailed }: SyncReport) {
  const changed = stickers + collections + merged + filesReceived + filesSent + filesFailed;
  if (!changed) return 'Both devices already match.';
  const parts = [];
  if (filesReceived) parts.push(`received ${plural(filesReceived, 'picture')}`);
  if (filesSent) parts.push(`sent ${plural(filesSent, 'picture')}`);
  if (merged) parts.push(`joined ${plural(merged, 'duplicate')} into one`);
  const left = filesFailed ? ` ${plural(filesFailed, 'picture')} did not arrive intact. Sync again to fetch them.` : '';
  return `Done: ${parts.join(', ') || 'updated your library'}.${left}`;
}

interface ChooseProps {
  via: Via;
  adapter: BleAdapter | null;
  mode: NonNullable<Props['mode']>;
  typed: string;
  setTyped(text: string): void;
  onShow(): void;
  onScan(): void;
  onConnect(): void;
  onVia(via: Via): void;
  /** Hands the stickers over as a file instead (left out when receiving). */
  onFile?(): void;
}

/** First screen: show a code, or scan or type one. Over Bluetooth only the roles this device can play are offered. */
function Choose({ via, adapter, mode, typed, setTyped, onShow, onScan, onConnect, onVia, onFile }: ChooseProps) {
  const bluetooth = via === 'bluetooth' && adapter;
  const canShow = mode.type !== 'receive' && (!bluetooth || adapter.roles.host);
  const canJoin = mode.type === 'send' ? false : !bluetooth || adapter.roles.join;
  const hint = bluetooth
    ? canShow && canJoin
      ? 'Bluetooth, no internet needed. Keep the two devices close. Quickest: show a code on one device and scan it with the other.'
      : canShow
        ? 'Bluetooth, no internet needed. Keep the two devices close. Show the code here, then open Sync on the other device, choose Bluetooth and type it there.'
        : 'Bluetooth, no internet needed. Keep the two devices close. Show the code on your phone (Sync, then Bluetooth), then type it here.'
    : mode.type === 'send'
      ? 'Sent straight to the other device, once. They choose whether to accept.'
      : mode.type === 'receive'
        ? 'Ask the other person to choose Send directly, then scan or type their code.'
        : 'Open this on both devices. Show a code on one, and type it on the other. Your stickers go straight between the two devices.';
  return (
    <>
      <p className="hint">{hint}</p>
      {bluetooth && adapter.needsTap && normalizeCode(typed) && <p className="update-status">Code ready. Tap Connect, then pick the other device from the list.</p>}
      <div className="row">
        {canShow && (
          <button type="button" className="button primary" onClick={onShow}>
            <Icon name="refresh" />
            <span>Show a code</span>
          </button>
        )}
        {canJoin && (
          <button type="button" className={canShow ? 'button' : 'button primary'} onClick={onScan}>
            <Icon name="camera" />
            <span>Scan a code</span>
          </button>
        )}
      </div>
      {canJoin && (
        <>
          <input
            className="field"
            aria-label="Code from the other device"
            placeholder="Or type a code from the other device"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
          {normalizeCode(typed) && (
            <div className="row">
              <button type="button" className="button primary" onClick={onConnect}>
                {bluetooth ? 'Connect over Bluetooth' : 'Connect'}
              </button>
            </div>
          )}
        </>
      )}
      {adapter && (
        <div className="row">
          <button type="button" className="button quiet" onClick={() => onVia(via === 'bluetooth' ? 'internet' : 'bluetooth')}>
            {via === 'bluetooth' ? 'Use the internet instead' : 'No luck connecting? Use Bluetooth'}
          </button>
        </div>
      )}
      {onFile && (
        <div className="row">
          <button type="button" className="button quiet" onClick={onFile}>
            Or send as a file (any app)
          </button>
        </div>
      )}
    </>
  );
}

/** Whether an error is the kind another road (Bluetooth) could get round. */
const connectionTrouble = (message: string) => /direct connection|No other device joined|introduction servers|disconnected|Nothing has arrived|Could not reach|nothing came through|did not answer|got stuck/i.test(message);

/** Pairs with another device by a short code and brings both libraries to the same state. */
export function SyncDialog({ lib, platform, mode = { type: 'sync' }, onReceived, onPreview, onClose }: Props) {
  const [phase, setPhase] = useState<Phase>({ step: 'choose' });
  const [typed, setTyped] = useState('');
  const [via, setVia] = useState<Via>('internet');
  const abort = useRef<AbortController | null>(null);
  const link = useRef<Link | null>(null);
  const answer = useRef<((accept: boolean) => void) | null>(null);
  const release = useRef<(() => void) | null>(null);
  const meter = useRef(new SpeedMeter());
  const send = mode.type === 'send';
  const [lines, setLines] = useState<LogLine[]>([]);
  const [progress, setProgress] = useState<SyncProgress | null>(null);
  const [note, setNote] = useState('');
  const log = (text: string, level: LogLine['level'] = 'info') => setLines((all) => [...all, { at: Date.now(), text, level }]);

  // The browser's own Bluetooth can only look for devices; the Android app can also wait to be found.
  const adapter: BleAdapter | null = platform.bluetooth ?? (webBluetoothAvailable() ? webBluetooth : null);

  useEffect(
    () => () => {
      abort.current?.abort();
      release.current?.();
      void link.current?.close();
    },
    [],
  );

  async function start(code: string, host = false, how: Via = via) {
    abort.current = new AbortController();
    setVia(how);
    const signal = abort.current.signal;
    setLines([]);
    setProgress(null);
    setNote('');
    meter.current.reset();
    log(host ? 'Showing a code, waiting for the other device' : 'Connecting with the code');
    if (how === 'bluetooth') log('Using Bluetooth');
    setPhase({ step: 'waiting', code, host });
    // A phone that dozes off mid-transfer drops the connection, so the screen is held on until this ends.
    release.current?.();
    release.current = keepAwake({ native: platform.keepAwake });
    // The other device's hello is a few bytes. In a full sync and in receiving, silence right after connecting means the
    // route is dead, so it fails fast and tries again. A one-time send waits on a person's answer, so it never does.
    const firstMs = mode.type === 'send' ? undefined : FIRST_MESSAGE_MS;
    const open = (waitMs: number | undefined, attempt: number) =>
      how === 'bluetooth' && adapter
        ? openBleLink({ adapter, role: host ? 'host' : 'join', code, signal, log, timeoutMs: waitMs, reuse: attempt > 0, firstMs })
        : openLink(code, { signal, log, timeoutMs: waitMs, firstMs });
    let finished = false;
    try {
      const onConnected = (l: Link) => {
        link.current = l;
        setNote('');
        setPhase({ step: 'syncing' });
        log('Sync started');
      };
      if (mode.type === 'send') {
        // A one-time send is all-or-nothing, so a dropped connection ends it rather than starting it over.
        const l = await open(undefined, 0);
        onConnected(l);
        try {
          const result = await sendCollections(lib, l.transport, mode.ids, { journey: sendJourney() });
          if (result.accepted) {
            emitJourney({ type: 'shared', count: result.stickers });
            emitJourney({ type: 'pack-shared', count: 1 });
          }
          setPhase({ step: 'sent', message: result.accepted ? 'Sent.' : 'The other device said no thanks.' });
          finished = true;
        } finally {
          await l.close(finished ? LINGER_MS : 0);
        }
      } else if (mode.type === 'receive') {
        const l = await open(undefined, 0);
        onConnected(l);
        try {
          const got = await receiveCollections(
            lib,
            l.transport,
            (offer) => {
              setPhase({ step: 'offer', offer });
              return new Promise<boolean>((resolve) => (answer.current = resolve));
            },
            receiveJourney(),
          );
          const added = got?.report.added.length ?? 0;
          if (got) onReceived?.(got.report.added, 'send', got.report.existing);
          emitJourney({ type: 'received', count: added });
          setPhase({ step: 'sent', message: got ? `Received ${plural(added, 'new sticker')}${got.report.existing.length ? `, and merged ${got.report.existing.length} you already had` : ''}. Nothing was duplicated.` : 'Declined. Nothing was added.' });
          finished = true;
        } finally {
          await l.close(finished ? LINGER_MS : 0);
        }
      } else {
        let last = '';
        const report = await runWithResume({
          open,
          signal,
          log,
          lingerMs: LINGER_MS,
          onResume: (attempt) => {
            meter.current.reset();
            setProgress(null);
            setPhase({ step: 'syncing' });
            setNote(`Connection lost. Picking up where it left off (try ${attempt} of ${MAX_RESUMES})…`);
          },
          run: async (l) => {
            onConnected(l);
            const result = await runSync(lib, l.transport, Date.now, (p) => {
              setProgress(p);
              if (p.bytesTotal) meter.current.add(p.bytesDone ?? 0, Date.now());
              // The log gets each new step once, not every file.
              if (p.text !== last) log(p.text + (p.total ? ` (${p.total})` : ''));
              last = p.text;
            });
            log(`Finished: received ${result.filesReceived}, sent ${result.filesSent} pictures`);
            return result;
          },
        });
        setPhase({ step: 'done', report });
        onReceived?.(report.added, 'sync', report.existing);
        finished = true;
      }
    } catch (problem) {
      if (signal.aborted) return;
      log((problem as Error).message, 'error');
      setPhase({ step: 'error', message: (problem as Error).message, code, host, via: how });
    } finally {
      link.current = null;
      release.current?.();
      release.current = null;
    }
    void finished;
  }

  /** The route that always works: the same stickers as a file, handed to the other device by the phone's own sharing. */
  async function sendAsFile() {
    try {
      const date = new Date().toISOString().slice(0, 10);
      const ids = mode.type === 'send' ? mode.ids : undefined;
      const bytes = ids ? await exportToShare(lib, ids) : await exportBackup(lib);
      const message = await platform.saveFile(`sticker-kit-${ids ? 'collections' : 'library'}-${date}.zip`, bytes, 'application/zip');
      if (message) setPhase({ step: 'sent', message: `${message} On the other device, open the file with Sticker Kit (or use Add and pick it). Nothing it already has is added twice.` });
    } catch (problem) {
      log((problem as Error).message, 'error');
      setPhase({ step: 'error', message: `Couldn’t make the file: ${(problem as Error).message}`, code: '', host: false, via: 'internet' });
    }
  }

  function startOver() {
    abort.current?.abort();
    release.current?.();
    release.current = null;
    setPhase({ step: 'choose' });
  }

  /** Moves to Bluetooth. The same code is used, so if this device can take its side of it, it starts at once. */
  function useBluetooth(code?: string, host = false) {
    abort.current?.abort();
    setVia('bluetooth');
    const role = host ? 'host' : 'join';
    if (code && adapter?.roles[role]) void start(code, host, 'bluetooth');
    else setPhase({ step: 'choose' });
  }

  return (
    <Dialog title={send ? 'Send collections' : mode.type === 'receive' ? 'Receive collections' : 'Sync with another device'} onClose={onClose}>
      <div className="update" aria-live="polite">
        {phase.step === 'choose' && mode.type === 'send' && onPreview && (
          <button type="button" className="button" onClick={() => onPreview(mode.ids)}>
            Preview how it opens for them
          </button>
        )}

        {phase.step === 'choose' && (
          <Choose
            via={via}
            adapter={adapter}
            mode={mode}
            typed={typed}
            setTyped={setTyped}
            onShow={() => void start(makeCode(), true)}
            onScan={() => setPhase({ step: 'scanning' })}
            onConnect={() => void start(typed, false)}
            onVia={(next) => setVia(next)}
            onFile={mode.type === 'receive' ? undefined : () => void sendAsFile()}
          />
        )}

        {phase.step === 'waiting' && phase.host && (
          <>
            <p className="update-status">On the other device, scan this or type the code:</p>
            <img className="pair-qr" src={qrImage(pairingPayload(phase.code.replace('-', '')))} alt="QR code to scan from the other device" />
            <p className="pair-code" aria-label={`Code ${phase.code.split('').join(' ')}`}>{phase.code}</p>
            <p className="hint">
              {via === 'bluetooth'
                ? 'Waiting for the other device. On it, open Sync, choose Bluetooth, and type or scan this code. Keep the two devices close. This stops after two minutes.'
                : 'Waiting for the other device. This stops after two minutes.'}
            </p>
            <LogView lines={lines} />
            <div className="row">
              <button type="button" className="button" onClick={startOver}>
                Cancel
              </button>
            </div>
          </>
        )}

        {phase.step === 'waiting' && !phase.host && (
          <>
            <p className="update-status">Connecting to the other device…</p>
            <progress className="bar" aria-label="Connecting" />
            <p className="hint">
              {via === 'bluetooth'
                ? 'If a list of Bluetooth devices appears, choose the other device. Keep Sticker Kit open on both devices and the two close together.'
                : 'Keep Sticker Kit open on both devices. This stops after two minutes.'}
            </p>
            <LogView lines={lines} />
            <div className="row">
              <button type="button" className="button" onClick={startOver}>
                Cancel
              </button>
            </div>
          </>
        )}

        {phase.step === 'scanning' && (
          <>
            <p className="update-status">Point the camera at the code on the other device.</p>
            <QrScanner
              onCode={(code) => {
                // A scan is the quick way in. Where the Bluetooth picker opens only from a tap (browsers), the scanned
                // code waits for one tap on Connect; the Android app connects at once.
                if (via === 'bluetooth' && adapter?.needsTap) {
                  setTyped(code);
                  setPhase({ step: 'choose' });
                } else void start(code, false);
              }}
            />
            <div className="row">
              <button type="button" className="button" onClick={startOver}>
                Type it instead
              </button>
            </div>
          </>
        )}

        {phase.step === 'syncing' && (
          <>
            {!progress && !note && <p className="update-status">Syncing…</p>}
            <Progress now={lines[lines.length - 1]} progress={progress} lines={lines} running meter={meter.current} note={note} />
          </>
        )}

        {phase.step === 'offer' && (
          <>
            <p className="update-status">
              Accept {phase.offer.names.length === 1 ? `“${phase.offer.names[0]}”` : `${phase.offer.names.length} collections`}?
            </p>
            <p className="hint">
              {phase.offer.names.length > 1 ? `${phase.offer.names.join(', ')}. ` : ''}
              {(phase.offer.size / (1024 * 1024)).toFixed(1)} MB. Only these are added; the rest of your library is untouched.
            </p>
            <div className="row">
              <button type="button" className="button" onClick={() => { answer.current?.(false); setPhase({ step: 'syncing' }); }}>
                Decline
              </button>
              <button type="button" className="button primary" onClick={() => { answer.current?.(true); setPhase({ step: 'syncing' }); }}>
                Accept
              </button>
            </div>
          </>
        )}

        {phase.step === 'sent' && <p className="update-status">{phase.message}</p>}

        {phase.step === 'done' && (
          <>
            <p className="update-status">{summary(phase.report)}</p>
            <LogView lines={lines} />
          </>
        )}

        {phase.step === 'error' && (
          <>
            <p className="update-status">
              <span className="error">{phase.message}</span>
            </p>
            {phase.via === 'internet' && adapter && connectionTrouble(phase.message) && (
              <p className="hint">
                The internet route could not get through. Bluetooth works without Wi-Fi, but only when the two devices are close together and slower.
                {!adapter.roles[phase.host ? 'host' : 'join'] && (phase.host ? ' This device cannot wait for Bluetooth, so you will show the code on your phone and type it here.' : ' This device cannot be found over Bluetooth, so show the code on your phone and type it here.')}
              </p>
            )}
            <div className="row">
              {phase.via === 'internet' && adapter && connectionTrouble(phase.message) && (
                <button type="button" className="button primary" onClick={() => useBluetooth(phase.code, phase.host)}>
                  <Icon name="bluetooth" />
                  <span>Try Bluetooth</span>
                </button>
              )}
              <button type="button" className={phase.via === 'internet' && adapter && connectionTrouble(phase.message) ? 'button' : 'button primary'} onClick={() => void start(phase.code, phase.host, phase.via)}>
                Retry
              </button>
              <button type="button" className="button" onClick={startOver}>
                Start over
              </button>
              {mode.type !== 'receive' && (
                <button type="button" className="button" onClick={() => void sendAsFile()}>
                  Send as a file instead
                </button>
              )}
            </div>
            <LogView lines={lines} />
          </>
        )}
      </div>
    </Dialog>
  );
}
