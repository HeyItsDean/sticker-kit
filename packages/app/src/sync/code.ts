import { sha256Hex } from '@stickerkit/core';

// A pairing code is typed or scanned on the second device. It is also the secret that keeps strangers out of the
// room, so it comes from the browser's random source and uses letters that are hard to mix up (no I, O, 0, 1).
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LENGTH = 10;

export function makeCode(): string {
  const picks = crypto.getRandomValues(new Uint8Array(LENGTH));
  const letters = Array.from(picks, (n) => ALPHABET[n % ALPHABET.length]).join('');
  return `${letters.slice(0, 5)}-${letters.slice(5)}`;
}

/** The code as typed (any case, with spaces or dashes) turned into its plain form, or null if it is not a code. */
export function normalizeCode(text: string): string | null {
  const plain = text.toUpperCase().replace(/[\s-]/g, '');
  return plain.length === LENGTH && [...plain].every((c) => ALPHABET.includes(c)) ? plain : null;
}

/** A room name made from the code, so the public relays never see the code itself. */
export async function roomName(plainCode: string): Promise<string> {
  const hash = await sha256Hex(new TextEncoder().encode(`sticker-kit pairing v1 ${plainCode}`));
  return hash.slice(0, 32);
}

const QR_PREFIX = 'stickerkit-pair:';

/** What goes inside the QR code. The prefix lets the scanner ignore any other QR code it is pointed at. */
export function pairingPayload(plainCode: string): string {
  return `${QR_PREFIX}${plainCode}`;
}

/** The plain code from a scanned QR code, or null when it is not one of ours. */
export function codeFromPayload(text: string): string | null {
  return text.startsWith(QR_PREFIX) ? normalizeCode(text.slice(QR_PREFIX.length)) : null;
}
