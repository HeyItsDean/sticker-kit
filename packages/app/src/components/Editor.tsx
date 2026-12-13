import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointer, type RefObject } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Library, Undo } from '@stickerkit/core';
import {
  NEUTRAL_EDIT,
  SIZES,
  dragCorner,
  editedName,
  largestRect,
  panRect,
  render,
  turned,
  turnEdit,
  turnedSize,
  type Corner,
  type Edit,
  type Rect,
  type Source,
  type TurnAction,
} from '../edit';
import { OutlineControls, Swatches } from './OutlineControls';
import { ReshapePanel, type ReshapeSection } from './ReshapePanel';
import { naturalRatio, shapeOutline, type ShapeSpec } from '../shapes';
import { NO_ZOOM, cropZoom, zoomStyle } from '../cropZoom';
import { fromRecipe, isPlain, previewSize, renderPicture, toRecipe, type PictureEdit } from '../recipe';
import { toPngBytes } from '../edit';
import { findSubject, warmUp } from '../cutout/ai';
import { MODELS, isReady, modelOf, type ModelId } from '../cutout/models';
import { cutOut, pixelsOf, withGhost } from '../cutout/draw';
import { NO_REFINE, cuts, colourKeep, edgeKeep, intersect, newMask, stroke, type Mask, type Refine } from '../cutout/mask';
import { makeEncoder, type Encoder } from '../compress/client';
import { NEUTRAL_STILL, hasAlpha, type AvifResult, type StillOut, type StillResult } from '../compress/still';
import { useLeave, useObjectUrl } from '../hooks';
import { SizeReadout, StillControls } from './CompressPanel';
import { downloadFile } from '../platform';
import { BackgroundPreview } from './BackgroundPreview';
import { Icon, type IconName } from './Icon';

/** The pixels of a drawn picture, for the encoder. */
function pixelsOf2(canvas: HTMLCanvasElement) {
  const data = canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, canvas.width, canvas.height);
  return { rgba: data.data, width: data.width, height: data.height };
}

export type Tool = 'cutout' | 'reshape' | 'text' | 'outline' | 'size' | 'compress';
type Method = 'subject' | 'edges' | 'colour' | 'brush';

const METHODS: { id: Method; label: string }[] = [
  { id: 'subject', label: 'Subject' },
  { id: 'edges', label: 'Edges' },
  { id: 'colour', label: 'Colour' },
  { id: 'brush', label: 'Brush' },
];

const TOOLS: { id: Tool; label: string; icon: IconName }[] = [
  { id: 'reshape', label: 'Reshape', icon: 'crop' },
  { id: 'cutout', label: 'Cutout', icon: 'cutout' },
  { id: 'text', label: 'Text', icon: 'text' },
  { id: 'outline', label: 'Outline', icon: 'outline' },
  { id: 'size', label: 'Size', icon: 'size' },
  { id: 'compress', label: 'Compress', icon: 'shrink' },
];


/** Previews are drawn from a smaller copy (see PREVIEW_SIDE) so dragging stays smooth. The saved file uses the original. */
function previewOf(source: ImageBitmap): HTMLCanvasElement {
  const [width, height] = previewSize(source.width, source.height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.drawImage(source, 0, 0, width, height);
  return canvas;
}

interface Props {
  lib: Library;
  id: string;
  /** Called after saving with a message, and a way to undo it. */
  onSaved(message: string, undo?: Undo): void;
  onClose(): void;
  /** Lets the app's back button ask the editor to close, so unsaved changes are not lost silently. */
  backRef: RefObject<(() => void) | null>;
  /** Open on this tool. The app opens on Cutout right after a picture is added. */
  startTool?: Tool;
}

export function Editor({ lib, id, onSaved, onClose, backRef, startTool = 'reshape' }: Props) {
  const record = useLiveQuery(() => lib.db.stickers.get(id), [lib, id]);
  const memberOf = useLiveQuery(() => lib.collectionsOf(id), [lib, id]) ?? [];
  const [full, setFull] = useState<ImageBitmap>();
  const [problem, setProblem] = useState('');
  const [edit, setEdit] = useState<Edit>(NEUTRAL_EDIT);
  const [tool, setTool] = useState<Tool>(startTool);
  const [section, setSection] = useState<ReshapeSection>('crop');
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
  // How the finished picture is stored. The original is always kept, so this can be changed again later.
  const [stillOut, setStillOut] = useState<StillOut>(NEUTRAL_STILL);
  const encoder = useRef<Encoder | undefined>(undefined);
  const [sized, setSized] = useState<{ made: StillResult & { fits: boolean }; alpha: boolean }>();
  const [sizing, setSizing] = useState(false);
  const [estimate, setEstimate] = useState<number | null>(null);
  const [avif, setAvif] = useState<{ busy: boolean; result: AvifResult | null; error?: string }>({ busy: false, result: null });
  const [compare, setCompare] = useState<'before' | 'after'>('before');
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const [leaving, leave] = useLeave(onClose);

  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [previewing, setPreviewing] = useState(false);
  const [room, setRoom] = useState({ w: 0, h: 0 });

  // What the editor opened with, to tell whether anything has changed since. The original's bytes are kept for "Save as copy".
  const started = useRef<PictureEdit | undefined>(undefined);
  const originalBytes = useRef<Uint8Array | undefined>(undefined);
  // A sticker made still from a moving picture must stay still when its edits are cleared, so it never reverts to moving.
  const originalMoves = useRef(false);

  // The original is opened, not the edited picture, so every change can be made again from the start.
  useEffect(() => {
    let live = true;
    void lib.originalOf(id).then(async (file) => {
      if (!file) return setProblem('This sticker is no longer in your library.');
      try {
        const bitmap = await createImageBitmap(new Blob([file.bytes as BlobPart], { type: file.sticker.mime }));
        if (!live) return;
        const opened = fromRecipe(file.sticker.recipe, previewSize(bitmap.width, bitmap.height));
        started.current = opened;
        originalBytes.current = file.bytes;
        originalMoves.current = file.animated;
        setEdit(opened.edit);
        setMask(opened.mask);
        setRefine(opened.refine);
        setFull(bitmap);
      } catch {
        if (live) setProblem('This picture can’t be opened for editing.');
      }
    });
    return () => {
      live = false;
    };
  }, [lib, id]);

  const preview = useMemo(() => (full ? previewOf(full) : undefined), [full]);
  const opened = started.current;
  const plainStill = JSON.stringify(stillOut) === JSON.stringify(NEUTRAL_STILL);
  const changed =
    !!opened &&
    (JSON.stringify(edit) !== JSON.stringify(opened.edit) || mask !== opened.mask || refine.trim !== opened.refine.trim || refine.soften !== opened.refine.soften || !plainStill);
  const edited = !!record?.source;
  const patch = useCallback((change: Partial<Edit>) => setEdit((current) => ({ ...current, ...change })), []);

  // The size of the finished picture, made for real in the background a moment after the last change.
  useEffect(() => {
    if (tool !== 'compress' || !full || !preview) return;
    setSizing(true);
    setEstimate(null);
    setAvif({ busy: false, result: null });
    const timer = setTimeout(() => {
      const rendered = renderPicture(full, current());
      const pixels = pixelsOf2(rendered);
      encoder.current ??= makeEncoder();
      encoder.current
        .still(pixels, stillOut, null, setEstimate)
        .then((made) => {
          setSized({ made, alpha: hasAlpha(pixels.rgba) });
          setSizing(false);
        })
        .catch((error: Error) => error.message !== 'Stopped' && (setProblem(error.message), setSizing(false)));
    }, 400);
    return () => {
      clearTimeout(timer);
      encoder.current?.cancel();
    };
  }, [tool, full, preview, edit, mask, refine, stillOut]);
  useEffect(() => () => encoder.current?.cancel(), []);

  /** An AVIF copy of the picture as it is now, to download for a website. */
  const makeAvif = () => {
    if (!full) return;
    setAvif({ busy: true, result: null });
    const pixels = pixelsOf2(renderPicture(full, current()));
    encoder.current ??= makeEncoder();
    encoder.current
      .avif(pixels, stillOut.quality)
      .then((result) => setAvif({ busy: false, result }))
      .catch((error: Error) => setAvif({ busy: false, result: null, error: error.message === 'Stopped' ? undefined : 'AVIF couldn’t be made on this device.' }));
  };
  const downloadAvif = () => {
    if (!avif.result || !record) return;
    onSaved(downloadFile(`${editedName(record.name)}.avif`, avif.result.bytes, 'image/avif'));
  };
  const afterUrl = useObjectUrl(sized?.made.bytes, sized?.made.mime ?? 'image/png');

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
  const cropping = tool === 'reshape' && section === 'crop';
  const shaping = tool === 'reshape' && section !== 'crop' && edit.shape.id !== '';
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

  // While cropping, the stage zooms in on the kept part. It holds still during a drag and settles on the new crop at the end.
  const [dragging, setDragging] = useState(false);
  const [aim, setAim] = useState(edit.crop);
  useEffect(() => {
    if (!dragging) setAim(edit.crop);
  }, [dragging, edit.crop]);

  const view = useMemo(() => {
    if (!shown || !room.w || !room.h) return { w: 0, h: 0 };
    const scale = Math.min(room.w / shown.width, room.h / shown.height);
    return { w: Math.floor(shown.width * scale), h: Math.floor(shown.height * scale) };
  }, [shown, room]);

  const zoom = useMemo(() => (cropping ? cropZoom(aim, view, room) : NO_ZOOM), [cropping, aim, view, room]);

  useEffect(() => {
    const target = canvas.current;
    if (!target || !shown) return;
    target.width = shown.width;
    target.height = shown.height;
    target.getContext('2d')!.drawImage(shown, 0, 0);
  }, [shown, view.w]);

  // -------- Pointer work on the picture: moving the crop, and moving the text.
  const drag = useRef<{ kind: 'move' | Corner | 'text' | 'shape'; start: { x: number; y: number }; client: { x: number; y: number; w: number; h: number; slides: boolean }; origin: Rect; text: { x: number; y: number }; shape: { x: number; y: number } } | null>(null);

  const point = (event: ReactPointer) => {
    const box = canvas.current!.getBoundingClientRect();
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
  };

  const begin = (kind: 'move' | Corner | 'text' | 'shape') => (event: ReactPointer) => {
    event.preventDefault();
    const picture = canvas.current!.getBoundingClientRect();
    const slides = kind === 'move' && zoom.scale > 1.001;
    // Panning a zoomed picture lets the zoom follow the crop live, so the frame stays still and the picture slides.
    if (!slides) setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { kind, start: point(event), client: { x: event.clientX, y: event.clientY, w: picture.width, h: picture.height, slides }, origin: edit.crop, text: { x: edit.text.x, y: edit.text.y }, shape: { x: edit.shape.x, y: edit.shape.y } };
  };

  const track = (event: ReactPointer) => {
    const active = drag.current;
    if (!active || !shown) return;
    const now = point(event);
    if (active.kind === 'move') {
      const c = active.client;
      patch({ crop: panRect(active.origin, event.clientX - c.x, event.clientY - c.y, c.w, c.h, c.slides) });
    } else if (active.kind === 'shape') {
      // The stage shows the finished picture, so a drag on it is turned into a share of the kept part.
      const keptW = Math.max(1, Math.round(edit.crop.w * (cut ? turnedSize(cut.width, cut.height, edit.turns)[0] : 1)));
      const keptH = Math.max(1, Math.round(edit.crop.h * (cut ? turnedSize(cut.width, cut.height, edit.turns)[1] : 1)));
      const snap = (v: number) => (Math.abs(v - 0.5) < 0.025 ? 0.5 : Math.min(1, Math.max(0, v)));
      patch({
        shape: {
          ...edit.shape,
          x: snap(active.shape.x + ((now.x - active.start.x) * shown.width) / keptW),
          y: snap(active.shape.y + ((now.y - active.start.y) * shown.height) / keptH),
        },
      });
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
    setDragging(false);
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

  /** Turns and flips as the person sees them. The crop turns with the picture, and so does its shape. */
  const turn = (action: TurnAction) => {
    patch(turnEdit(edit, action));
    if (action === 'left' || action === 'right') setRatio((r) => (r ? 1 / r : r));
  };

  /** Choosing a shape that keeps its proportions also squares the crop, so the picture isn't left with empty sides. */
  const changeShape = (change: Partial<ShapeSpec>) => {
    const next = { ...edit.shape, ...change };
    const picked = change.id !== undefined && change.id !== '' && change.id !== edit.shape.id;
    const untouched = edit.crop.x === 0 && edit.crop.y === 0 && edit.crop.w === 1 && edit.crop.h === 1;
    if (picked && untouched && naturalRatio(next) === 1 && cut) {
      const [tw, th] = turnedSize(cut.width, cut.height, edit.turns);
      patch({ shape: next, crop: largestRect(1, tw, th) });
      setRatio(1);
    } else patch({ shape: next });
  };

  const chooseRatio = (next: number | null) => {
    setRatio(next);
    if (!shown) return;
    patch({ crop: largestRect(next, shown.width, shown.height) });
  };

  const current = (): PictureEdit => ({ edit, mask, maskSize: preview ? [preview.width, preview.height] : [0, 0], refine });

  /** Saves into this sticker (its original stays), or as a new sticker next to it. */
  const save = async (asCopy: boolean) => {
    if (!full || !record || !preview) return;
    setSaving(true);
    setProblem('');
    try {
      const state = current();
      if (!asCopy && isPlain(state) && !originalMoves.current && plainStill) {
        // Nothing left of the edit: the sticker goes back to being its original.
        const undo = await lib.revert(id);
        onSaved(`“${record.name}” is back to the original.`, undo ?? undefined);
        leave();
        return;
      }
      const rendered = renderPicture(full, state);
      const made = plainStill ? null : await encoder.current!.still(pixelsOf2(rendered), stillOut, null);
      const bytes = made ? made.bytes : await toPngBytes(rendered);
      const ext = made ? { 'image/png': 'png', 'image/webp': 'webp', 'image/jpeg': 'jpg' }[made.mime] : 'png';
      if (!asCopy) {
        const undo = await lib.applyEdit(id, { bytes, recipe: toRecipe(state, originalMoves.current) });
        onSaved(`Saved “${record.name}”. The original is kept, so you can change it again.`, undo);
      } else {
        const report = await lib.add([{ name: `${editedName(record.name)}.${ext}`, bytes }], { skipHome: true });
        const [newId] = [...report.added, ...report.existing];
        if (!newId) throw new Error(report.skipped[0]?.reason ?? 'Couldn’t save the picture');
        if (report.added.length && originalBytes.current) await lib.attachSource(newId, originalBytes.current, toRecipe(state, originalMoves.current));
        for (const collection of memberOf) await lib.addToCollection(collection, [newId]);
        await lib.ensureHomes([newId]);
        onSaved(`Saved “${editedName(record.name)}” as a new sticker.`);
      }
      leave();
    } catch (error) {
      setProblem((error as Error).message);
      setSaving(false);
    }
  };

  /** Puts every setting back to none. Saving then returns the sticker to its original. */
  const resetAll = () => {
    setEdit(NEUTRAL_EDIT);
    setMask(null);
    setPast([]);
    setRefine(NO_REFINE);
    setRatio(null);
    setStillOut(NEUTRAL_STILL);
  };

  if (!record || record.deletedAt !== null) return null;

  const crop = edit.crop;
  const [turnedW, turnedH] = full ? turnedSize(full.width, full.height, edit.turns) : [0, 0];
  // What the crop keeps, in the preview's pixels, for drawing the shape inside the crop box.
  const keptSize: [number, number] = cut ? (([w, h]) => [Math.max(1, Math.round(crop.w * w)), Math.max(1, Math.round(crop.h * h))] as [number, number])(turnedSize(cut.width, cut.height, edit.turns)) : [0, 0];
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
            <button type="button" className="icon-button" aria-label="Preview on light, dark and colour backgrounds" title="Preview on other backgrounds" disabled={!canvas.current} onClick={() => setPreviewing(true)}>
              <Icon name="eye" />
            </button>
            <button type="button" className="icon-button" aria-label="Save as copy" title="Save as copy" disabled={!full || saving || (isPlain(current()) && !originalMoves.current && plainStill)} onClick={() => void save(true)}>
              <Icon name="copy" />
            </button>
            <button type="button" className="icon-button" aria-label="Reset to original" title="Reset to original" disabled={!full || saving || (!edited && isPlain(current()) && plainStill)} onClick={resetAll}>
              <Icon name="undo" />
            </button>
            <button type="button" className="button primary" disabled={!changed || !full || saving} onClick={() => void save(false)}>
              <Icon name="check" />
              <span>{saving ? 'Saving' : 'Save'}</span>
            </button>
          </>
        )}
      </header>

      {previewing && <BackgroundPreview canvas={canvas.current} onClose={() => setPreviewing(false)} />}

      <div className="stage" ref={stage}>
        {problem && !full && <p className="error stage-message">{problem}</p>}
        {!shown && !problem && <p className="stage-message">Opening…</p>}
        {shown && (
          <div className="stage-picture" style={{ width: view.w, height: view.h, transform: zoomStyle(zoom) }}>
            <canvas ref={canvas} aria-label="Preview" />
            {tool === 'compress' && compare === 'after' && afterUrl && <img className="stage-after" src={afterUrl} alt="The result, as it will be saved" />}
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
                  {edit.shape.id !== '' && keptSize[0] > 0 && (
                    <svg className="crop-shape" viewBox={`0 0 ${keptSize[0]} ${keptSize[1]}`} preserveAspectRatio="none" aria-hidden="true">
                      <path d={shapeOutline(edit.shape, keptSize[0], keptSize[1])} fillRule="evenodd" />
                    </svg>
                  )}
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
            {shaping && (
              <div
                className="shape-drag"
                aria-label="Drag to move the shape"
                onPointerDown={begin('shape')}
                onPointerMove={track}
                onPointerUp={release}
                onPointerCancel={release}
              />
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

        {tool === 'reshape' && (
          <ReshapePanel
            section={section}
            onSection={setSection}
            shape={edit.shape}
            onShape={changeShape}
            ratio={ratio}
            onRatio={chooseRatio}
            size={cropPixels && `${cropPixels} px`}
            onTurn={turn}
            sample={cut}
          />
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

        {tool === 'outline' && <OutlineControls value={edit} onChange={patch} />}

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

        {tool === 'compress' && full && (
          <>
            <SizeReadout
              readout={{ before: record.size, after: sized ? sized.made.bytes.length : null, busy: sizing, detail: sized?.made.detail, fits: sized?.made.fits, estimate, quality: sized?.made.quality }}
            >
              <div className="chips compress-compare" role="group" aria-label="Preview">
                <button type="button" className="chip" aria-pressed={compare === 'before'} onClick={() => setCompare('before')}>
                  Before
                </button>
                <button type="button" className="chip" aria-pressed={compare === 'after'} disabled={!sized} onClick={() => setCompare('after')}>
                  After
                </button>
              </div>
            </SizeReadout>
            <StillControls value={stillOut} hasAlpha={sized?.alpha ?? true} onChange={setStillOut} avif={{ ...avif, onMake: makeAvif, onDownload: downloadAvif }} />
          </>
        )}

        {problem && full && (
          <p className="error" role="alert">
            {problem}
          </p>
        )}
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
