import { useEffect, useRef, useState } from 'react';
import { runSync, type Library, type SyncReport } from '@stickerkit/core';
import { makeCode, normalizeCode, pairingPayload } from '../sync/code';
import { qrImage } from '../sync/qr';
import { openLink, type Link } from '../sync/link';
import { Dialog } from './Dialog';
import { Icon } from './Icon';
import { QrScanner } from './QrScanner';

interface Props {
  lib: Library;
  onClose(): void;
}

type Phase =
  | { step: 'choose' }
  | { step: 'scanning' }
  | { step: 'waiting'; code: string; host: boolean }
  | { step: 'syncing' }
  | { step: 'done'; report: SyncReport }
  | { step: 'error'; message: string };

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
export function SyncDialog({ lib, onClose }: Props) {
  const [phase, setPhase] = useState<Phase>({ step: 'choose' });
  const [typed, setTyped] = useState('');
  const abort = useRef<AbortController | null>(null);
  const link = useRef<Link | null>(null);

  useEffect(
    () => () => {
      abort.current?.abort();
      void link.current?.close();
    },
    [],
  );

  async function start(code: string, host = false) {
    abort.current = new AbortController();
    setPhase({ step: 'waiting', code, host });
    try {
      link.current = await openLink(code, { signal: abort.current.signal });
      setPhase({ step: 'syncing' });
      const report = await runSync(lib, link.current.transport);
      setPhase({ step: 'done', report });
    } catch (problem) {
      if (abort.current.signal.aborted) return;
      setPhase({ step: 'error', message: (problem as Error).message });
    } finally {
      await link.current?.close();
      link.current = null;
    }
  }

  function startOver() {
    abort.current?.abort();
    setPhase({ step: 'choose' });
  }

  return (
    <Dialog title="Sync with another device" onClose={onClose}>
      <div className="update" aria-live="polite">
        {phase.step === 'choose' && (
          <>
            <p className="hint">Open this on both devices. Show a code on one, and type it on the other. Your stickers go straight between the two devices.</p>
            <div className="row">
              <button type="button" className="button primary" onClick={() => void start(makeCode(), true)}>
                <Icon name="refresh" />
                <span>Show a code</span>
              </button>
              <button type="button" className="button" onClick={() => setPhase({ step: 'scanning' })}>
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
            <p className="update-status">Syncing…</p>
            <progress className="bar" aria-label="Syncing" />
          </>
        )}

        {phase.step === 'done' && <p className="update-status">{summary(phase.report)}</p>}

        {phase.step === 'error' && (
          <>
            <p className="update-status">
              <span className="error">{phase.message}</span>
            </p>
            <div className="row">
              <button type="button" className="button" onClick={startOver}>
                Try again
              </button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
