import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointer, type RefObject } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Library, Undo } from '@stickerkit/core';
import { SIZES, dragCorner, editedName, largestRect, panRect, type Corner, type Rect } from '../edit';
import { GIF_LOOPS, GIF_SPEEDS, applyGifSettings } from '../gif';
import { NEUTRAL_GIF, isNeutralGif, keptRange, normaliseGifEdit, onlyTiming, outputSize, playOrder, scaledDelay, type GifEdit } from '../gifedit';
import { makeEncoder, type Encoder } from '../compress/client';
import { eachFrameOf, inspectAnimation, type Animation } from '../compress/frames';
import { frameAtAny, type Rendered } from '../compress/pipeline';
import { useLeave, useObjectUrl } from '../hooks';
import { BackgroundPreview } from './BackgroundPreview';
import { Icon, type IconName } from './Icon';
import { NO_ZOOM, cropZoom, zoomStyle } from '../cropZoom';
import { ReshapePanel, type ReshapeSection } from './ReshapePanel';
import { applyShapeLayer, buildShapeLayer, naturalRatio, shapeOutline, type ShapeSpec } from '../shapes';
import { MovingControls, SizeReadout } from './CompressPanel';
import { RangeScrubber } from './RangeScrubber';

type Tool = 'trim' | 'speed' | 'reshape' | 'size' | 'compress' | 'still';

const TOOLS: { id: Tool; label: string; icon: IconName }[] = [
  { id: 'trim', label: 'Trim', icon: 'clock' },
  { id: 'speed', label: 'Speed', icon: 'refresh' },
  { id: 'reshape', label: 'Reshape', icon: 'crop' },
  { id: 'size', label: 'Size', icon: 'size' },
  { id: 'compress', label: 'Compress', icon: 'shrink' },
  { id: 'still', label: 'Still', icon: 'still' },
];

/** Previews are drawn from small copies of each frame so playing and dragging stay smooth. */
const PREVIEW_SIDE = 480;

interface Preview {
  frames: HTMLCanvasElement[];
  /** Hundredths of a second, as in the file. */
  delays: number[];
}

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function toPng(rgba: Uint8ClampedArray, width: number, height: number): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Couldn’t make the picture');
  return new Uint8Array(await blob.arrayBuffer());
}

const seconds = (hundredths: number) => `${(hundredths / 100).toFixed(1)} s`;

interface Props {
  lib: Library;
  id: string;
  onSaved(message: string, undo?: Undo): void;
  onClose(): void;
  backRef: RefObject<(() => void) | null>;
}

/** The editor for moving pictures: frame-aware, with its own tools. Stills use the sticker editor. */
export function GifEditor({ lib, id, onSaved, onClose, backRef }: Props) {
  const record = useLiveQuery(() => lib.db.stickers.get(id), [lib, id]);
  const memberOf = useLiveQuery(() => lib.collectionsOf(id), [lib, id]) ?? [];
  const [picture, setPicture] = useState<Animation>();
  const [preview, setPreview] = useState<Preview>();
  const [problem, setProblem] = useState('');
  const [note, setNote] = useState('');
  const [edit, setEdit] = useState<GifEdit>(NEUTRAL_GIF);
  const [tool, setTool] = useState<Tool>('trim');
  const [section, setSection] = useState<ReshapeSection>('crop');
  const [head, setHead] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [ratio, setRatio] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const [leaving, leave] = useLeave(onClose);

  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [previewing, setPreviewing] = useState(false);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const started = useRef<GifEdit>(NEUTRAL_GIF);
  const originalBytes = useRef<Uint8Array | undefined>(undefined);
  const encoder = useRef<Encoder | undefined>(undefined);
  const [result, setResult] = useState<{ key: string; made: Rendered }>();
  const [estimate, setEstimate] = useState<number | null>(null);
  const [progress, setProgress] = useState(0);
  const [compare, setCompare] = useState<'before' | 'after'>('before');
  /** The handles while Trim is open. They only become the picture's trim when applied. */
  const [draft, setDraft] = useState<[number, number]>([0, 0]);

  // The original is opened, not the edited GIF, so every change can be made again from the start.
  useEffect(() => {
    let live = true;
    void lib.originalOf(id).then(async (file) => {
      if (!file) return setProblem('This picture is no longer in your library.');
      const info = inspectAnimation(file.bytes);
      if (!info) return setProblem(file.sticker.mime === 'image/png' ? 'Moving PNGs can’t be edited yet. GIF and WebP can.' : 'This picture can’t be opened for editing.');
      originalBytes.current = file.bytes;
      const opened = normaliseGifEdit(file.sticker.recipe?.kind === 'gif' ? file.sticker.recipe.edit : undefined);
      started.current = opened;
      setPicture(info);
      setEdit(opened);
      setHead(keptRange(opened, info.count)[0]);
      setDraft(keptRange(opened, info.count));
      const scale = Math.min(1, PREVIEW_SIDE / Math.max(info.width, info.height));
      const [w, h] = [Math.max(1, Math.round(info.width * scale)), Math.max(1, Math.round(info.height * scale))];
      const full = document.createElement('canvas');
      full.width = info.width;
      full.height = info.height;
      const frames: HTMLCanvasElement[] = [];
      const delays: number[] = [];
      try {
        for await (const frame of eachFrameOf(file.bytes)) {
          if (!live) return;
          full.getContext('2d')!.putImageData(new ImageData(frame.rgba as Uint8ClampedArray<ArrayBuffer>, info.width, info.height), 0, 0);
          const small = document.createElement('canvas');
          small.width = w;
          small.height = h;
          small.getContext('2d')!.drawImage(full, 0, 0, w, h);
          frames.push(small);
          // Kept in hundredths of a second, as the editor's timing maths expects.
          delays.push(frame.delay / 10);
          if (frame.index % 4 === 3) await pause();
        }
        if (live) setPreview({ frames, delays });
      } catch {
        if (live) setProblem('This picture can’t be opened for editing.');
      }
    });
    return () => {
      live = false;
    };
  }, [lib, id]);

  const patch = useCallback((change: Partial<GifEdit>) => setEdit((current) => ({ ...current, ...change })), []);
  // The size of the finished picture, made for real in the background a moment after the last change.
  const editKey = JSON.stringify(edit);
  useEffect(() => {
    if ((tool !== 'compress' && tool !== 'size') || !originalBytes.current || !picture || result?.key === editKey) return;
    const key = editKey;
    setProgress(0);
    setEstimate(null);
    const timer = setTimeout(() => {
      encoder.current ??= makeEncoder();
      encoder.current
        .animation(originalBytes.current!, edit, setProgress, setEstimate)
        .then((made) => setResult({ key, made }))
        .catch((error: Error) => error.message !== 'Stopped' && setProblem(error.message));
    }, 450);
    return () => {
      clearTimeout(timer);
      encoder.current?.cancel();
    };
  }, [tool, editKey, picture, result?.key]);
  useEffect(() => () => encoder.current?.cancel(), []);
  const afterUrl = useObjectUrl(result?.made.bytes, result?.made.mime ?? 'image/gif');

  const changed = JSON.stringify(edit) !== JSON.stringify(started.current);
  const count = picture?.count ?? 0;
  const trimming = tool === 'trim';
  // Trim shows the whole picture with the handles; every other tool works on what was kept.
  const [kept0, kept1] = keptRange(edit, count);
  const [from, to] = trimming ? [Math.min(draft[0], count - 1), Math.min(draft[1], count - 1)] : [kept0, kept1];
  const order = useMemo(() => playOrder({ ...edit, from, to }, count), [edit, from, to, count]);

  const requestClose = () => (changed && !asking ? setAsking(true) : leave());
  backRef.current = requestClose;
  useEffect(() => () => void (backRef.current = null), [backRef]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === 'Escape' && requestClose();
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  });

  useLayoutEffect(() => {
    const node = stage.current;
    if (!node) return;
    const watcher = new ResizeObserver(([entry]) => entry && setRoom({ w: entry.contentRect.width, h: entry.contentRect.height }));
    watcher.observe(node);
    return () => watcher.disconnect();
  }, [preview]);

  // Playing: each frame stays for its own delay at the chosen speed, and only the kept frames play, in order.
  useEffect(() => {
    if (!playing || !preview || !order.length) return;
    const at = order.indexOf(head);
    const timer = setTimeout(
      () => setHead(order[(at + 1) % order.length]),
      (scaledDelay(preview.delays[head] ?? 10, edit.speed) * 10),
    );
    if (at < 0) {
      clearTimeout(timer);
      setHead(order[0]);
    }
    return () => clearTimeout(timer);
  }, [playing, preview, order, head, edit.speed]);

  const cropping = tool === 'reshape' && section === 'crop';
  const shaping = tool === 'reshape' && section !== 'crop' && edit.shape.id !== '';
  const crop = edit.crop;
  const size = preview?.frames[0] ? [preview.frames[0].width, preview.frames[0].height] : [0, 0];
  // The crop shows over the whole picture. Otherwise only the part that is kept is drawn.
  const area = cropping ? { x: 0, y: 0, w: 1, h: 1 } : crop;
  const shownW = Math.max(1, Math.round(size[0] * area.w));
  const shownH = Math.max(1, Math.round(size[1] * area.h));
  const view = useMemo(() => {
    if (!size[0] || !room.w || !room.h) return { w: 0, h: 0 };
    const scale = Math.min(room.w / shownW, room.h / shownH);
    return { w: Math.floor(shownW * scale), h: Math.floor(shownH * scale) };
  }, [size[0], room, shownW, shownH]);

  // While cropping, the stage zooms in on the kept part. It holds still during a drag and settles on the new crop at the end.
  const [dragging, setDragging] = useState(false);
  const [aim, setAim] = useState(edit.crop);
  useEffect(() => {
    if (!dragging) setAim(edit.crop);
  }, [dragging, edit.crop]);
  const zoom = useMemo(() => (cropping ? cropZoom(aim, view, room) : NO_ZOOM), [cropping, aim, view, room]);

  useEffect(() => {
    const target = canvas.current;
    const frame = preview?.frames[head];
    if (!target || !frame) return;
    target.width = shownW;
    target.height = shownH;
    const ctx = target.getContext('2d')!;
    ctx.drawImage(frame, Math.round(size[0] * area.x), Math.round(size[1] * area.y), shownW, shownH, 0, 0, shownW, shownH);
    // The shape shows on the result, not while the crop is being set (the crop shows the whole picture).
    const layer = cropping ? null : buildShapeLayer(edit.shape, shownW, shownH);
    if (layer) {
      const image = ctx.getImageData(0, 0, shownW, shownH);
      applyShapeLayer(image.data, layer);
      ctx.putImageData(image, 0, 0);
    }
  }, [preview, head, shownW, shownH, area.x, area.y, view.w, cropping, edit.shape]);

  // -------- Moving the crop
  const drag = useRef<{ kind: 'move' | Corner | 'shape'; start: { x: number; y: number }; client: { x: number; y: number; w: number; h: number; slides: boolean }; origin: Rect; shape: { x: number; y: number } } | null>(null);
  const point = (event: ReactPointer) => {
    const box = canvas.current!.getBoundingClientRect();
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
  };
  const begin = (kind: 'move' | Corner | 'shape') => (event: ReactPointer) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const picture = canvas.current!.getBoundingClientRect();
    const slides = kind === 'move' && zoom.scale > 1.001;
    if (!slides) setDragging(true);
    drag.current = { kind, start: point(event), client: { x: event.clientX, y: event.clientY, w: picture.width, h: picture.height, slides }, origin: edit.crop, shape: { x: edit.shape.x, y: edit.shape.y } };
  };
  const track = (event: ReactPointer) => {
    const active = drag.current;
    if (!active || !size[0]) return;
    const now = point(event);
    if (active.kind === 'shape') return;
    if (active.kind === 'move') patch({ crop: panRect(active.origin, event.clientX - active.client.x, event.clientY - active.client.y, active.client.w, active.client.h, active.client.slides) });
    else patch({ crop: dragCorner(active.origin, active.kind, { x: Math.min(1, Math.max(0, now.x)), y: Math.min(1, Math.max(0, now.y)) }, size[0], size[1], ratio) });
  };
  const release = () => {
    drag.current = null;
    setDragging(false);
  };
  const chooseRatio = (next: number | null) => {
    setRatio(next);
    if (size[0]) patch({ crop: largestRect(next, size[0], size[1]) });
  };

  /** Choosing a shape that keeps its proportions also squares the crop, so the picture isn't left with empty sides. */
  const changeShape = (change: Partial<ShapeSpec>) => {
    const next = { ...edit.shape, ...change };
    const picked = change.id !== undefined && change.id !== '' && change.id !== edit.shape.id;
    const untouched = crop.x === 0 && crop.y === 0 && crop.w === 1 && crop.h === 1;
    if (picked && untouched && naturalRatio(next) === 1 && size[0]) {
      patch({ shape: next, crop: largestRect(1, size[0], size[1]) });
      setRatio(1);
    } else patch({ shape: next });
  };

  const moveShape = (event: ReactPointer) => {
    const active = drag.current;
    if (!active || active.kind !== 'shape' || !size[0]) return;
    const now = point(event);
    const snap = (v: number) => (Math.abs(v - 0.5) < 0.025 ? 0.5 : Math.min(1, Math.max(0, v)));
    patch({
      shape: {
        ...edit.shape,
        x: snap(active.shape.x + ((now.x - active.start.x) * shownW) / Math.max(1, Math.round(size[0] * crop.w))),
        y: snap(active.shape.y + ((now.y - active.start.y) * shownH) / Math.max(1, Math.round(size[1] * crop.h))),
      },
    });
  };

  const choose = (tab: Tool) => {
    setTool(tab);
    setCompare('before');
    // Reshape keeps playing so the crop can be judged on the moving picture. Still needs one frame to hold.
    if (tab === 'still') setPlaying(false);
    if (tab === 'reshape') setPlaying(true);
    if (tab === 'trim') {
      setDraft([kept0, kept1]);
      setPlaying(true);
    } else setHead((h) => (h < kept0 || h > kept1 ? kept0 : h));
  };
  const scrub = (frame: number) => {
    setPlaying(false);
    setHead(frame);
  };

  // -------- Saving. Heavy work waits one turn so the button can show it is busy.
  const build = async (): Promise<Rendered> => {
    await pause();
    const original = originalBytes.current!;
    // Only speed or repeats changed on a GIF: the file's own timing is rewritten and no picture is touched.
    if (picture?.kind === 'gif' && onlyTiming(edit)) {
      const bytes = applyGifSettings(original, { speed: edit.speed, loops: edit.loops });
      return { bytes, mime: 'image/gif', ext: 'gif', format: 'gif', width: picture.width, height: picture.height, frames: picture.count, fits: true, detail: 'GIF, pictures untouched' };
    }
    if (result?.key === editKey) return result.made;
    return (encoder.current ??= makeEncoder()).animation(original, edit, setProgress);
  };

  const save = async (asCopy: boolean) => {
    if (!record || !originalBytes.current) return;
    setSaving(true);
    setProblem('');
    try {
      if (!asCopy && isNeutralGif(edit)) {
        const undo = await lib.revert(id);
        onSaved(`“${record.name}” is back to the original.`, undo ?? undefined);
        leave();
        return;
      }
      const made = await build();
      const bytes = made.bytes;
      const recipe = { kind: 'gif' as const, edit };
      if (!asCopy) {
        const undo = await lib.applyEdit(id, { bytes, recipe });
        onSaved(`Saved “${record.name}”. The original is kept, so you can change it again.`, undo);
      } else {
        const report = await lib.add([{ name: `${editedName(record.name)}.${made.ext}`, bytes }], { skipHome: true });
        const [newId] = [...report.added, ...report.existing];
        if (!newId) throw new Error(report.skipped[0]?.reason ?? 'Couldn’t save the picture');
        if (report.added.length) await lib.attachSource(newId, originalBytes.current, recipe);
        for (const collection of memberOf) await lib.addToCollection(collection, [newId]);
        await lib.ensureHomes([newId]);
        onSaved(`Saved “${editedName(record.name)}” as a new ${made.format === 'apng' ? 'APNG' : made.format.toUpperCase()}.`);
      }
      leave();
    } catch (error) {
      setProblem((error as Error).message);
      setSaving(false);
    }
  };

  /** The chosen frame, with the crop and size as shown, as a PNG. */
  const stillBytes = async (): Promise<Uint8Array> => {
    await pause();
    const frame = await frameAtAny(originalBytes.current!, head, edit);
    if (!frame) throw new Error('That frame can’t be read');
    return toPng(frame.rgba, frame.width, frame.height);
  };

  /** Keeps the GIF as it is and adds the chosen frame as a new sticker beside it. */
  const extract = async () => {
    if (!record) return;
    setSaving(true);
    setProblem('');
    setNote('');
    try {
      const bytes = await stillBytes();
      const name = `${record.name} frame ${head + 1}`;
      const report = await lib.add([{ name: `${name}.png`, bytes }], { skipHome: true });
      const [newId] = [...report.added, ...report.existing];
      if (!newId) throw new Error(report.skipped[0]?.reason ?? 'Couldn’t save the picture');
      for (const collection of memberOf) await lib.addToCollection(collection, [newId]);
      await lib.ensureHomes([newId]);
      setNote(report.added.length ? `Added “${name}” as a new sticker. The GIF is unchanged.` : 'That frame is already in your stickers.');
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  /** Turns this picture into a still of the chosen frame. The moving original stays behind it. */
  const freeze = async () => {
    if (!record) return;
    setSaving(true);
    setProblem('');
    try {
      const bytes = await stillBytes();
      const undo = await lib.applyEdit(id, { bytes, recipe: { kind: 'still', edit: {} } });
      onSaved(`Made “${record.name}” still, from frame ${head + 1}. The GIF is kept, so you can undo this.`, undo);
      leave();
    } catch (error) {
      setProblem((error as Error).message);
      setSaving(false);
    }
  };

  if (!record || record.deletedAt !== null) return null;

  const ready = !!preview && !!picture;
  const [outW, outH] = picture ? outputSize(picture.width, picture.height, edit) : [0, 0];
  const keptDuration = preview ? order.reduce((sum, i) => sum + scaledDelay(preview.delays[i] ?? 10, edit.speed), 0) : 0;

  const sizeReadout = ready && picture && (
    <SizeReadout
      readout={{
        before: record.size,
        after: result ? result.made.bytes.length : null,
        busy: result?.key !== editKey,
        detail: result ? `${result.made.detail}, ${seconds(Math.round(result.made.frames ? keptDuration : 0))}` : undefined,
        fits: result?.made.fits,
        progress,
        estimate,
        quality: result?.made.quality,
      }}
    >
      <div className="chips compress-compare" role="group" aria-label="Preview">
        <button type="button" className="chip" aria-pressed={compare === 'before'} onClick={() => setCompare('before')}>
          Before
        </button>
        <button
          type="button"
          className="chip"
          aria-pressed={compare === 'after'}
          disabled={!result}
          onClick={() => {
            setCompare('after');
          }}
        >
          After
        </button>
      </div>
    </SizeReadout>
  );

  return (
    <div className={leaving ? 'editor leaving' : 'editor'} role="dialog" aria-modal="true" aria-label={`Edit ${picture?.kind === 'webp' ? 'WebP' : 'GIF'} ${record.name}`}>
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
            <h2 className="grow">{picture?.kind === 'webp' ? 'Edit WebP' : 'Edit GIF'}</h2>
            <button type="button" className="icon-button" aria-label="Preview on light, dark and colour backgrounds" title="Preview on other backgrounds" disabled={!canvas.current} onClick={() => setPreviewing(true)}>
              <Icon name="eye" />
            </button>
            <button type="button" className="icon-button" aria-label="Save as copy" title="Save as copy" disabled={!ready || saving || isNeutralGif(edit)} onClick={() => void save(true)}>
              <Icon name="copy" />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="Reset to original"
              title="Reset to original"
              disabled={!ready || saving || (isNeutralGif(edit) && !record.source)}
              onClick={() => {
                setEdit(NEUTRAL_GIF);
                setRatio(null);
              }}
            >
              <Icon name="undo" />
            </button>
            <button type="button" className="button primary" disabled={!changed || !ready || saving} onClick={() => void save(false)}>
              <Icon name="check" />
              <span>{saving ? 'Saving' : 'Save'}</span>
            </button>
          </>
        )}
      </header>

      {previewing && <BackgroundPreview canvas={canvas.current} onClose={() => setPreviewing(false)} />}

      <div className="stage" ref={stage}>
        {problem && !ready && <p className="error stage-message">{problem}</p>}
        {!ready && !problem && <p className="stage-message">Opening…</p>}
        {ready && (
          <div className="stage-picture" style={{ width: view.w, height: view.h, transform: zoomStyle(zoom) }}>
            <canvas
              ref={canvas}
              aria-label={playing ? 'Preview, playing. Tap to pause.' : 'Preview, paused. Tap to play.'}
              onClick={() => !cropping && setPlaying((p) => !p)}
            />
            {(tool === 'compress' || tool === 'size') && compare === 'after' && afterUrl && <img className="stage-after" src={afterUrl} alt="The result, as it will be saved" />}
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
                  {edit.shape.id !== '' && size[0] > 0 && (
                    <svg className="crop-shape" viewBox={`0 0 ${Math.round(size[0] * crop.w)} ${Math.round(size[1] * crop.h)}`} preserveAspectRatio="none" aria-hidden="true">
                      <path d={shapeOutline(edit.shape, Math.round(size[0] * crop.w), Math.round(size[1] * crop.h))} fillRule="evenodd" />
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
              <div className="shape-drag" aria-label="Drag to move the shape" onPointerDown={begin('shape')} onPointerMove={moveShape} onPointerUp={release} onPointerCancel={release} />
            )}
          </div>
        )}
      </div>

      <section className="editor-panel" aria-label={TOOLS.find((t) => t.id === tool)?.label}>
        {tool === 'still' && ready && (
          <div className="timeline">
            <button type="button" className="icon-button" aria-label={playing ? 'Pause' : 'Play'} onClick={() => setPlaying((p) => !p)}>
              <Icon name={playing ? 'pause' : 'play'} />
            </button>
            <div className="timeline-track">
              <input type="range" min={kept0} max={Math.max(kept0, kept1)} step={1} value={Math.min(kept1, Math.max(kept0, head))} aria-label="Frame" onChange={(e) => scrub(Number(e.target.value))} />
            </div>
            <span className="timeline-count">
              {head - kept0 + 1} / {kept1 - kept0 + 1}
            </span>
          </div>
        )}

        {tool === 'trim' && ready && (
          <>
            <div className="timeline">
              <button type="button" className="icon-button" aria-label={playing ? 'Pause' : 'Play'} onClick={() => setPlaying((p) => !p)}>
                <Icon name={playing ? 'pause' : 'play'} />
              </button>
              <RangeScrubber
                min={0}
                max={Math.max(1, count - 1)}
                step={1}
                start={draft[0]}
                end={draft[1]}
                head={head}
                gap={count > 1 ? 1 : 0}
                startLabel="Start of the part to keep"
                endLabel="End of the part to keep"
                format={(n) => `frame ${n + 1}`}
                onChange={(a, b) => setDraft([a, b])}
                onHandle={(_which, value) => setHead(value)}
              />
            </div>
            <div className="trim-readout">
              <span>{`Frames ${draft[0] + 1} to ${draft[1] + 1} of ${count}`}</span>
              <span>{seconds(keptDuration)}</span>
            </div>
            <div className="tools-row">
              <button
                type="button"
                className="button primary"
                disabled={draft[0] === kept0 && draft[1] === kept1}
                onClick={() => patch({ from: draft[0], to: draft[1] >= count - 1 ? null : draft[1] })}
              >
                <Icon name="check" />
                <span>Apply trim</span>
              </button>
              <button type="button" className="button quiet" disabled={draft[0] === 0 && draft[1] === count - 1} onClick={() => setDraft([0, count - 1])}>
                Whole picture
              </button>
            </div>
            <p className="hint">{kept0 > 0 || kept1 < count - 1 ? `Trimmed to frames ${kept0 + 1} to ${kept1 + 1}. The other tools use only this part.` : 'Slide the two handles, then Apply. The other tools use only the part you keep.'}</p>
          </>
        )}

        {tool === 'speed' && (
          <>
            <div className="chips" role="group" aria-label="Speed">
              {GIF_SPEEDS.map((speed) => (
                <button key={speed} type="button" className="chip" aria-pressed={edit.speed === speed} onClick={() => patch({ speed })}>
                  {speed}×
                </button>
              ))}
            </div>
            <div className="chips" role="group" aria-label="Repeats">
              {GIF_LOOPS.map((loops) => (
                <button key={loops.label} type="button" className="chip" aria-pressed={edit.loops === loops.value} onClick={() => patch({ loops: loops.value })}>
                  {loops.label}
                </button>
              ))}
            </div>
            <div className="chips" role="group" aria-label="Direction">
              <button type="button" className="chip" aria-pressed={!edit.reverse} onClick={() => patch({ reverse: false })}>
                Forwards
              </button>
              <button type="button" className="chip" aria-pressed={edit.reverse} onClick={() => patch({ reverse: true })}>
                Backwards
              </button>
            </div>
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
            size={picture ? `${Math.round(crop.w * picture.width)} × ${Math.round(crop.h * picture.height)} px` : undefined}
            sample={preview?.frames[0]}
          />
        )}

        {tool === 'size' && (
          <>
            <div className="chips" role="group" aria-label="Longest side">
              {SIZES.map((option) => (
                <button key={option.label} type="button" className="chip" aria-pressed={edit.maxSide === option.value} onClick={() => patch({ maxSide: option.value })}>
                  {option.label}
                </button>
              ))}
            </div>
            {sizeReadout}
            <p className="hint">{ready ? `${outW} × ${outH} px. Smaller GIFs send faster, and chat apps usually want 512 px.` : ''}</p>
          </>
        )}

        {tool === 'compress' && ready && picture && (
          <>
            {sizeReadout}
            <MovingControls value={edit.out} source={picture.kind} onChange={(out) => patch({ out })} />
          </>
        )}

        {tool === 'still' && (
          <>
            <div className="tools-row">
              <button type="button" className="button primary" disabled={!ready || saving} onClick={() => void extract()}>
                <Icon name="plus" />
                <span>Add frame as sticker</span>
              </button>
              <button type="button" className="button" disabled={!ready || saving} onClick={() => void freeze()}>
                <Icon name="still" />
                <span>Make this GIF still</span>
              </button>
            </div>
            <p className="hint">
              {note || 'Pick a frame, then add it as a new sticker and keep the GIF, or turn this GIF into that frame. The crop and size you set are used.'}
            </p>
          </>
        )}

        {problem && ready && (
          <p className="error" role="alert">
            {problem}
          </p>
        )}
      </section>

      <nav className="editor-tools" aria-label="Editing tools">
        {TOOLS.map((item) => (
          <button key={item.id} type="button" aria-pressed={tool === item.id} onClick={() => choose(item.id)}>
            <Icon name={item.icon} />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
