/**
 * Whether the browser's store looks after this extension's updates. Chrome and Edge call a store install "normal";
 * an unpacked folder is "development" and a zip dropped in by hand is "sideload" or "other". Anything we cannot
 * tell counts as not managed, so the in-app update check stays on and the person is never left without one.
 */
export function isStoreManaged(installType: string | undefined): boolean {
  return installType === 'normal';
}

export async function readStoreManaged(): Promise<boolean> {
  try {
    // Needs no permission for an extension asking about itself.
    const self = await browser.management.getSelf();
    return isStoreManaged(self.installType);
  } catch {
    return false;
  }
}
