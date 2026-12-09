import { useState } from 'react';
import { RELEASES_PAGE } from '../update';
import type { Updates } from '../updates';
import { Dialog } from './Dialog';
import { Icon } from './Icon';

interface Props {
  updates: Updates;
  onClose(): void;
}

export function AboutDialog({ updates, onClose }: Props) {
  const { state, supported, canInstall, settings } = updates;
  // Shown here, not as a toast: a dialog sits above every other layer, toasts included.
  const [note, setNote] = useState('');
  const update = 'update' in state ? state.update : undefined;
  const busy = state.status === 'checking' || state.status === 'installing';
  const percent = state.status === 'installing' && state.progress !== null ? Math.round(state.progress * 100) : null;

  return (
    <Dialog title="About Sticker Kit" onClose={onClose}>
      <p className="meta">Version {updates.version}</p>

      {!supported && <p>This copy updates itself. The web app gets the newest version when you reload the page, and your browser updates a store extension on its own.</p>}

      {supported && (
        <section className="update" aria-live="polite">
          <p className="update-status">
            {state.status === 'idle' && 'Check whether a newer version is out.'}
            {state.status === 'checking' && 'Checking…'}
            {state.status === 'current' && 'You have the latest version.'}
            {state.status === 'available' && <>Version {state.update.version} is out.</>}
            {state.status === 'installing' &&
              (percent === null ? 'Starting…' : `Downloading… ${percent}%`)}
            {state.status === 'error' && <span className="error">{state.message}.</span>}
          </p>

          {state.status === 'installing' && (
            <progress className="bar" max={1} value={state.progress ?? undefined} aria-label="Download progress" />
          )}

          <div className="row">
            {(state.status === 'available' || (state.status === 'error' && update)) &&
              (canInstall ? (
                <button
                  type="button"
                  className="button primary"
                  disabled={busy}
                  onClick={() => {
                    setNote('');
                    void updates.install().then((message) => message && setNote(message));
                  }}
                >
                  <Icon name="download" />
                  <span>Update now</span>
                </button>
              ) : (
                <button type="button" className="button primary" onClick={() => void updates.open(update!.pageUrl)}>
                  <Icon name="download" />
                  <span>Get version {update!.version}</span>
                </button>
              ))}
            {update && canInstall && !busy && (
              <button type="button" className="button quiet" onClick={() => void updates.open(update.pageUrl)}>
                Release page
              </button>
            )}
            {state.status === 'installing' && updates.cancel ? (
              <button type="button" className="button" onClick={updates.cancel}>
                Cancel
              </button>
            ) : (
              <button type="button" className="button" disabled={busy} onClick={updates.check}>
                <Icon name="refresh" />
                <span>Check now</span>
              </button>
            )}
          </div>

          {note && <p className="update-status">{note}</p>}

          {update && !canInstall && (
            <p className="hint">
              This install is updated by hand: download the new version from the release page and put it over this
              one. Back up your library first if you are unsure.
            </p>
          )}

          {state.status === 'available' && update?.notes && <p className="notes">{update.notes}</p>}

          <label className="check">
            <input type="checkbox" checked={settings.auto} onChange={(event) => updates.setAuto(event.target.checked)} />
            Look for updates once a day
          </label>
          <p className="hint">
            Checking asks GitHub for the newest release. It sends nothing about you or your stickers.{' '}
            <button type="button" className="link" onClick={() => void updates.open(RELEASES_PAGE)}>
              All releases
            </button>
          </p>
        </section>
      )}
    </Dialog>
  );
}
