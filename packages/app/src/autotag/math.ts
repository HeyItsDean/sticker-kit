// Small number helpers for the tagging pipeline. No dependencies, so they run in a worker, a page and tests alike.

/** Half-precision (IEEE 754 binary16) number to a regular one. */
export function halfToFloat(h: number): number {
  const sign = h & 0x8000 ? -1 : 1;
  const exp = (h >> 10) & 0x1f;
  const frac = h & 0x3ff;
  if (exp === 0) return sign * 2 ** -14 * (frac / 1024);
  if (exp === 31) return frac ? NaN : sign * Infinity;
  return sign * 2 ** (exp - 15) * (1 + frac / 1024);
}

export interface Npy {
  shape: number[];
  data: Float32Array;
}

/** Reads a NumPy .npy file of float16, float32 or float64 numbers into floats. */
export function readNpy(bytes: Uint8Array): Npy {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[0] !== 0x93 || String.fromCharCode(...bytes.subarray(1, 6)) !== 'NUMPY') throw new Error('Not a .npy file');
  const major = bytes[6];
  const headerLength = major === 1 ? view.getUint16(8, true) : view.getUint32(8, true);
  const start = (major === 1 ? 10 : 12) + headerLength;
  const header = new TextDecoder().decode(bytes.subarray(major === 1 ? 10 : 12, start));
  const descr = /'descr':\s*'([^']+)'/.exec(header)?.[1];
  const shapeText = /'shape':\s*\(([^)]*)\)/.exec(header)?.[1] ?? '';
  const fortran = /'fortran_order':\s*True/.test(header);
  if (!descr || fortran) throw new Error('Unsupported .npy layout');
  const shape = shapeText.split(',').map((n) => n.trim()).filter(Boolean).map(Number);
  const count = shape.reduce((a, b) => a * b, 1);
  const little = descr[0] !== '>';
  const kind = descr.slice(1);
  const data = new Float32Array(count);
  if (kind === 'f2') for (let i = 0; i < count; i++) data[i] = halfToFloat(view.getUint16(start + i * 2, little));
  else if (kind === 'f4') for (let i = 0; i < count; i++) data[i] = view.getFloat32(start + i * 4, little);
  else if (kind === 'f8') for (let i = 0; i < count; i++) data[i] = view.getFloat64(start + i * 8, little);
  else throw new Error(`Unsupported .npy type ${descr}`);
  return { shape, data };
}

export function softmax(values: ArrayLike<number>): Float32Array {
  const out = new Float32Array(values.length);
  let max = -Infinity;
  for (let i = 0; i < values.length; i++) max = Math.max(max, values[i]);
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += out[i] = Math.exp(values[i] - max);
  for (let i = 0; i < out.length; i++) out[i] /= sum;
  return out;
}

export function normalize(vector: Float32Array): Float32Array {
  let sum = 0;
  for (const v of vector) sum += v * v;
  const norm = Math.sqrt(sum) || 1;
  return vector.map((v) => v / norm);
}

/** Indexes of the largest `n` values, largest first. */
export function topIndexes(values: ArrayLike<number>, n: number): number[] {
  return Array.from({ length: values.length }, (_, i) => i)
    .sort((a, b) => values[b] - values[a])
    .slice(0, n);
}

/** rows (count × dim, flat) times a vector of `dim`. */
export function matVec(rows: Float32Array, dim: number, vector: ArrayLike<number>): Float32Array {
  const count = rows.length / dim;
  const out = new Float32Array(count);
  for (let r = 0; r < count; r++) {
    let sum = 0;
    const base = r * dim;
    for (let d = 0; d < dim; d++) sum += rows[base + d] * vector[d];
    out[r] = sum;
  }
  return out;
}
