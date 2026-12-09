// Cutout masks are mostly long runs of "keep" and "remove", so they are stored as (value, run length) pairs.
// The length is a variable-size integer: 7 bits per byte, low bits first, the high bit set while more follow.

export function encodeMask(data: ArrayLike<number>): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < data.length; ) {
    const value = data[i] & 255;
    let end = i + 1;
    while (end < data.length && (data[end] & 255) === value) end++;
    out.push(value);
    for (let n = end - i; ; n >>>= 7) {
      if (n > 127) out.push((n & 127) | 128);
      else {
        out.push(n);
        break;
      }
    }
    i = end;
  }
  return Uint8Array.from(out);
}

/** The mask these runs describe. Throws if they do not add up to exactly `length` values. */
export function decodeMask(runs: Uint8Array, length: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(length);
  let at = 0;
  for (let i = 0; i < runs.length; ) {
    const value = runs[i++];
    let n = 0;
    for (let shift = 0; ; shift += 7) {
      if (i >= runs.length || shift > 28) throw new Error('The cutout is damaged');
      const byte = runs[i++];
      n += (byte & 127) * 2 ** shift;
      if (byte < 128) break;
    }
    if (at + n > length) throw new Error('The cutout is damaged');
    out.fill(value, at, at + n);
    at += n;
  }
  if (at !== length) throw new Error('The cutout is damaged');
  return out;
}

export function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}
