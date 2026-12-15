// CLIP's byte-pair tokeniser, built from the tokenizer.json that ships with the model. Only what the text half needs:
// lower-case, split into words, merge by rank, wrap in start/end markers, pad to 77.

export interface ClipTokenizer {
  encode(text: string): { ids: number[] };
}

/** GPT-2's reversible byte to printable character table. */
function byteTable(): Map<number, string> {
  const keep: number[] = [];
  for (let b = 33; b <= 126; b++) keep.push(b);
  for (let b = 161; b <= 172; b++) keep.push(b);
  for (let b = 174; b <= 255; b++) keep.push(b);
  const table = new Map<number, string>();
  let extra = 0;
  for (let b = 0; b < 256; b++) table.set(b, String.fromCodePoint(keep.includes(b) ? b : 256 + extra++));
  return table;
}

const WORD = /<\|startoftext\|>|<\|endoftext\|>|'s|'t|'re|'ve|'m|'ll|'d|[\p{L}]+|[\p{N}]|[^\s\p{L}\p{N}]+/gu;

export function makeClipTokenizer(tokenizerJson: unknown, length = 77): ClipTokenizer {
  const model = (tokenizerJson as { model: { vocab: Record<string, number>; merges: (string | [string, string])[] } }).model;
  const vocab = new Map(Object.entries(model.vocab));
  const ranks = new Map<string, number>();
  model.merges.forEach((m, i) => ranks.set(Array.isArray(m) ? `${m[0]} ${m[1]}` : m, i));
  const table = byteTable();
  const start = vocab.get('<|startoftext|>') ?? 49406;
  const end = vocab.get('<|endoftext|>') ?? 49407;
  const cache = new Map<string, number[]>();
  const encoder = new TextEncoder();

  function bpe(word: string): number[] {
    const hit = cache.get(word);
    if (hit) return hit;
    const bytes = Array.from(encoder.encode(word), (b) => table.get(b)!);
    let parts = bytes.map((c, i) => (i === bytes.length - 1 ? `${c}</w>` : c));
    while (parts.length > 1) {
      let best = -1;
      let bestRank = Infinity;
      for (let i = 0; i < parts.length - 1; i++) {
        const rank = ranks.get(`${parts[i]} ${parts[i + 1]}`);
        if (rank !== undefined && rank < bestRank) {
          bestRank = rank;
          best = i;
        }
      }
      if (best < 0) break;
      parts = [...parts.slice(0, best), parts[best] + parts[best + 1], ...parts.slice(best + 2)];
    }
    const ids = parts.map((p) => vocab.get(p) ?? end);
    cache.set(word, ids);
    return ids;
  }

  return {
    encode(text) {
      const clean = text.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
      const ids = [start, ...(clean.match(WORD) ?? []).flatMap(bpe).slice(0, length - 2), end];
      while (ids.length < length) ids.push(0);
      return { ids };
    },
  };
}
