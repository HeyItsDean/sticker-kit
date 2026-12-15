import { useEffect, useRef, useState } from 'react';
import type { Library, Sticker } from '@stickerkit/core';
import { qualityOf } from '../compress/qaClient';
import { masterOf } from '../compress/master';
import { failureMessage, reason, safeFileName, type Platform as Device, type StickerFile } from '../platform';
import { makeFor } from '../platforms/export';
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

  /**
   * A video sticker goes as the video file it is: its sound has to survive, so there is nothing to re-encode here.
   * WhatsApp makes a sound sticker itself from a gallery video, so the file is handed over and the hint says how to finish.
   */
  const goVideo = async (platform: Platform) => {
    const original = await lib.file(sticker.id);
    if (!original) throw new Error('Not in your library any more');
    const ext = sticker.ext || (sticker.mime === 'video/webm' ? 'webm' : 'mp4');
    const file: StickerFile = { name: sticker.name, mime: sticker.mime, animated: true, fileName: safeFileName(sticker.name, ext), bytes: original.bytes };
    const delivery = chooseDelivery(device.actions(file), true);
    try {
      const sent = await device.run(delivery.action, file);
      if (sent === null) return;
      const hint =
        platform.id === 'whatsapp'
          ? 'In WhatsApp tap the sticker button, then Create, and pick this video. It makes the sound sticker.'
          : platform.id === 'telegram'
            ? `Sent as a video. Telegram stickers can’t carry sound. ${delivery.hint(platform)}`
            : delivery.hint(platform);
      notify(`${hint}${sticker.hasAudio ? '' : ' This video has no sound.'}`);
      onSent();
    } catch (error) {
      notify(failureMessage(delivery.action, error, device.actions(file)));
    }
  };

  const go = async (platform: Platform) => {
    if (busy) return;
    setBusy(platform.id);
    const r = (runner.current = makeRunner());
    try {
      if (sticker.mime.startsWith('video/')) {
        await goVideo(platform);
        return;
      }
      const master = await masterOf(lib, sticker);
      if (!master) throw new Error('Not in your library any more');
      const lottie = (await lib.vectorOf(sticker.id)) ?? undefined;
      const made = await makeFor({ name: sticker.name, bytes: master.bytes, animated: master.animated || sticker.animated, lottie }, platform, (bytes, animated, target, choices) => r.run(bytes, animated, target, choices), qualityOf);
      if (!made.bytes || made.level === 'skip') {
        notify(`${platform.label} can’t take this one: ${made.note}`);
        return;
      }
      if (made.level === 'fail') {
        notify(`Couldn’t fit it for ${platform.label}: ${made.note}`);
        return;
      }
      const file: StickerFile = {
        name: sticker.name,
        mime: made.mime as StickerFile['mime'],
        animated: made.report?.facts?.animated ?? sticker.animated,
        fileName: safeFileName(sticker.name, made.ext),
        bytes: made.bytes,
      };
      const delivery = chooseDelivery(device.actions(file), file.animated);
      try {
        const sent = await device.run(delivery.action, file);
        if (sent === null) return;
        const facts = made.report?.facts;
        const what = facts ? `${formatName(facts.format)}, ${limitLabel(made.bytes.length)}` : limitLabel(made.bytes.length);
        notify(`Made for ${platform.label} (${what}). ${delivery.hint(platform)}${made.level === 'warn' ? ` Check: ${made.note}` : ''}`);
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
