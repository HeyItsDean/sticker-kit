import { renderSVG } from 'uqr';

/** A QR code as an image address, dark on white so a phone camera reads it in any theme. */
export function qrImage(text: string): string {
  const svg = renderSVG(text, { ecc: 'M', border: 2, pixelSize: 8, whiteColor: '#ffffff', blackColor: '#111111' });
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Looks for a QR code in one camera picture. Returns its text, or null. */
export async function readQr(image: ImageData): Promise<string | null> {
  // Loaded when someone first opens the scanner, so it costs nothing for everyone else.
  const { default: jsQR } = await import('jsqr');
  return jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' })?.data ?? null;
}
