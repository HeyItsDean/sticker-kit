import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointer, type RefObject } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Library, Undo } from '@stickerkit/core';
import {
  ASPECTS,
  NEUTRAL_EDIT,
  OUTLINES,
  SIZES,
  contrastOf,
  dragCorner,
  editedName,
  isNeutral,
  largestRect,
  moveRect,
  render,
  toPngBytes,
  turned,
  turnedSize,
  type Corner,
  type Edit,
  type Rect,
  type Source,
} from '../edit';
import { OUTLINE_STYLES } from '../outline';
import { findSubject, warmUp } from '../cutout/ai';
import { MODELS, isReady, modelOf, type ModelId } from '../cutout/models';
import { cutOut, pixelsOf, withGhost } from '../cutout/draw';
import { NO_REFINE, cuts, colourKeep, edgeKeep, intersect, newMask, stroke, type Mask, type Refine } from '../cutout/mask';
import { useLeave } from '../hooks';
import { Icon, type IconName } from './Icon';

export type Tool = 'cutout' | 'crop' | 'rotate' | 'text' | 'outline' | 'size';
type Method = 'subject' | 'edges' | 'colour' | 'brush';

const METHODS: { id: Method; label: string }[] = [
  { id: 'subject', label: 'Subject' },
  { id: 'edges', label: 'Edges' },
  { id: 'colour', label: 'Colour' },
  { id: 'brush', label: 'Brush' },
];

const TOOLS: { id: Tool; label: string; icon: IconName }[] = [
  { id: 'cutout', label: 'Cutout', icon: 'cutout' },
  { id: 'crop', label: 'Crop', icon: 'crop' },
  { id: 'rotate', label: 'Turn', icon: 'rotate' },
  { id: 'text', label: 'Text', icon: 'text' },
  { id: 'outline', label: 'Outline', icon: 'outline' },
  { id: 'size', label: 'Size', icon: 'size' },
];

const COLORS = [
  { name: 'White', value: '#ffffff' },
  { name: 'Black', value: '#111111' },
  { name: 'Yellow', value: '#ffd400' },
  { name: 'Pink', value: '#ff4fa3' },
  { name: 'Blue', value: '#3b82f6' },
  { name: 'Green', value: '#22c55e' },
];

/** Previews are drawn from a smaller copy so dragging stays smooth. The saved file uses the original. */
const PREVIEW_SIDE = 1024;

function previewOf(source: ImageBitmap): HTMLCanvasElement {
  const scale = Math.min(1, PREVIEW_SIDE / Math.max(source.width, source.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

interface Props {
  lib: Library;
  id: string;
  /** Called after saving with a message, and a way to undo a replace. */
  onSaved(message: string, undo?: Undo): void;
  onClose(): void;
  /** Lets the app's back button ask the editor to close, so unsaved changes are not lost silently. */
  backRef: RefObject<(() => void) | null>;
  /** Open on this tool. The app opens on Cutout right after a picture is added. */
  startTool?: Tool;
  /** Start with "Replace the original" ticked. */
  startReplace?: boolean;
}

export function Editor({ lib, id, onSaved, onClose, backRef, startTool = 'crop', startReplace = false }: Props) {
  const record = useLiveQuery(() => lib.db.stickers.get(id), [lib, id]);
  const memberOf = useLiveQuery(() => lib.collectionsOf(id), [lib, id]) ?? [];
  const [full, setFull] = useState<ImageBitmap>();
  const [problem, setProblem] = useState('');
  const [edit, setEdit] = useState<Edit>(NEUTRAL_EDIT);
  const [tool, setTool] = useState<Tool>(startTool);
  const [method, setMethod] = useState<Method>('subject');
  // What the cutout removes, at the preview's size. null until something is cut. Earlier versions are kept for Undo.
  const [mask, setMask] = useState<Mask | null>(null);
  const [past, setPast] = useState<(Mask | null)[]>([]);
  const [refine, setRefine] = useState<Refine>(NO_REFINE);
  const [tolerance, setTolerance] = useState(0.25);
  const [connected, setConnected] = useState(true);
  const [brush, setBrush] = useState({ size: 0.06, restore: false });
  const [busy, setBusy] = useState('');
  const [model, setModel] = useState<ModelId>('fast');
  // Which models are already on the device, so the button can say when a download is needed.
  const [kept, setKept] = useState<Partial<Record<ModelId, boolean>>>({ fast: true });
  const refreshKept = useCallback(() => {
    void Promise.all(MODELS.map(async (m) => [m.id, await isReady(m)] as const)).then((list) => setKept(Object.fromEntries(list)));
  }, []);
  useEffect(refreshKept, [refreshKept]);
  const [ratio, setRatio] = useState<number | null>(null);
  const [replace, setReplace] = useState(startReplace);
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const [leaving, leave] = useLeave(onClose);

  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });

  useEffect(() => {
    let live = true;
    void lib.file(id).then(async (file) => {
      if (!file) return setProblem('This sticker is no longer in your library.');
      try {
        const bitmap = await createImageBitmap(new Blob([file.bytes as BlobPart], { type: file.sticker.mime }));
        if (live) setFull(bitmap);
      } catch {
        if (live) setProblem('This picture can’t be opened for editing.');
      }
    });
    return () => {
      live = false;
    };
  }, [lib, id]);

  const preview = useMemo(() => (full ? previewOf(full) : undefined), [full]);
  const changed = !isNeutral(edit) || mask !== null;
  const patch = useCallback((change: Partial<Edit>) => setEdit((current) => ({ ...current, ...change })), []);

  const requestClose = () => (changed && !asking ? setAsking(true) : leave());
  backRef.current = requestClose;
  useEffect(() => () => void (backRef.current = null), [backRef]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === 'Escape' && requestClose();
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  });

  // Fit the picture into whatever room the screen leaves, whatever the screen is.
  useLayoutEffect(() => {
    const node = stage.current;
    if (!node) return;
    // The content box, so the padding around the picture is not counted as room.
    const watcher = new ResizeObserver(([entry]) => entry && setRoom({ w: entry.contentRect.width, h: entry.contentRect.height }));
    watcher.observe(node);
    return () => watcher.disconnect();
  }, [preview]);

  // While cropping, the whole turned picture shows with the crop drawn over it. Otherwise the finished result shows.
  const cropping = tool === 'crop';
  const cutting = tool === 'cutout';
  // The picture with the cutout applied. Every other tool works on this, so they see what will be saved.
  const cut = useMemo<Source | undefined>(
    () => (preview && mask ? cutOut(preview, mask, preview.width, preview.height, refine) : preview),
    [preview, mask, refine],
  );
  const shown = useMemo<HTMLCanvasElement | undefined>(() => {
    if (!preview || !cut) return undefined;
    // While cutting, the picture shows as it is (not turned or cropped), so a tap lands where the finger is.
    if (cutting) return mask && method === 'brush' ? withGhost(preview, cut as HTMLCanvasElement) : (mask ? (cut as HTMLCanvasElement) : preview);
    return cropping ? turned(cut, edit) : render(cut, edit);
  }, [preview, cut, mask, method, edit, cropping, cutting]);

  useEffect(() => {
    if (cutting && method === 'subject') warmUp();
  }, [cutting, method]);

  const view = useMemo(() => {
    if (!shown || !room.w || !room.h) return { w: 0, h: 0 };
    const scale = Math.min(room.w / shown.width, room.h / shown.height);
    return { w: Math.floor(shown.width * scale), h: Math.floor(shown.height * scale) };
  }, [shown, room]);

  useEffect(() => {
    const target = canvas.current;
    if (!target || !shown) return;
    target.width = shown.width;
    target.height = shown.height;
    target.getContext('2d')!.drawImage(shown, 0, 0);
  }, [shown, view.w]);

  // -------- Pointer work on the picture: moving the crop, and moving the text.
  const drag = useRef<{ kind: 'move' | Corner | 'text'; start: { x: number; y: number }; origin: Rect; text: { x: number; y: number } } | null>(null);

  const point = (event: ReactPointer) => {
    const box = canvas.current!.getBoundingClientRect();
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
  };

  const begin = (kind: 'move' | Corner | 'text') => (event: ReactPointer) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { kind, start: point(event), origin: edit.crop, text: { x: edit.text.x, y: edit.text.y } };
  };

  const track = (event: ReactPointer) => {
    const active = drag.current;
    if (!active || !shown) return;
    const now = point(event);
    if (active.kind === 'move') {
      patch({ crop: moveRect(active.origin, now.x - active.start.x, now.y - active.start.y) });
    } else if (active.kind === 'text') {
      patch({
        text: {
          ...edit.text,
          x: Math.min(1, Math.max(0, active.text.x + now.x - active.start.x)),
          y: Math.min(1, Math.max(0, active.text.y + now.y - active.start.y)),
        },
      });
    } else {
      const bounded = { x: Math.min(1, Math.max(0, now.x)), y: Math.min(1, Math.max(0, now.y)) };
      patch({ crop: dragCorner(active.origin, active.kind, bounded, shown.width, shown.height, ratio) });
    }
  };

  const release = () => {
    drag.current = null;
  };

  // -------- Cutout: every method ends by changing the mask, and every change can be undone.
  const commit = (next: Mask | null) => {
    setPast((list) => [...list.slice(-19), mask]);
    setMask(next);
  };

  const cutWith = (make: () => Mask | Promise<Mask>, working: string) => async () => {
    if (!preview || busy) return;
    setBusy(working);
    setProblem('');
    try {
      const found = await make();
      commit(mask ? intersect(mask, found) : found);
      if (!cuts(found)) setProblem('Nothing to remove there. Try another spot or a higher tolerance.');
    } catch {
      setProblem('The cutout couldn’t run on this device. The Colour and Brush methods still work.');
    } finally {
      setBusy('');
    }
  };

  const pixels = useMemo(() => (preview ? pixelsOf(preview, preview.width, preview.height) : undefined), [preview]);

  const tap = (event: ReactPointer) => {
    if (!preview || !pixels) return;
    const at = point(event);
    void cutWith(
      () => colourKeep(pixels, preview.width, preview.height, [{ x: at.x * preview.width, y: at.y * preview.height }], tolerance, connected),
      'Removing…',
    )();
  };

  const painting = useRef<{ mask: Mask; last: { x: number; y: number } } | null>(null);
  const paint = (event: ReactPointer, first: boolean) => {
    if (!preview) return;
    const at = point(event);
    const spot = { x: at.x * preview.width, y: at.y * preview.height };
    if (first) {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      painting.current = { mask: mask ? mask.slice() : newMask(preview.width, preview.height), last: spot };
      setPast((list) => [...list.slice(-19), mask]);
    }
    const live = painting.current;
    if (!live) return;
    stroke(live.mask, preview.width, preview.height, live.last, spot, brush.size * Math.max(preview.width, preview.height), brush.restore);
    live.last = spot;
    setMask(live.mask.slice());
  };

  const undoCut = () => {
    setMask(past[past.length - 1] ?? null);
    setPast(past.slice(0, -1));
  };

  const turn = (change: Partial<Edit>) => {
    // The crop is measured against the turned picture, so it starts over.
    patch({ ...change, crop: NEUTRAL_EDIT.crop });
    setRatio(null);
  };

  const chooseRatio = (next: number | null) => {
    setRatio(next);
    if (!shown) return;
    patch({ crop: largestRect(next, shown.width, shown.height) });
  };

  const save = async () => {
    if (!full || !record) return;
    setSaving(true);
    setProblem('');
    try {
      const source = mask && preview ? cutOut(full, mask, preview.width, preview.height, refine) : full;
      const bytes = await toPngBytes(render(source, edit));
      const report = await lib.add([{ name: `${editedName(record.name)}.png`, bytes }]);
      const [newId] = [...report.added, ...report.existing];
      if (!newId) throw new Error(report.skipped[0]?.reason ?? 'Couldn’t save the picture');
      for (const collection of memberOf) await lib.addToCollection(collection, [newId]);
      if (replace && newId !== id) {
        const undo = await lib.remove([id]);
        onSaved(`Saved “${editedName(record.name)}” in place of the original.`, undo);
      } else {
        onSaved(`Saved “${editedName(record.name)}” as a new sticker.`);
      }
      leave();
    } catch (error) {
      setProblem((error as Error).message);
      setSaving(false);
    }
  };

  if (!record || record.deletedAt !== null) return null;

  const crop = edit.crop;
  const [turnedW, turnedH] = full ? turnedSize(full.width, full.height, edit.turns) : [0, 0];
  const cropPixels = full ? `${Math.round(crop.w * turnedW)} × ${Math.round(crop.h * turnedH)}` : '';

  return (
    <div className={leaving ? 'editor leaving' : 'editor'} role="dialog" aria-modal="true" aria-label={`Edit ${record.name}`}>
      <header className="editor-bar">
        {asking ? (
          <>
            <span className="grow">Throw away your changes?</span>
            <button type="button" className="button quiet" onClick={() => setAsking(false)}>
              Keep editing
            </button>
            <button type="button" className="button quiet danger" onClick={leave}>
              Discard
            </button>
          </>
        ) : (
          <>
            <button type="button" className="icon-button" aria-label="Close editor" onClick={requestClose}>
              <Icon name="close" />
            </button>
            <h2 className="grow">Edit</h2>
            <button type="button" className="button primary" disabled={!changed || !full || saving} onClick={() => void save()}>
              <Icon name="check" />
              <span>{saving ? 'Saving' : 'Save'}</span>
            </button>
          </>
        )}
      </header>

      <div className="stage" ref={stage}>
        {problem && !full && <p className="error stage-message">{problem}</p>}
        {!shown && !problem && <p className="stage-message">Opening…</p>}
        {shown && (
          <div className="stage-picture" style={{ width: view.w, height: view.h }}>
            <canvas ref={canvas} aria-label="Preview" />
            {cropping && (
              <div className="crop" aria-label="Crop area">
                <div
                  className="crop-box"
                  style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%` }}
                  onPointerDown={begin('move')}
                  onPointerMove={track}
                  onPointerUp={release}
                  onPointerCancel={release}
                >
                  {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                    <span
                      key={corner}
                      className={`crop-handle ${corner}`}
                      role="slider"
                      aria-label={`Resize from the ${corner === 'nw' ? 'top left' : corner === 'ne' ? 'top right' : corner === 'sw' ? 'bottom left' : 'bottom right'}`}
                      onPointerDown={(event) => {
                        event.stopPropagation();
                        begin(corner)(event);
                      }}
                      onPointerMove={track}
                      onPointerUp={release}
                      onPointerCancel={release}
                    />
                  ))}
                </div>
              </div>
            )}
            {cutting && (method === 'colour' || method === 'brush') && (
              <div
                className={`cut-pad ${method}`}
                aria-label={method === 'colour' ? 'Tap the colour to remove' : 'Paint on the picture'}
                onPointerDown={method === 'colour' ? tap : (event) => paint(event, true)}
                onPointerMove={method === 'brush' ? (event) => paint(event, false) : undefined}
                onPointerUp={() => (painting.current = null)}
                onPointerCancel={() => (painting.current = null)}
              />
            )}
            {tool === 'text' && edit.text.value.trim() && (
              <div
                className="text-drag"
                aria-label="Drag to move the text"
                onPointerDown={begin('text')}
                onPointerMove={track}
                onPointerUp={release}
                onPointerCancel={release}
              />
            )}
          </div>
        )}
      </div>

      <section className="editor-panel" aria-label={TOOLS.find((t) => t.id === tool)!.label}>
        {tool === 'cutout' && (
          <>
            <div className="chips" role="group" aria-label="Method">
              {METHODS.map((item) => (
                <button key={item.id} type="button" className="chip" aria-pressed={method === item.id} onClick={() => setMethod(item.id)}>
                  {item.label}
                </button>
              ))}
            </div>

            {method === 'subject' && (
              <>
                <div className="chips" role="group" aria-label="Model">
                  {MODELS.map((item) => (
                    <button key={item.id} type="button" className="chip" aria-pressed={model === item.id} onClick={() => setModel(item.id)}>
                      {item.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="button"
                  disabled={!!busy || !preview}
                  onClick={cutWith(async () => {
                    try {
                      return await findSubject(preview!, preview!.width, preview!.height, model, (share) => setBusy(`Downloading ${Math.round(share * 100)}%`));
                    } finally {
                      refreshKept();
                    }
                  }, kept[model] ? 'Finding the subject…' : 'Downloading…')}
                >
                  <Icon name="cutout" />
                  <span>{busy || (kept[model] ? 'Find the subject' : `Download ${modelOf(model).mb} MB and find`)}</span>
                </button>
                <p className="hint">
                  {modelOf(model).note} It runs on your device, so nothing is uploaded.
                  {!kept[model] && ' The download is kept for next time.'}
                </p>
              </>
            )}

            {method === 'edges' && (
              <>
                <button
                  type="button"
                  className="button"
                  disabled={!!busy || !preview || !pixels}
                  onClick={cutWith(() => edgeKeep(pixels!, preview!.width, preview!.height, tolerance), 'Removing…')}
                >
                  <Icon name="cutout" />
                  <span>{busy || 'Clear the background'}</span>
                </button>
                <ToleranceSlider value={tolerance} onChange={setTolerance} />
                <p className="hint">Removes the colour around the edge. Best on a plain backdrop.</p>
              </>
            )}

            {method === 'colour' && (
              <>
                <ToleranceSlider value={tolerance} onChange={setTolerance} />
                <div className="chips" role="group" aria-label="Where">
                  <button type="button" className="chip" aria-pressed={connected} onClick={() => setConnected(true)}>
                    Connected
                  </button>
                  <button type="button" className="chip" aria-pressed={!connected} onClick={() => setConnected(false)}>
                    Everywhere
                  </button>
                </div>
                <p className="hint">Tap a colour on the picture to remove it.</p>
              </>
            )}

            {method === 'brush' && (
              <>
                <div className="chips" role="group" aria-label="Brush">
                  <button type="button" className="chip" aria-pressed={!brush.restore} onClick={() => setBrush({ ...brush, restore: false })}>
                    Erase
                  </button>
                  <button type="button" className="chip" aria-pressed={brush.restore} onClick={() => setBrush({ ...brush, restore: true })}>
                    Bring back
                  </button>
                </div>
                <label className="slider">
                  <span>Size</span>
                  <input type="range" min={0.02} max={0.16} step={0.01} value={brush.size} onChange={(e) => setBrush({ ...brush, size: Number(e.target.value) })} />
                </label>
              </>
            )}

            {mask && (
              <>
                <label className="slider">
                  <span>Trim edge</span>
                  <input type="range" min={-3} max={6} step={1} value={refine.trim} onChange={(e) => setRefine({ ...refine, trim: Number(e.target.value) })} />
                </label>
                <label className="slider">
                  <span>Soften</span>
                  <input type="range" min={0} max={1} step={0.05} value={refine.soften} onChange={(e) => setRefine({ ...refine, soften: Number(e.target.value) })} />
                </label>
                <div className="tools-row">
                  <button type="button" className="button quiet" onClick={undoCut}>
                    Undo
                  </button>
                  <button
                    type="button"
                    className="button quiet"
                    onClick={() => {
                      commit(null);
                      setRefine(NO_REFINE);
                    }}
                  >
                    Start over
                  </button>
                </div>
              </>
            )}
          </>
        )}

        {tool === 'crop' && (
          <>
            <div className="chips" role="group" aria-label="Shape">
              {ASPECTS.map((aspect) => (
                <button
                  key={aspect.label}
                  type="button"
                  className="chip"
                  aria-pressed={ratio === aspect.ratio}
                  onClick={() => chooseRatio(aspect.ratio)}
                >
                  {aspect.label}
                </button>
              ))}
            </div>
            <p className="hint">
              Drag the corners or the box. {cropPixels && <span>{cropPixels} px</span>}
            </p>
          </>
        )}

        {tool === 'rotate' && (
          <div className="tools-row">
            <button type="button" className="button" onClick={() => turn({ turns: ((edit.turns + 3) % 4) as Edit['turns'] })}>
              <span className="flip-x"><Icon name="rotate" /></span>
              <span>Turn left</span>
            </button>
            <button type="button" className="button" onClick={() => turn({ turns: ((edit.turns + 1) % 4) as Edit['turns'] })}>
              <Icon name="rotate" />
              <span>Turn right</span>
            </button>
            <button type="button" className="button" aria-pressed={edit.flipH} onClick={() => turn({ flipH: !edit.flipH })}>
              <Icon name="flip" />
              <span>Flip across</span>
            </button>
            <button type="button" className="button" aria-pressed={edit.flipV} onClick={() => turn({ flipV: !edit.flipV })}>
              <span className="turn-quarter"><Icon name="flip" /></span>
              <span>Flip down</span>
            </button>
          </div>
        )}

        {tool === 'text' && (
          <>
            <input
              className="field"
              aria-label="Words on the sticker"
              placeholder="Type something"
              maxLength={80}
              value={edit.text.value}
              onChange={(e) => patch({ text: { ...edit.text, value: e.target.value } })}
            />
            <Swatches label="Text colour" value={edit.text.color} onPick={(color) => patch({ text: { ...edit.text, color } })} />
            <label className="slider">
              <span>Size</span>
              <input
                type="range"
                min={0.08}
                max={0.4}
                step={0.01}
                value={edit.text.size}
                onChange={(e) => patch({ text: { ...edit.text, size: Number(e.target.value) } })}
              />
            </label>
            {edit.text.value.trim() && <p className="hint">Drag on the picture to move the words.</p>}
          </>
        )}

        {tool === 'outline' && (
          <>
            <div className="chips" role="group" aria-label="Style">
              {OUTLINE_STYLES.map((style) => (
                <button key={style.id} type="button" className="chip" aria-pressed={edit.outlineStyle === style.id} onClick={() => patch({ outlineStyle: style.id, outline: edit.outline || 0.04 })}>
                  {style.label}
                </button>
              ))}
            </div>
            <div className="chips" role="group" aria-label="Thickness">
              {OUTLINES.map((outline) => (
                <button
                  key={outline.label}
                  type="button"
                  className="chip"
                  aria-pressed={edit.outline === outline.value}
                  onClick={() => patch({ outline: outline.value })}
                >
                  {outline.label}
                </button>
              ))}
            </div>
            <Swatches label="Outline colour" value={edit.outlineColor} onPick={(outlineColor) => patch({ outlineColor })} />
            {edit.outline > 0 && (
              <div className="chips" role="group" aria-label="Edge">
                <button type="button" className="chip" aria-pressed={edit.outlineSmooth} onClick={() => patch({ outlineSmooth: true })}>
                  Smooth
                </button>
                <button type="button" className="chip" aria-pressed={!edit.outlineSmooth} onClick={() => patch({ outlineSmooth: false })}>
                  Follow shape
                </button>
              </div>
            )}
          </>
        )}

        {tool === 'size' && (
          <>
            <div className="chips" role="group" aria-label="Longest side">
              {SIZES.map((size) => (
                <button
                  key={size.label}
                  type="button"
                  className="chip"
                  aria-pressed={edit.maxSide === size.value}
                  onClick={() => patch({ maxSide: size.value })}
                >
                  {size.label}
                </button>
              ))}
            </div>
            <p className="hint">Smaller files send faster. Chat apps usually want 512 px.</p>
          </>
        )}

        {problem && full && (
          <p className="error" role="alert">
            {problem}
          </p>
        )}
        {record.animated && <p className="hint">This one moves. An edited copy is a still picture, so keep the original.</p>}
        <label className="check replace">
          <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
          Replace the original (you can undo)
        </label>
      </section>

      <nav className="editor-tools" aria-label="Editing tools">
        {TOOLS.map((item) => (
          <button key={item.id} type="button" aria-pressed={tool === item.id} onClick={() => setTool(item.id)}>
            <Icon name={item.icon} />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

function ToleranceSlider({ value, onChange }: { value: number; onChange(value: number): void }) {
  return (
    <label className="slider">
      <span>Tolerance</span>
      <input type="range" min={0.05} max={0.8} step={0.05} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

function Swatches({ label, value, onPick }: { label: string; value: string; onPick(color: string): void }) {
  return (
    <div className="swatches" role="group" aria-label={label}>
      {COLORS.map((color) => (
        <button
          key={color.value}
          type="button"
          className="swatch"
          aria-label={color.name}
          aria-pressed={value === color.value}
          style={{ background: color.value, color: contrastOf(color.value) }}
          onClick={() => onPick(color.value)}
        >
          {value === color.value && <Icon name="check" />}
        </button>
      ))}
    </div>
  );
}
