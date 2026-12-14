import { useEffect, useState } from 'react';
import { usePwaInstall, wasInstallDismissed, dismissInstall } from '../install';
import { Icon } from './Icon';

/** A small, one-off invitation to install the web app. Shown a few seconds after opening, never inside an installed copy, and never again once waved off. */
export function InstallBanner({ onMore }: { onMore(): void }) {
  const { installed, kind, install } = usePwaInstall();
  const [ready, setReady] = useState(false);
  const [gone, setGone] = useState(wasInstallDismissed);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), 6000);
    return () => clearTimeout(timer);
  }, []);

  // Browsers with no install route (Firefox on desktop) get no banner. iPhones and iPads get the Share hint.
  const show = ready && !gone && !installed && (kind === 'prompt' || kind === 'ios');
  if (!show) return null;
  const close = () => {
    dismissInstall();
    setGone(true);
  };

  return (
    <div className="install-banner" role="region" aria-label="Install Sticker Kit">
      <span>{kind === 'prompt' ? 'Install Sticker Kit for quick access, even offline.' : 'Install: press Share, then Add to Home Screen.'}</span>
      {kind === 'prompt' ? (
        <button
          type="button"
          onClick={() => {
            void install();
            close();
          }}
        >
          Install
        </button>
      ) : (
        <button
          type="button"
          onClick={() => {
            close();
            onMore();
          }}
        >
          Show me
        </button>
      )}
      <button type="button" className="icon" aria-label="Not now" onClick={close}>
        <Icon name="close" />
      </button>
    </div>
  );
}
