import { useEffect, useRef, useState } from 'react';
import type { Library, Sticker } from '@stickerkit/core';
import { failureMessage, reason, type Platform as Device } from '../platform';
import { convertFor, isVideoSticker } from '../platforms/convert';
import { limitLabel, formatName, type Platform } from '../platforms/profiles';
import { buttonLabel, chooseDelivery, shownPlatforms } from '../shareTargets';
import { useShareSetting } from '../settings';
import { BrandIcon } from './BrandIcon';
import { makeRunner, type Runner } from '../shrink/run';

interface Props {
  lib: Library;
  device: Device;
  sticker: Sticker;
  /** Says something short. */
  notify(message: string): void;
  /** Called once a sticker has been handed over. */
  onSent(): void;
}

/**
 * A button for each platform the person turned on. Tapping one makes the sticker fit that platform (the same engine and
 * checks as Export for…), then hands the file over the way this device does it best.
 */
export function ShareRow({ lib, device, sticker, notify, onSent }: Props) {
  const [choice] = useShareSetting();
  const [busy, setBusy] = useState<string | null>(null);
  const runner = useRef<Runner | null>(null);
  // Leaving, or opening a different sticker, stops work in progress.
  useEffect(() => () => runner.current?.stop(), [sticker.id]);

  const shown = shownPlatforms(choice);
  if (!shown.length) return null;

  const go = async (platform: Platform) => {
    if (busy) return;
    setBusy(platform.id);
    const r = (runner.current = makeRunner());
    try {
      const done = await convertFor(lib, sticker, platform, (bytes, animated, target, choices) => r.run(bytes, animated, target, choices));
      if (!done.ok) {
        notify(done.message);
        return;
      }
      const { file } = done;
      const video = isVideoSticker(sticker);
      const delivery = chooseDelivery(device.actions(file), file.animated);
      try {
        const sent = await device.run(delivery.action, file);
        if (sent === null) return;
        const what = done.format ? `${formatName(done.format)}, ${limitLabel(file.bytes.length)}` : limitLabel(file.bytes.length);
        const lead = done.nextStep ? (platform.id === 'telegram' ? `${done.nextStep} ${delivery.hint(platform)}` : done.nextStep) : delivery.hint(platform);
        const made = video ? '' : `Made for ${platform.label} (${what}). `;
        notify(`${made}${lead}${done.warning ? (video ? ` ${done.warning}` : ` Check: ${done.warning}`) : ''}`);
        onSent();
      } catch (error) {
        notify(failureMessage(delivery.action, error, device.actions(file)));
      }
    } catch (error) {
      if ((error as Error).message !== 'Stopped') notify(`Couldn’t make it for ${platform.label}: ${reason(error)}.`);
    } finally {
      r.stop();
      setBusy(null);
    }
  };

  return (
    <div className="share-row" role="group" aria-label="Send to">
      {shown.map((platform) => (
        <button
          key={platform.id}
          type="button"
          className="share-chip"
          disabled={!!busy}
          aria-busy={busy === platform.id}
          aria-label={busy === platform.id ? `Making it for ${buttonLabel(platform)}` : buttonLabel(platform)}
          title={buttonLabel(platform)}
          onClick={() => void go(platform)}
        >
          <BrandIcon id={platform.id} />
        </button>
      ))}
    </div>
  );
}
