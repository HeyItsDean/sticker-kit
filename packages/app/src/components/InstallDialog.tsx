import { useEffect, useState } from 'react';
import { storageStatus, usePwaInstall, type InstallKind, type StorageStatus } from '../install';
import { Dialog } from './Dialog';

const STEPS: Record<Exclude<InstallKind, 'prompt'>, string> = {
  ios: 'Open this page in Safari, press the Share button, then choose Add to Home Screen. Installed, Sticker Kit opens like an app and your iPhone keeps its library.',
  'ipados-mac': 'In Safari, choose File, then Add to Dock. Installed, Sticker Kit opens in its own window.',
  manual: 'Open your browser menu and choose Install Sticker Kit (Chrome, Edge) or Add to Home screen. If you see neither, this browser cannot install it.',
};

function megabytes(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1_048_576))} MB`;
}

export function InstallDialog({ onClose }: { onClose(): void }) {
  const { installed, kind, install } = usePwaInstall();
  const [storage, setStorage] = useState<StorageStatus | null>(null);
  useEffect(() => void storageStatus().then(setStorage), []);

  return (
    <Dialog title="Install Sticker Kit" onClose={onClose}>
      {installed ? <p>Sticker Kit is installed on this device. It works without a connection.</p> : <p>Install Sticker Kit to open it from your home screen or desktop, in its own window, and to use it offline.</p>}
      {!installed && kind === 'prompt' && (
        <button type="button" className="button primary" onClick={() => void install()}>
          Install
        </button>
      )}
      {!installed && kind !== 'prompt' && <p>{STEPS[kind]}</p>}
      {storage && (
        <p className="meta">
          {storage.persisted
            ? 'Your library is set to be kept: the browser will not clear it when space runs low.'
            : kind === 'ios' || kind === 'ipados-mac'
              ? 'Safari may clear a website’s data after about 7 days without a visit. Installing it to the Home Screen avoids that. Keep a backup either way (More, Back up library).'
              : 'The browser has not promised to keep your library. Installing helps, and so does a backup (More, Back up library).'}
          {storage.usage !== undefined && storage.quota ? ` Using ${megabytes(storage.usage)} of ${megabytes(storage.quota)}.` : ''}
        </p>
      )}
    </Dialog>
  );
}
