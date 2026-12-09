import { useEffect, useMemo, useRef, useState } from 'react';
import type { Library, Sticker, Undo } from '@stickerkit/core';
import { NEUTRAL_EDIT } from '../edit';
import { fromRecipe, previewSize, renderPicture } from '../recipe';
import { restyleOutline } from '../restyle';
import { OutlineControls, type OutlineChoice } from './OutlineControls';
import { Sheet } from './Sheet';

const SAMPLES = 4;
const SAMPLE_SIDE = 220;

const START: OutlineChoice = {
  outline: 0.04,
  outlineColor: NEUTRAL_EDIT.outlineColor,
  outlineStyle: NEUTRAL_EDIT.outlineStyle,
  outlineSmooth: NEUTRAL_EDIT.outlineSmooth,
};

interface Props {
  lib: Library;
  collectionName: string;
  stickers: Sticker[];
  onClose(): void;
  onDone(message: string, undo: Undo): void;
}

/** A few of the collection's stickers drawn with the chosen outline, so the choice can be seen before it is applied. */
function Samples({ lib, stickers, choice }: { lib: Library; stickers: Sticker[]; choice: OutlineChoice }) {
  const host = useRef<HTMLDivElement>(null);
  const bitmaps = useRef(new Map<string, { bitmap: ImageBitmap; sticker: Sticker }>());
  const [ready, setReady] = useState(0);

  useEffect(() => {
    let live = true;
    void (async () => {
      for (const sticker of stickers) {
        if (bitmaps.current.has(sticker.id)) continue;
        const original = await lib.originalOf(sticker.id);
        if (!original || !live) continue;
        const big = await createImageBitmap(new Blob([original.bytes as Uint8Array<ArrayBuffer>], { type: original.sticker.mime }));
        // A small copy is enough to judge an outline by, and keeps this quick.
        const scale = Math.min(1, SAMPLE_SIDE / Math.max(big.width, big.height));
        const small = await createImageBitmap(big, { resizeWidth: Math.max(1, Math.round(big.width * scale)), resizeHeight: Math.max(1, Math.round(big.height * scale)), resizeQuality: 'high' });
        big.close();
        bitmaps.current.set(sticker.id, { bitmap: small, sticker });
      }
      if (live) setReady((n) => n + 1);
    })();
    return () => {
      live = false;
    };
  }, [lib, stickers]);

  useEffect(() => {
    const node = host.current;
    if (!node) return;
    node.replaceChildren();
    for (const { bitmap, sticker } of bitmaps.current.values()) {
      const state = fromRecipe(sticker.recipe, previewSize(bitmap.width, bitmap.height));
      const canvas = renderPicture(bitmap, { ...state, edit: { ...state.edit, ...choice } });
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', `${sticker.name} with this outline`);
      node.append(canvas);
    }
  }, [choice, ready]);

  return <div className="style-samples" ref={host} />;
}

export function CollectionStyleSheet({ lib, collectionName, stickers, onClose, onDone }: Props) {
  const [choice, setChoice] = useState<OutlineChoice>(START);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const stills = useMemo(() => stickers.filter((s) => !s.animated), [stickers]);
  const moving = stickers.length - stills.length;

  const apply = async () => {
    setBusy('Starting');
    setProblem('');
    try {
      const report = await restyleOutline(lib, stills.map((s) => s.id), choice, (done, total) => setBusy(`Updating ${Math.min(done + 1, total)} of ${total}`));
      const parts = [report.changed === 1 ? 'Gave 1 sticker the outline.' : `Gave ${report.changed} stickers the outline.`];
      if (report.failed.length) parts.push(`Couldn’t change ${report.failed.length}: ${report.failed[0]}.`);
      onDone(parts.join(' '), report.undo);
      onClose();
    } catch (error) {
      setProblem((error as Error).message);
      setBusy('');
    }
  };

  return (
    <Sheet label="Outline for the collection" kind="panel" onClose={onClose}>
      <h2 className="sheet-title">Outline for “{collectionName}”</h2>
      <p className="hint style-hint">
        Gives every sticker here the same outline. Each one keeps its own crop, words and cutout, and you can change this again any time.
      </p>
      {stills.length > 0 && <Samples lib={lib} stickers={stills.slice(0, SAMPLES)} choice={choice} />}
      <div className="style-controls">
        <OutlineControls value={choice} onChange={(change) => setChoice((current) => ({ ...current, ...change }))} />
      </div>
      {moving > 0 && (
        <p className="hint style-hint">
          {moving === 1 ? '1 moving picture is' : `${moving} moving pictures are`} left as they are. An outline can only go on still stickers.
        </p>
      )}
      {stills.length === 0 && <p className="hint style-hint">There are no still stickers in this collection.</p>}
      {problem && (
        <p className="error style-hint" role="alert">
          {problem}
        </p>
      )}
      <button type="button" className="button primary sheet-new" disabled={!!busy || stills.length === 0} onClick={() => void apply()}>
        {busy || `Apply to ${stills.length} ${stills.length === 1 ? 'sticker' : 'stickers'}`}
      </button>
    </Sheet>
  );
}
