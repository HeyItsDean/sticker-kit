import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointer, type RefObject } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Library, Undo } from '@stickerkit/core';
import { ASPECTS, FULL, dragCorner, editedName, largestRect, panRect, type Corner, type Rect } from '../edit';
import { useLeave, useObjectUrl } from '../hooks';
import {
  NEUTRAL_VIDEO,
  VIDEO_QUALITIES,
  VIDEO_SIZES,
  endOf,
  isFullCrop,
  isNeutralVideo,
  normaliseVideoEdit,
  readVideo,
  renderVideo,
  videoOutputSize,
  videoSupport,
  type Rendered,
  type VideoEdit,
  type VideoFacts,
} from '../video/edit';
import { Icon, type IconName } from './Icon';
import { Slider, SizeReadout } from './CompressPanel';
import { RangeScrubber } from './RangeScrubber';

type Tool = 'sound' | 'trim' | 'crop' | 'size';

const TOOLS: { id: Tool; label: string; icon: IconName }[] = [
  { id: 'sound', label: 'Sound', icon: 'sound' },
  { id: 'trim', label: 'Trim', icon: 'clock' },
  { id: 'crop', label: 'Crop', icon: 'crop' },
  { id: 'size', label: 'Size', icon: 'size' },
];

const MAX_ADDED_BYTES = 15 * 1024 * 1024;
const seconds = (n: number) => `${n.toFixed(1)} s`;
const percent = (v: number) => `${Math.round(v * 100)}%`;

interface Props {
  lib: Library;
  id: string;
  onSaved(message: string, undo?: Undo): void;
  onClose(): void;
  backRef: RefObject<(() => void) | null>;
}

/** The editor for video stickers: the sound (volume, remove, replace, mix), trimming, and re-encoding to a size and format. */
export function VideoEditor({ lib, id, onSaved, onClose, backRef }: Props) {
  const record = useLiveQuery(() => lib.db.stickers.get(id), [lib, id]);
  const memberOf = useLiveQuery(() => lib.collectionsOf(id), [lib, id]) ?? [];
  const [facts, setFacts] = useState<VideoFacts>();
  const [support, setSupport] = useState<{ mp4: boolean; webm: boolean }>();
  const [original, setOriginal] = useState<Uint8Array>();
  const [problem, setProblem] = useState('');
  const [edit, setEdit] = useState<VideoEdit>(NEUTRAL_VIDEO);
  const [tool, setTool] = useState<Tool>('sound');
  const [added, setAdded] = useState<{ name: string; bytes: Uint8Array }>();
  const [head, setHead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(0);
  const [asking, setAsking] = useState(false);
  const [leaving, leave] = useLeave(onClose);
  const [result, setResult] = useState<{ key: string; made: Rendered }>();
  const [working, setWorking] = useState(false);
  const [compare, setCompare] = useState<'before' | 'after'>('before');
  /** The trim handles while Trim is open. They only become the video's trim when applied. */
  const [draft, setDraft] = useState<[number, number]>([0, 0]);
  const [ratio, setRatio] = useState<number | null>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  /** Where in the kept part the picture was when Before/After was switched, so the other one carries on from there. */
  const carry = useRef<number | null>(null);
  const started = useRef<VideoEdit>(NEUTRAL_VIDEO);
  const video = useRef<HTMLVideoElement>(null);
  const cancel = useRef<AbortController | undefined>(undefined);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    void lib.originalOf(id).then(async (file) => {
      if (!live) return;
      if (!file) return setProblem('This video is no longer in your library.');
      try {
        const [read, can] = await Promise.all([readVideo(file.bytes, file.sticker.mime), videoSupport()]);
        if (!live) return;
        const opened = normaliseVideoEdit(file.sticker.recipe?.kind === 'video' ? file.sticker.recipe.edit : undefined);
        started.current = opened;
        setOriginal(file.bytes);
        setFacts(read);
        setSupport(can);
        setEdit(opened);
        setHead(opened.from);
        setDraft([opened.from, opened.to ?? read.duration]);
        if (opened.sound.addedHash) {
          const kept = await lib.soundOf(opened.sound.addedHash);
          if (live && kept) setAdded({ name: (opened.sound.addedName ?? 'Added sound').replace(/\.[^.]+$/, ''), bytes: kept });
        }
      } catch {
        if (live) setProblem('This video can’t be opened for editing here.');
      }
    });
    return () => {
      live = false;
      cancel.current?.abort();
    };
  }, [lib, id]);

  const patch = useCallback((change: Partial<VideoEdit>) => setEdit((current) => ({ ...current, ...change })), []);
  const patchSound = useCallback((change: Partial<VideoEdit['sound']>) => setEdit((current) => ({ ...current, sound: { ...current.sound, ...change } })), []);
  const key = JSON.stringify(edit) + (added?.name ?? '');
  const changed = JSON.stringify(edit) !== JSON.stringify(started.current);

  const requestClose = () => (changed && !asking ? setAsking(true) : leave());
  backRef.current = requestClose;
  useEffect(() => () => void (backRef.current = null), [backRef]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && requestClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // -------- Preview. The picture plays inside the kept part; the sound is mixed live the way it will be saved.
  const duration = facts?.duration ?? 0;
  const trimming = tool === 'trim';
  const kept0 = Math.min(edit.from, duration);
  const kept1 = endOf(edit, duration);
  // Trim shows the whole video with its handles; every other tool works on the part that was kept.
  const from = trimming ? Math.min(draft[0], duration) : kept0;
  const to = trimming ? Math.min(draft[1], duration) : kept1;
  const originalUrl = useObjectUrl(original, record?.mime ?? 'video/mp4');
  const afterUrl = useObjectUrl(result?.key === key ? result.made.bytes : undefined, result?.made.mime ?? 'video/mp4');
  const url = compare === 'after' && afterUrl ? afterUrl : originalUrl;
  const addedUrl = useObjectUrl(added?.bytes, 'audio/mpeg');
  const audio = useRef<{ context: AudioContext; own: GainNode; extra: GainNode; side: HTMLAudioElement } | undefined>(undefined);
  const previewingResult = compare === 'after' && !!afterUrl;

  /** Made on the first play, which is a tap, so the browser lets it make sound. */
  const wire = () => {
    const element = video.current;
    if (!element || audio.current) return audio.current;
    const context = new AudioContext();
    const own = context.createGain();
    const extra = context.createGain();
    const side = new Audio();
    side.preload = 'auto';
    context.createMediaElementSource(element).connect(own).connect(context.destination);
    context.createMediaElementSource(side).connect(extra).connect(context.destination);
    audio.current = { context, own, extra, side };
    return audio.current;
  };
  useEffect(
    () => () => {
      void audio.current?.context.close();
      audio.current = undefined;
    },
    [],
  );

  const { mode, volume, addedVolume } = edit.sound;
  const ownOn = !previewingResult && (mode === 'keep' || mode === 'mix');
  const extraOn = !previewingResult && (mode === 'replace' || mode === 'mix') && !!added;
  useEffect(() => {
    const live = audio.current;
    if (!live) return;
    live.own.gain.value = previewingResult ? 1 : ownOn ? volume : 0;
    live.extra.gain.value = extraOn ? addedVolume : 0;
  }, [ownOn, extraOn, volume, addedVolume, previewingResult, playing]);
  useEffect(() => {
    const live = audio.current;
    if (live && addedUrl) live.side.src = addedUrl;
  }, [addedUrl, playing]);

  const syncSide = () => {
    const live = audio.current;
    const element = video.current;
    if (!live || !element || !extraOn || !addedUrl) return;
    live.side.src ||= addedUrl;
    live.side.currentTime = Math.max(0, element.currentTime - from);
    if (!element.paused) void live.side.play().catch(() => {});
  };

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    if (playing) {
      if (!previewingResult && (element.currentTime < from || element.currentTime >= to)) element.currentTime = from;
      void wire()?.context.resume();
      void element.play().then(syncSide, () => setPlaying(false));
    } else {
      element.pause();
      audio.current?.side.pause();
    }
  }, [playing, url]);

  // -------- Crop. The video keeps playing while the box moves, so the crop is judged on the moving picture.
  const cropping = tool === 'crop';
  useLayoutEffect(() => {
    const node = stage.current;
    if (!node) return;
    const watcher = new ResizeObserver(([entry]) => entry && setRoom({ w: entry.contentRect.width, h: entry.contentRect.height }));
    watcher.observe(node);
    return () => watcher.disconnect();
  }, [facts]);
  /** The part of the picture drawn: all of it while cropping, otherwise the crop. */
  const shown: Rect = cropping ? FULL : edit.crop;
  const view = (() => {
    if (!facts || !room.w || !room.h) return { w: 0, h: 0 };
    const [w, h] = [facts.width * shown.w, facts.height * shown.h];
    const scale = Math.min(room.w / w, room.h / h);
    return { w: Math.floor(w * scale), h: Math.floor(h * scale) };
  })();
  const drag = useRef<{ kind: 'move' | Corner; origin: Rect; x: number; y: number; w: number; h: number } | null>(null);
  const point = (event: ReactPointer) => {
    const box = frame.current!.getBoundingClientRect();
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
  };
  const begin = (kind: 'move' | Corner) => (event: ReactPointer) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const box = frame.current!.getBoundingClientRect();
    drag.current = { kind, origin: edit.crop, x: event.clientX, y: event.clientY, w: box.width, h: box.height };
  };
  const track = (event: ReactPointer) => {
    const active = drag.current;
    if (!active || !facts) return;
    if (active.kind === 'move') patch({ crop: panRect(active.origin, event.clientX - active.x, event.clientY - active.y, active.w, active.h, false) });
    else {
      const now = point(event);
      patch({ crop: dragCorner(active.origin, active.kind, { x: Math.min(1, Math.max(0, now.x)), y: Math.min(1, Math.max(0, now.y)) }, facts.width, facts.height, ratio) });
    }
  };
  const release = () => {
    drag.current = null;
  };
  const chooseRatio = (next: number | null) => {
    setRatio(next);
    if (facts) patch({ crop: largestRect(next, facts.width, facts.height) });
  };

  const tick = () => {
    const element = video.current;
    if (!element) return;
    setHead(element.currentTime);
    if (!previewingResult && playing && element.currentTime >= to) {
      element.currentTime = from;
      syncSide();
    }
  };
  /** The picture jumps to the handle being slid, and keeps playing from there if it was playing. */
  const seek = (second: number) => {
    setHead(second);
    if (video.current) video.current.currentTime = second;
  };
  const scrub = (second: number) => {
    setPlaying(false);
    setHead(second);
    if (video.current) video.current.currentTime = second;
  };

  // -------- Choosing a sound
  const chooseSound = async (file: File | undefined) => {
    if (!file) return;
    setProblem('');
    if (file.size > MAX_ADDED_BYTES) return setProblem('That sound file is larger than 15 MB.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    try {
      // Checked now so a file that can't be decoded is caught here and not when saving.
      const context = new AudioContext();
      try {
        await context.decodeAudioData(bytes.slice().buffer);
      } finally {
        void context.close();
      }
    } catch {
      return setProblem('This browser can’t read that sound. MP3, M4A, WAV and OGG usually work.');
    }
    setAdded({ name: file.name.replace(/\.[^.]+$/, ''), bytes });
    const addedHash = await lib.storeSound(bytes);
    patchSound({ mode: edit.sound.mode === 'mix' ? 'mix' : 'replace', addedName: file.name, addedHash });
  };

  // -------- Making and saving
  const make = async (): Promise<Rendered> => {
    if (result?.key === key) return result.made;
    const controller = new AbortController();
    cancel.current = controller;
    setProgress(0);
    const made = await renderVideo({ source: original!, mime: record!.mime, edit, added: added?.bytes, onProgress: setProgress, signal: controller.signal });
    setResult({ key, made });
    return made;
  };

  /** Before and After play the same moment: the other one picks up where this one is. */
  const switchTo = (next: 'before' | 'after') => {
    if (next === compare) return;
    carry.current = Math.max(0, previewingResult ? head : head - from);
    setCompare(next);
  };

  const check = async () => {
    if (!original || !record) return;
    setWorking(true);
    setProblem('');
    try {
      await make();
    } catch (error) {
      if ((error as Error).name !== 'AbortError') setProblem((error as Error).message);
    } finally {
      setWorking(false);
    }
  };

  // In Size the finished video is made for real a moment after the last change, so Before and After are always ready to compare.
  useEffect(() => {
    if (tool !== 'size' || !facts || !original || !support || (!support.mp4 && !support.webm) || result?.key === key) return;
    const timer = setTimeout(() => void check(), 700);
    return () => {
      clearTimeout(timer);
      cancel.current?.abort();
    };
  }, [tool, key, facts, original, support]);

  const save = async (asCopy: boolean) => {
    if (!record || !original) return;
    setSaving(true);
    setProblem('');
    try {
      if (!asCopy && isNeutralVideo(edit)) {
        const undo = await lib.revert(id);
        onSaved(`“${record.name}” is back to the original.`, undo ?? undefined);
        leave();
        return;
      }
      const made = await make();
      const recipe = { kind: 'video' as const, edit };
      if (!asCopy) {
        const undo = await lib.applyEdit(id, { bytes: made.bytes, recipe });
        onSaved(`Saved “${record.name}”. The original is kept, so you can change it again.`, undo);
      } else {
        const report = await lib.add([{ name: `${editedName(record.name)}.${made.ext}`, bytes: made.bytes }], { skipHome: true });
        const [newId] = [...report.added, ...report.existing];
        if (!newId) throw new Error(report.skipped[0]?.reason ?? 'Couldn’t save the video');
        if (report.added.length) await lib.attachSource(newId, original, recipe);
        for (const collection of memberOf) await lib.addToCollection(collection, [newId]);
        await lib.ensureHomes([newId]);
        onSaved(`Saved “${editedName(record.name)}” as a new ${made.ext.toUpperCase()} video.`);
      }
      leave();
    } catch (error) {
      if ((error as Error).name !== 'AbortError') setProblem((error as Error).message);
      setSaving(false);
    }
  };

  if (!record || record.deletedAt !== null) return null;

  const ready = !!facts && !!original && !!support;
  const [outW, outH] = facts ? videoOutputSize(facts.width * edit.crop.w, facts.height * edit.crop.h, edit.maxSide) : [0, 0];
  const noEncoder = !!support && !support.mp4 && !support.webm;
  const soundLabel = !facts?.hasAudio && mode !== 'replace' && mode !== 'mix' ? 'No sound' : mode === 'mute' ? 'Sound removed' : mode === 'replace' ? 'New sound' : mode === 'mix' ? 'Sound mixed' : 'Original sound';

  return (
    <div className={leaving ? 'editor leaving' : 'editor'} role="dialog" aria-modal="true" aria-label={`Edit video ${record.name}`}>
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
            <h2 className="grow">Edit video</h2>
            <button type="button" className="icon-button" aria-label="Save as copy" title="Save as copy" disabled={!ready || saving || isNeutralVideo(edit)} onClick={() => void save(true)}>
              <Icon name="copy" />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="Reset to original"
              title="Reset to original"
              disabled={!ready || saving || (isNeutralVideo(edit) && !record.source)}
              onClick={() => {
                setEdit(NEUTRAL_VIDEO);
                setDraft([0, duration]);
                setRatio(null);
                setAdded(undefined);
                setResult(undefined);
                setCompare('before');
              }}
            >
              <Icon name="undo" />
            </button>
            <button type="button" className="button primary" disabled={!changed || !ready || saving || noEncoder} onClick={() => void save(false)}>
              <Icon name="check" />
              <span>{saving ? (progress > 0 && progress < 1 ? `Saving ${Math.round(progress * 100)}%` : 'Saving') : 'Save'}</span>
            </button>
          </>
        )}
      </header>

      <div className="stage" ref={stage}>
        {problem && !ready && <p className="error stage-message">{problem}</p>}
        {!ready && !problem && <p className="stage-message">Opening…</p>}
        {ready && (
          <div className="stage-picture video-stage">
            <div
              className="video-frame"
              ref={frame}
              style={view.w ? { width: view.w, height: view.h } : undefined}
            >
            <video
              ref={video}
              key={url}
              src={url}
              style={previewingResult || !view.w ? undefined : { position: 'absolute', width: view.w / shown.w, height: view.h / shown.h, left: (-shown.x * view.w) / shown.w, top: (-shown.y * view.h) / shown.h, objectFit: 'fill' }}
              playsInline
              loop={previewingResult}
              preload="auto"
              aria-label={playing ? 'Preview, playing. Tap to pause.' : 'Preview, paused. Tap to play.'}
              onClick={() => setPlaying((p) => !p)}
              onTimeUpdate={tick}
              onLoadedData={() => {
                const element = video.current;
                if (!element) return;
                const into = carry.current ?? 0;
                carry.current = null;
                element.currentTime = previewingResult ? into : from + into;
              }}
              onSeeked={syncSide}
              onEnded={() => {
                if (!previewingResult && video.current) {
                  video.current.currentTime = from;
                  void video.current.play().then(syncSide, () => setPlaying(false));
                }
              }}
              onError={() => setProblem('This browser can’t play this video, so it can’t show a preview.')}
            />
            {cropping && (
              <div className="crop" aria-label="Crop area">
                <div
                  className="crop-box"
                  style={{ left: `${edit.crop.x * 100}%`, top: `${edit.crop.y * 100}%`, width: `${edit.crop.w * 100}%`, height: `${edit.crop.h * 100}%` }}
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
            </div>
            <span className="video-badge" aria-hidden="true">
              <Icon name={mode === 'mute' || (!facts.hasAudio && mode === 'keep') ? 'mute' : 'sound'} />
            </span>
          </div>
        )}
      </div>

      <section className="editor-panel" aria-label={TOOLS.find((t) => t.id === tool)?.label}>
        {ready && (
          <div className="timeline">
            <button type="button" className="icon-button" aria-label={playing ? 'Pause' : 'Play'} onClick={() => setPlaying((p) => !p)}>
              <Icon name={playing ? 'pause' : 'play'} />
            </button>
            {trimming ? (
              <RangeScrubber
                min={0}
                max={Math.max(0.1, duration)}
                step={0.05}
                start={draft[0]}
                end={Math.min(draft[1], duration)}
                head={head}
                gap={0.1}
                startLabel="Start of the part to keep"
                endLabel="End of the part to keep"
                format={seconds}
                onChange={(a, b) => setDraft([a, b])}
                onHandle={(_which, value) => seek(value)}
              />
            ) : (
              <div className="timeline-track">
                <input type="range" min={kept0} max={Math.max(kept0 + 0.05, kept1)} step={0.05} value={Math.min(Math.max(head, kept0), kept1)} aria-label="Position" onChange={(e) => scrub(Number(e.target.value))} />
              </div>
            )}
            <span className="timeline-count">
              {trimming ? `${seconds(head)} / ${seconds(duration)}` : `${seconds(Math.max(0, head - kept0))} / ${seconds(kept1 - kept0)}`}
            </span>
          </div>
        )}

        {tool === 'sound' && ready && (
          <>
            <div className="chips" role="group" aria-label="Sound">
              <button type="button" className="chip" aria-pressed={mode === 'keep'} disabled={!facts.hasAudio} onClick={() => patchSound({ mode: 'keep' })}>
                Keep
              </button>
              <button type="button" className="chip" aria-pressed={mode === 'mute'} disabled={!facts.hasAudio && !added} onClick={() => patchSound({ mode: 'mute' })}>
                Remove
              </button>
              {added && (
                <>
                  <button type="button" className="chip" aria-pressed={mode === 'replace'} onClick={() => patchSound({ mode: 'replace' })}>
                    Replace
                  </button>
                  {facts.hasAudio && (
                    <button type="button" className="chip" aria-pressed={mode === 'mix'} onClick={() => patchSound({ mode: 'mix' })}>
                      Mix
                    </button>
                  )}
                </>
              )}
              <button type="button" className="chip" onClick={() => picker.current?.click()}>
                <Icon name="plus" />
                <span>{added ? 'Other sound' : 'Add sound'}</span>
              </button>
            </div>
            <input ref={picker} type="file" accept="audio/*,.mp3,.m4a,.wav,.ogg,.opus,.aac" hidden onChange={(e) => { void chooseSound(e.target.files?.[0]); e.target.value = ''; }} />
            {(mode === 'keep' || mode === 'mix') && facts.hasAudio && (
              <Slider label="Video’s own sound" value={volume} min={0} max={2} step={0.05} format={percent} onChange={(v) => patchSound({ volume: v })} />
            )}
            {(mode === 'replace' || mode === 'mix') && added && (
              <Slider label={`Added sound (${added.name})`} value={addedVolume} min={0} max={2} step={0.05} format={percent} onChange={(v) => patchSound({ addedVolume: v })} />
            )}
            <p className="hint">
              {soundLabel}.{' '}
              {!facts.hasAudio && !added
                ? 'This video has no sound. Add a short sound, up to the length of the video.'
                : volume > 1 || addedVolume > 1
                  ? 'Anything above 100% is boosted with a soft limiter so it doesn’t crackle.'
                  : 'Chat apps play sound stickers once, so keep them short.'}
            </p>
          </>
        )}

        {tool === 'trim' && ready && (
          <>
            <div className="trim-readout">
              <span>{`${seconds(draft[0])} to ${seconds(Math.min(draft[1], duration))} of ${seconds(duration)}`}</span>
              <span>{seconds(Math.min(draft[1], duration) - draft[0])} long</span>
            </div>
            <div className="tools-row">
              <button
                type="button"
                className="button primary"
                disabled={Math.abs(draft[0] - kept0) < 0.001 && Math.abs(Math.min(draft[1], duration) - kept1) < 0.001}
                onClick={() => patch({ from: Math.round(draft[0] * 100) / 100, to: draft[1] >= duration - 0.05 ? null : Math.round(draft[1] * 100) / 100 })}
              >
                <Icon name="check" />
                <span>Apply trim</span>
              </button>
              <button type="button" className="button quiet" disabled={draft[0] === 0 && draft[1] >= duration} onClick={() => setDraft([0, duration])}>
                Whole video
              </button>
            </div>
            <p className="hint">{kept0 > 0 || kept1 < duration ? `Trimmed to ${seconds(kept0)} to ${seconds(kept1)}. The other tools use only this part.` : 'Slide the two handles, then Apply. The other tools use only the part you keep.'}</p>
          </>
        )}

        {tool === 'crop' && ready && (
          <>
            <div className="chips" role="group" aria-label="Crop shape">
              {ASPECTS.map((aspect) => (
                <button key={aspect.label} type="button" className="chip" aria-pressed={ratio === aspect.ratio} onClick={() => chooseRatio(aspect.ratio)}>
                  {aspect.label}
                </button>
              ))}
              <button type="button" className="chip" disabled={isFullCrop(edit.crop)} onClick={() => chooseRatio(null)}>
                Whole picture
              </button>
            </div>
            <p className="hint">
              {isFullCrop(edit.crop) ? 'Drag the corners or the box. The video keeps playing so you can see what stays in.' : `Keeping ${Math.round(edit.crop.w * facts.width)} × ${Math.round(edit.crop.h * facts.height)} px.`}
            </p>
          </>
        )}

        {tool === 'size' && ready && (
          <>
            <div className="chips" role="group" aria-label="Longest side">
              {VIDEO_SIZES.map((option) => (
                <button key={option.label} type="button" className="chip" aria-pressed={edit.maxSide === option.value} onClick={() => patch({ maxSide: option.value })}>
                  {option.label}
                </button>
              ))}
            </div>
            <div className="chips" role="group" aria-label="Quality">
              {VIDEO_QUALITIES.map((q) => (
                <button key={q.id} type="button" className="chip" aria-pressed={edit.quality === q.id} onClick={() => patch({ quality: q.id })}>
                  {q.label}
                </button>
              ))}
            </div>
            {support.mp4 && support.webm && (
              <div className="chips" role="group" aria-label="Save as">
                <button type="button" className="chip" aria-pressed={edit.format === 'mp4'} onClick={() => patch({ format: 'mp4' })}>
                  MP4
                </button>
                <button type="button" className="chip" aria-pressed={edit.format === 'webm'} onClick={() => patch({ format: 'webm' })}>
                  WebM
                </button>
              </div>
            )}
            <SizeReadout
              readout={{
                before: record.size,
                after: result?.key === key ? result.made.bytes.length : null,
                busy: working,
                progress,
                detail: result?.key === key ? `${result.made.ext.toUpperCase()}, ${outW} × ${outH} px, ${seconds(to - from)}` : `${outW} × ${outH} px, ${seconds(to - from)}. Making the real result…`,
              }}
            >
              <div className="chips compress-compare" role="group" aria-label="Preview">
                <button type="button" className="chip" aria-pressed={!previewingResult} onClick={() => switchTo('before')}>
                  Before
                </button>
                <button type="button" className="chip" aria-pressed={previewingResult} disabled={!afterUrl} onClick={() => switchTo('after')}>
                  After
                </button>
              </div>
            </SizeReadout>
            <p className="hint">
              {VIDEO_QUALITIES.find((q) => q.id === edit.quality)!.note} {support.mp4 ? 'MP4 (H.264 and AAC) plays everywhere.' : 'This device can only write WebM.'}
            </p>
          </>
        )}

        {noEncoder && ready && (
          <p className="error" role="alert">
            This browser can’t edit video. Try Chrome, Edge or the Android app. Playing and sharing it still work.
          </p>
        )}
        {problem && ready && (
          <p className="error" role="alert">
            {problem}
          </p>
        )}
      </section>

      <nav className="editor-tools" aria-label="Editing tools">
        {TOOLS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={tool === item.id}
            onClick={() => {
              setTool(item.id);
              if (item.id !== 'size') setCompare('before');
              if (item.id === 'trim') setDraft([kept0, kept1]);
              else if (head < kept0 || head > kept1) seek(kept0);
            }}
          >
            <Icon name={item.icon} />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
