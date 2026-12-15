import '@fontsource-variable/bricolage-grotesque/wdth.css';
import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Library } from '@stickerkit/core';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import type { Platform } from './platform';
import { makeThumbnail } from './thumbnail';
import { applyStoredTheme } from './theme';

export * from './platform';
export { makeThumbnail } from './thumbnail';

export function mountStickerKit(element: HTMLElement, platform: Platform): Library {
  // Before anything is drawn, so a saved theme never flashes the wrong colours.
  applyStoredTheme();
  const lib = new Library({ makeThumbnail });
  const root = createRoot(element);
  element.dataset.platform = platform.id;
  lib.db.open().then(
    () => {
      void lib.purgeDeleted();
      root.render(
        <StrictMode>
          <ErrorBoundary>
            <App lib={lib} platform={platform} />
          </ErrorBoundary>
        </StrictMode>,
      );
    },
    () =>
      root.render(
        <p className="fatal">
          Sticker Kit can’t store files in this window. Private or incognito windows block this. Open it in a normal
          window.
        </p>,
      ),
  );
  return lib;
}
