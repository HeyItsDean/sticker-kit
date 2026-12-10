import { useEffect, useRef, useState } from 'react';
import { receiveCollections, runSync, sendCollections, type Library, type Offer, type SyncProgress, type SyncReport } from '@stickerkit/core';
import { makeCode, normalizeCode, pairingPayload } from '../sync/code';
import { qrImage } from '../sync/qr';
import { LINGER_MS, openLink, type Link } from '../sync/link';
import { Dialog } from './Dialog';
import { Icon } from './Icon';
import { QrScanner } from './QrScanner';

interface Props {
  lib: Library;
  /** Whole-library sync (the default), sending some collections once, or receiving them. */
  mode?: { type: 'sync' } | { type: 'send'; ids: string[] } | { type: 'receive' };
  onClose(): void;
}

type Phase =
  | { step: 'choose' }
  | { step: 'scanning' }
  | { step: 'waiting'; code: string; host: boolean }
  | { step: 'syncing' }
  | { step: 'offer'; offer: Offer }
  | { step: 'done'; report: SyncReport }
  | { step: 'sent'; message: string }
  | { step: 'error'; message: string; code: string; host: boolean };

interface LogLine {
  at: number;
  text: string;
  level: 'info' | 'warn' | 'error';
}

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** What is happening and what has happened, so a stuck sync can be told apart from a slow one. */
function Progress({ now, progress, lines, running }: { now: LogLine | undefined; progress: SyncProgress | null; lines: LogLine[]; running: boolean }) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [running]);
  void tick;
  const quiet = running && now ? Math.round((Date.now() - now.at) / 1000) : 0;
  const total = progress?.total;
  return (
    <>
      {progress && <p className="update-status">{progress.text}…</p>}
      {total ? <progress className="bar" aria-label={progress?.text} value={progress?.done ?? 0} max={total} /> : running ? <progress className="bar" aria-label="Working" /> : null}
      {total ? <p className="hint">{progress?.done ?? 0} of {total}</p> : null}
      {running && quiet >= 10 && <p className="hint">Nothing new for {quiet}s. Slow connection, or the other device is busy.</p>}
      <LogView lines={lines} />
    </>
  );
}

function LogView({ lines }: { lines: LogLine[] }) {
  const [copied, setCopied] = useState(false);
  if (!lines.length) return null;
  const text = lines.map((l) => `${clock(l.at)}  ${l.text}`).join('\n');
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
        {copied ? 'Copied' : 'Copy log'}
      </button>
    </details>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function summary({ stickers, collections, merged, filesReceived, filesSent }: SyncReport) {
  const changed = stickers + collections + merged + filesReceived + filesSent;
  if (!changed) return 'Both devices already match.';
  const parts = [];
  if (filesReceived) parts.push(`received ${plural(filesReceived, 'picture')}`);
  if (filesSent) parts.push(`sent ${plural(filesSent, 'picture')}`);
  if (merged) parts.push(`joined ${plural(merged, 'duplicate')} into one`);
  return `Done: ${parts.join(', ') || 'updated your library'}.`;
}

/** Pairs with another device by a short code and brings both libraries to the same state. */
export function SyncDialog({ lib, mode = { type: 'sync' }, onClose }: Props) {
  const [phase, setPhase] = useState<Phase>({ step: 'choose' });
  const [typed, setTyped] = useState('');
  const abort = useRef<AbortController | null>(null);
  const link = useRef<Link | null>(null);
  const answer = useRef<((accept: boolean) => void) | null>(null);
  const send = mode.type === 'send';
  const [lines, setLines] = useState<LogLine[]>([]);
  const [progress, setProgress] = useState<SyncProgress | null>(null);
  const log = (text: string, level: LogLine['level'] = 'info') => setLines((all) => [...all, { at: Date.now(), text, level }]);

  useEffect(
    () => () => {
      abort.current?.abort();
      void link.current?.close();
    },
    [],
  );

  async function start(code: string, host = false) {
    abort.current = new AbortController();
    setLines([]);
    setProgress(null);
    log(host ? 'Showing a code, waiting for the other device' : 'Connecting with the code');
    setPhase({ step: 'waiting', code, host });
    let finished = false;
    try {
      link.current = await openLink(code, { signal: abort.current.signal, log });
      setPhase({ step: 'syncing' });
      log('Sync started');
      if (mode.type === 'send') {
        const result = await sendCollections(lib, link.current.transport, mode.ids);
        setPhase({ step: 'sent', message: result.accepted ? 'Sent.' : 'The other device said no thanks.' });
      } else if (mode.type === 'receive') {
        const got = await receiveCollections(lib, link.current.transport, (offer) => {
          setPhase({ step: 'offer', offer });
          return new Promise<boolean>((resolve) => (answer.current = resolve));
        });
        const added = got?.report.added.length ?? 0;
        setPhase({ step: 'sent', message: got ? `Received ${plural(added, 'new sticker')}. Nothing you already had was duplicated.` : 'Declined. Nothing was added.' });
      } else {
        let last = '';
        const report = await runSync(lib, link.current.transport, Date.now, (p) => {
          setProgress(p);
          // The log gets each new step once, not every file.
          if (p.text !== last) log(p.text + (p.total ? ` (${p.total})` : ''));
          last = p.text;
        });
        log(`Finished: received ${report.filesReceived}, sent ${report.filesSent} pictures`);
        setPhase({ step: 'done', report });
      }
      finished = true;
    } catch (problem) {
      if (abort.current.signal.aborted) return;
      log((problem as Error).message, 'error');
      setPhase({ step: 'error', message: (problem as Error).message, code, host });
    } finally {
      await link.current?.close(finished ? LINGER_MS : 0);
      link.current = null;
    }
  }

  function startOver() {
    abort.current?.abort();
    setPhase({ step: 'choose' });
  }

  return (
    <Dialog title={send ? 'Send collections' : mode.type === 'receive' ? 'Receive collections' : 'Sync with another device'} onClose={onClose}>
      <div className="update" aria-live="polite">
        {phase.step === 'choose' && send && (
          <>
            <p className="hint">Sent straight to the other device, once. They choose whether to accept.</p>
            <div className="row">
              <button type="button" className="button primary" onClick={() => void start(makeCode(), true)}>
                <Icon name="refresh" />
                <span>Show a code</span>
              </button>
            </div>
          </>
        )}

        {phase.step === 'choose' && !send && (
          <>
            <p className="hint">
              {mode.type === 'receive'
                ? 'Ask the other person to choose Send directly, then scan or type their code.'
                : 'Open this on both devices. Show a code on one, and type it on the other. Your stickers go straight between the two devices.'}
            </p>
            <div className="row">
              {mode.type !== 'receive' && (
                <button type="button" className="button primary" onClick={() => void start(makeCode(), true)}>
                  <Icon name="refresh" />
                  <span>Show a code</span>
                </button>
              )}
              <button type="button" className={mode.type === 'receive' ? 'button primary' : 'button'} onClick={() => setPhase({ step: 'scanning' })}>
                <Icon name="camera" />
                <span>Scan a code</span>
              </button>
            </div>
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
            <div className="row">
              <button type="button" className="button" disabled={!normalizeCode(typed)} onClick={() => void start(typed)}>
                Connect
              </button>
            </div>
          </>
        )}

        {phase.step === 'waiting' && phase.host && (
          <>
            <p className="update-status">On the other device, scan this or type the code:</p>
            <img className="pair-qr" src={qrImage(pairingPayload(phase.code.replace('-', '')))} alt="QR code to scan from the other device" />
            <p className="pair-code" aria-label={`Code ${phase.code.split('').join(' ')}`}>{phase.code}</p>
            <p className="hint">Waiting for the other device. This stops after two minutes.</p>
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
            <p className="hint">Keep Sticker Kit open on both devices. This stops after two minutes.</p>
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
            <QrScanner onCode={(code) => void start(code)} />
            <div className="row">
              <button type="button" className="button" onClick={startOver}>
                Type it instead
              </button>
            </div>
          </>
        )}

        {phase.step === 'syncing' && (
          <>
            {!progress && <p className="update-status">Syncing…</p>}
            <Progress now={lines[lines.length - 1]} progress={progress} lines={lines} running />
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
            <div className="row">
              <button type="button" className="button primary" onClick={() => void start(phase.code, phase.host)}>
                Retry
              </button>
              <button type="button" className="button" onClick={startOver}>
                Start over
              </button>
            </div>
            <LogView lines={lines} />
          </>
        )}
      </div>
    </Dialog>
  );
}
