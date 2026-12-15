// BERT-style word-piece tokenising, as the emoji model's tokenizer.json describes (lower-case, accents removed,
// punctuation split off, words cut into known pieces). Written here so a 700 KB file is all that has to be fetched.

export interface WordPiece {
  encode(text: string, maxTokens: number): { ids: number[]; mask: number[] };
}

const isPunct = (ch: string) => /[\p{P}\p{S}]/u.test(ch) || /[!-/:-@[-`{-~]/.test(ch);
const isCjk = (ch: string) => /[㐀-䶿一-鿿豈-﫿]/u.test(ch);

export function basicTokens(text: string): string[] {
  const clean = text
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .replace(/[\u0000-\u001f\u007f]/g, ' ');
  let spaced = '';
  for (const ch of clean) spaced += isPunct(ch) || isCjk(ch) ? ` ${ch} ` : ch;
  return spaced.split(/\s+/).filter(Boolean);
}

export function makeWordPiece(tokenizerJson: unknown): WordPiece {
  const model = (tokenizerJson as { model: { vocab: Record<string, number>; unk_token?: string; continuing_subword_prefix?: string; max_input_chars_per_word?: number } }).model;
  const vocab = new Map(Object.entries(model.vocab));
  const unk = vocab.get(model.unk_token ?? '[UNK]') ?? 100;
  const cls = vocab.get('[CLS]') ?? 101;
  const sep = vocab.get('[SEP]') ?? 102;
  const prefix = model.continuing_subword_prefix ?? '##';
  const longest = model.max_input_chars_per_word ?? 100;

  function pieces(word: string): number[] {
    const chars = Array.from(word);
    if (chars.length > longest) return [unk];
    const out: number[] = [];
    let start = 0;
    while (start < chars.length) {
      let end = chars.length;
      let found: number | undefined;
      while (start < end) {
        const part = (start > 0 ? prefix : '') + chars.slice(start, end).join('');
        const id = vocab.get(part);
        if (id !== undefined) {
          found = id;
          break;
        }
        end--;
      }
      if (found === undefined) return [unk];
      out.push(found);
      start = end;
    }
    return out;
  }

  return {
    encode(text, maxTokens) {
      const body = basicTokens(text).flatMap(pieces).slice(0, Math.max(0, maxTokens - 2));
      const ids = [cls, ...body, sep];
      return { ids, mask: ids.map(() => 1) };
    },
  };
}
