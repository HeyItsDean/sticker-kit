import type { PlatformUpdates } from '@stickerkit/app/platform';
import type { AppUpdatePlugin } from './native';

/** The signed Android build in a release. The "-test" build is signed with a throwaway key and cannot update anything. */
export const ANDROID_ASSET = 'sticker-kit-android.apk';

export function createAndroidUpdates(plugin: Pick<AppUpdatePlugin, 'canInstall' | 'openInstallSettings' | 'openUrl' | 'download' | 'install' | 'cancel' | 'addListener'>): PlatformUpdates {
  return {
    asset: ANDROID_ASSET,
    open: (url) => plugin.openUrl({ url }),
    cancel: () => plugin.cancel(),

    async install(_update, asset, onProgress) {
      const { allowed } = await plugin.canInstall();
      if (!allowed) {
        // Android asks for this once per app, on its own settings screen.
        await plugin.openInstallSettings();
        return 'Switch on “Allow from this source”, go back, and tap Update now again.';
      }

      const watching = await plugin.addListener('progress', ({ received, total }) =>
        onProgress(total > 0 ? Math.min(1, received / total) : null),
      );
      try {
        const { path } = await plugin.download({ url: asset.url, ...(asset.sha256 && { sha256: asset.sha256 }) });
        await plugin.install({ path });
        return 'Android will ask you to confirm. Your library stays where it is.';
      } finally {
        await watching.remove();
      }
    },
  };
}
