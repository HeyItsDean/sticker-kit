import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Library, Undo } from '@stickerkit/core';
import { editedName } from '../edit';
import { useLeave } from '../hooks';
import { stopSound } from '../sound/player';
import { bufferOf, decodeSound, formatFor, soundSupport, writeSound, type Written } from '../sound/codec';
import {
  NEUTRAL_SOUND,
  SOUND_FORMATS,
  SOUND_QUALITIES,
  durationOf,
  endOf,
  estimateBytes,
  isNeutralSound,
  normaliseSoundEdit,
  peaksOf,
  processPcm,
  resultSeconds,
  type Pcm,
  type SoundEdit,
  type SoundFormat,
} from '../sound/process';
import { Icon, type IconName } from './Icon';
import { Slider, SizeReadout } from './CompressPanel';
import { RangeScrubber } from './RangeScrubber';

type Tool = 'trim' | 'volume' | 'effects' | 'size';

const TOOLS: { id: Tool; label: string; icon: IconName }[] = [
  { id: 'trim', label: 'Trim', icon: 'clock' },
  { id: 'volume', label: 'Volume', icon: 'sound' },
  { id: 'effects', label: 'Effects', icon: 'speed' },
  { id: 'size', label: 'Size', icon: 'size' },
];

const SPEEDS = [0.5, 0.75, 1, 1.5, 2];
const COLUMNS = 800;
const seconds = (n: number) => `${n.toFixed(2)} s`;
const percent = (v: number) => `${Math.round(v * 100)}%`;
const times = (v: number) => `${v}×`;

interface Props {
  lib: Library;
  id: string;
  onSaved(message: string, undo?: Undo): void;
  onClose(): void;
  backRef: RefObject<(() => void) | null>;
}

/** Where sound starts and stops being quiet: the first and last moments louder than a whisper. Null when it is all quiet. */
function loudPart(pcm: Pcm): [number, number] | null {
  const peaks = peaksOf(pcm, 1000);
  const first = peaks.findIndex((p) => p > 0.02);
  if (first < 0) return null;
  let last = first;
  for (let i = peaks.length - 1; i >= 0; i--) if (peaks[i] > 0.02) { last = i; break; }
  const total = durationOf(pcm);
  return [Math.max(0, (first / 1000) * total - 0.03), Math.min(total, ((last + 1) / 1000) * total + 0.05)];
}

/** The editor for soundbites: trim with a waveform, volume and fades, speed and reverse, and the format to save in. */
export function SoundEditor({ lib, id, onSaved, onClose, backRef }: Props) {
  const record = useLiveQuery(() => lib.db.stickers.get(id), [lib, id]);
  const memberOf = useLiveQuery(() => lib.collectionsOf(id), [lib, id]) ?? [];
  const [source, setSource] = useState<Pcm>();
  const [original, setOriginal] = useState<Uint8Array>();
  const [support, setSupport] = useState<Record<SoundFormat, boolean>>();
  const [problem, setProblem] = useState('');
  const [edit, setEdit] = useState<SoundEdit>(NEUTRAL_SOUND);
  const [tool, setTool] = useState<Tool>('trim');
  const [draft, setDraft] = useState<[number, number]>([0, 0]);
  const [head, setHead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const [compare, setCompare] = useState<'before' | 'after'>('after');
  const [result, setResult] = useState<{ key: string; made: Written }>();
  const [working, setWorking] = useState(false);
  const [leaving, leave] = useLeave(onClose);
  const started = useRef<SoundEdit>(NEUTRAL_SOUND);
  const wave = useRef<HTMLCanvasElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const player = useRef<{ context: AudioContext; node?: AudioBufferSourceNode; begun: number; offset: number } | undefined>(undefined);
  const frame = useRef(0);

  useEffect(() => {
    stopSound();
    let live = true;
    void lib.originalOf(id).then(async (file) => {
      if (!live) return;
      if (!file) return setProblem('This soundbite is no longer in your library.');
      try {
        const [pcm, can] = await Promise.all([decodeSound(file.bytes, file.sticker.mime), soundSupport()]);
        if (!live) return;
        const opened = normaliseSoundEdit(file.sticker.recipe?.kind === 'sound' ? file.sticker.recipe.edit : undefined);
        // A format this device can't write is swapped for one it can; that alone is not a change the person made.
        const usable = { ...opened, format: formatFor(opened.format, can) };
        started.current = usable;
        setOriginal(file.bytes);
        setSource(pcm);
        setSupport(can);
        setEdit(usable);
        setDraft([opened.from, opened.to ?? durationOf(pcm)]);
      } catch (error) {
        if (live) setProblem((error as Error).message || 'This sound can’t be opened for editing here.');
      }
    });
    return () => {
      live = false;
    };
  }, [lib, id]);

  const patch = useCallback((change: Partial<SoundEdit>) => setEdit((current) => ({ ...current, ...change })), []);
  const key = JSON.stringify(edit);
  const changed = key !== JSON.stringify(started.current);
  const requestClose = () => (changed && !asking ? setAsking(true) : leave());
  backRef.current = requestClose;
  useEffect(() => () => void (backRef.current = null), [backRef]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && requestClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // -------- What is shown and heard
  const duration = source ? durationOf(source) : 0;
  const trimming = tool === 'trim';
  const kept0 = Math.min(edit.from, duration);
  const kept1 = endOf(edit, duration);
  const deferred = useDeferredValue(edit);
  /** The sound as it will be saved. */
  const finished = useMemo(() => (source ? processPcm(source, deferred) : undefined), [source, deferred]);
  /** While Trim is open the handles' own part is heard, untouched, so the cut can be judged by ear. */
  const rawPart = useMemo(() => (source && trimming ? processPcm(source, { ...NEUTRAL_SOUND, from: draft[0], to: draft[1] }) : undefined), [source, trimming, draft]);
  const heard = compare === 'before' && tool === 'size' ? source : rawPart ?? finished;
  const heardSeconds = heard ? durationOf(heard) : 0;
  const sourcePeaks = useMemo(() => (source ? peaksOf(source, COLUMNS) : undefined), [source]);
  const finishedPeaks = useMemo(() => (finished ? peaksOf(finished, COLUMNS) : undefined), [finished]);

  // -------- Drawing the waveform
  useEffect(() => {
    const node = holder.current;
    if (!node) return;
    const watcher = new ResizeObserver(([entry]) => entry && setWidth(Math.floor(entry.contentRect.width)));
    watcher.observe(node);
    return () => watcher.disconnect();
  }, [source]);
  const shownPeaks = trimming || (compare === 'before' && tool === 'size') ? sourcePeaks : finishedPeaks;
  useEffect(() => {
    const canvas = wave.current;
    if (!canvas || !shownPeaks || !width) return;
    const scale = window.devicePixelRatio || 1;
    const height = 160;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.scale(scale, scale);
    ctx.clearRect(0, 0, width, height);
    const style = getComputedStyle(canvas);
    const accent = style.getPropertyValue('--accent').trim() || '#7c5cff';
    const dim = style.getPropertyValue('--muted').trim() || '#8a8a99';
    const bars = Math.max(8, Math.floor(width / 5));
    const top = Math.max(0.05, ...shownPeaks);
    ctx.lineCap = 'round';
    ctx.lineWidth = 3;
    for (let i = 0; i < bars; i++) {
      const from = Math.floor((i / bars) * shownPeaks.length);
      const to = Math.max(from + 1, Math.floor(((i + 1) / bars) * shownPeaks.length));
      let peak = 0;
      for (let j = from; j < to; j++) peak = Math.max(peak, shownPeaks[j]);
      const h = Math.max(4, (peak / top) * (height - 12));
      const x = ((i + 0.5) / bars) * width;
      const second = (i / bars) * (trimming ? duration : 1);
      // While trimming, the part that will be thrown away is drawn faint.
      const outside = trimming && (second < draft[0] || second > draft[1]);
      ctx.globalAlpha = outside ? 0.25 : 1;
      ctx.strokeStyle = outside ? dim : accent;
      ctx.beginPath();
      ctx.moveTo(x, height / 2 - h / 2);
      ctx.lineTo(x, height / 2 + h / 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }, [shownPeaks, width, trimming, draft, duration]);

  // -------- Playing
  const halt = useCallback(() => {
    cancelAnimationFrame(frame.current);
    try {
      player.current?.node?.stop();
    } catch {
      // Already stopped.
    }
    if (player.current) player.current.node = undefined;
    setPlaying(false);
  }, []);
  useEffect(
    () => () => {
      halt();
      void player.current?.context.close();
      player.current = undefined;
    },
    [halt],
  );
  const play = useCallback(
    (from: number) => {
      if (!heard) return;
      cancelAnimationFrame(frame.current);
      try {
        player.current?.node?.stop();
      } catch {
        // Already stopped.
      }
      const context = (player.current ??= { context: new AudioContext(), begun: 0, offset: 0 }).context;
      void context.resume();
      const node = context.createBufferSource();
      node.buffer = bufferOf(heard);
      node.connect(context.destination);
      const offset = Math.min(Math.max(0, from), Math.max(0, durationOf(heard) - 0.01));
      node.start(0, offset);
      player.current.node = node;
      player.current.begun = context.currentTime;
      player.current.offset = offset;
      setPlaying(true);
      const tick = () => {
        const now = player.current;
        if (!now || now.node !== node) return;
        setHead(now.offset + (now.context.currentTime - now.begun));
        frame.current = requestAnimationFrame(tick);
      };
      frame.current = requestAnimationFrame(tick);
      node.onended = () => {
        if (player.current?.node !== node) return;
        player.current.node = undefined;
        cancelAnimationFrame(frame.current);
        setPlaying(false);
        setHead(0);
      };
    },
    [heard],
  );
  // A change while it plays carries on from where it was, with the new sound.
  const playedFrom = useRef(0);
  playedFrom.current = head;
  useEffect(() => {
    if (playing) play(Math.min(playedFrom.current, Math.max(0, heardSeconds - 0.01)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heard]);
  useEffect(() => {
    halt();
    setHead(0);
  }, [tool, compare, halt]);

  // -------- Making and saving
  const make = async (): Promise<Written> => {
    if (result?.key === key) return result.made;
    const made = await writeSound(processPcm(source!, edit), edit, support);
    setResult({ key, made });
    return made;
  };

  // In Size the finished file is made for real a moment after the last change, so the numbers are the true ones.
  useEffect(() => {
    if (tool !== 'size' || !source || !support || result?.key === key) return;
    let live = true;
    setWorking(true);
    const timer = setTimeout(() => {
      void make()
        .catch((error) => live && setProblem((error as Error).message))
        .finally(() => live && setWorking(false));
    }, 500);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool, key, source, support]);

  const save = async (asCopy: boolean) => {
    if (!record || !original || !source) return;
    setSaving(true);
    setProblem('');
    try {
      if (!asCopy && isNeutralSound(edit) && record.source) {
        const undo = await lib.revert(id);
        onSaved(`“${record.name}” is back to the original.`, undo ?? undefined);
        leave();
        return;
      }
      const made = await make();
      const recipe = { kind: 'sound' as const, edit };
      if (!asCopy) {
        const undo = await lib.applyEdit(id, { bytes: made.bytes, recipe });
        onSaved(`Saved “${record.name}”. The original is kept, so you can change it again.`, undo);
      } else {
        const report = await lib.add([{ name: `${editedName(record.name)}.${made.ext}`, bytes: made.bytes }], { skipHome: true });
        const [newId] = [...report.added, ...report.existing];
        if (!newId) throw new Error(report.skipped[0]?.reason ?? 'Couldn’t save the soundbite');
        if (report.added.length) await lib.attachSource(newId, original, recipe);
        for (const collection of memberOf) await lib.addToCollection(collection, [newId]);
        await lib.ensureHomes([newId]);
        onSaved(`Saved “${editedName(record.name)}” as a new soundbite.`);
      }
      leave();
    } catch (error) {
      setProblem((error as Error).message);
      setSaving(false);
    }
  };

  if (!record || record.deletedAt !== null) return null;
  const ready = !!source && !!original && !!support;
  const channels = source?.channels.length ?? 1;
  const resultFresh = result?.key === key ? result.made : undefined;
  const length = resultSeconds(edit, duration);
  const guess = ready ? estimateBytes(edit, length, edit.mono ? 1 : channels, source.rate) : 0;
  const maxFade = Math.max(0.5, Math.min(10, length / 2));
  const fixFormat = (format: SoundFormat) => formatFor(format, support!);

  return (
    <div className={leaving ? 'editor leaving' : 'editor'} role="dialog" aria-modal="true" aria-label={`Edit soundbite ${record.name}`}>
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
            <h2 className="grow">Edit sound</h2>
            <button type="button" className="icon-button" aria-label="Save as copy" title="Save as copy" disabled={!ready || saving || isNeutralSound(edit)} onClick={() => void save(true)}>
              <Icon name="copy" />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="Reset to original"
              title="Reset to original"
              disabled={!ready || saving || (isNeutralSound(edit) && !record.source)}
              onClick={() => {
                setEdit({ ...NEUTRAL_SOUND, format: fixFormat('m4a') });
                setDraft([0, duration]);
                setResult(undefined);
                setCompare('after');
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

      <div className="stage sound-stage">
        {problem && !ready && <p className="error stage-message">{problem}</p>}
        {!ready && !problem && <p className="stage-message">Opening…</p>}
        {ready && (
          <div className="sound-wave" ref={holder}>
            <div className="sound-canvas">
              <canvas ref={wave} style={{ width: '100%', height: 160 }} role="img" aria-label="The shape of the sound" onClick={() => (playing ? halt() : play(0))} />
              {heardSeconds > 0 && (playing || head > 0) && <span className="sound-head" style={{ left: `${Math.min(100, Math.max(0, ((trimming ? draft[0] + head : head) / Math.max(0.01, trimming || (compare === 'before' && tool === 'size') ? duration : heardSeconds)) * 100))}%` }} />}
            </div>
            <p className="sound-meta">
              <strong>{record.name}</strong>
              <span>
                {trimming ? `${seconds(Math.max(0, draft[1] - draft[0]))} kept of ${seconds(duration)}` : `${seconds(length)} long`}
                {edit.speed !== 1 && !trimming ? `, ${times(edit.speed)} speed` : ''}
              </span>
            </p>
          </div>
        )}
      </div>

      <section className="editor-panel" aria-label={TOOLS.find((t) => t.id === tool)?.label}>
        {ready && (
          <div className="timeline">
            <button type="button" className="icon-button" aria-label={playing ? 'Pause' : 'Play'} onClick={() => (playing ? halt() : play(head >= heardSeconds - 0.02 ? 0 : head))}>
              <Icon name={playing ? 'pause' : 'play'} />
            </button>
            {trimming ? (
              <RangeScrubber
                min={0}
                max={Math.max(0.1, duration)}
                step={0.01}
                start={draft[0]}
                end={Math.min(draft[1], duration)}
                head={draft[0] + head}
                gap={0.05}
                startLabel="Start of the part to keep"
                endLabel="End of the part to keep"
                format={seconds}
                onChange={(a, b) => setDraft([a, b])}
              />
            ) : (
              <div className="timeline-track">
                <input
                  type="range"
                  min={0}
                  max={Math.max(0.05, heardSeconds)}
                  step={0.01}
                  value={Math.min(head, heardSeconds)}
                  aria-label="Position"
                  onChange={(e) => {
                    const at = Number(e.target.value);
                    setHead(at);
                    if (playing) play(at);
                  }}
                />
              </div>
            )}
            <span className="timeline-count">{`${seconds(Math.min(head, heardSeconds))} / ${seconds(heardSeconds)}`}</span>
          </div>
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
                onClick={() => patch({ from: Math.round(draft[0] * 100) / 100, to: draft[1] >= duration - 0.02 ? null : Math.round(draft[1] * 100) / 100 })}
              >
                <Icon name="check" />
                <span>Apply trim</span>
              </button>
              <button
                type="button"
                className="button quiet"
                onClick={() => {
                  const loud = loudPart(source);
                  if (loud) setDraft(loud);
                }}
              >
                Trim silence
              </button>
              <button type="button" className="button quiet" disabled={draft[0] === 0 && draft[1] >= duration} onClick={() => setDraft([0, duration])}>
                Whole
              </button>
            </div>
            <p className="hint">{kept0 > 0 || kept1 < duration ? `Trimmed to ${seconds(kept0)} to ${seconds(kept1)}. The other tools use only this part.` : 'Slide the two handles and press play to hear the part you keep, then Apply.'}</p>
          </>
        )}

        {tool === 'volume' && ready && (
          <>
            <Slider label="Volume" value={edit.volume} min={0} max={3} step={0.05} format={percent} onChange={(v) => patch({ volume: v })} />
            <Slider label="Fade in" value={Math.min(edit.fadeIn, maxFade)} min={0} max={maxFade} step={0.05} format={seconds} onChange={(v) => patch({ fadeIn: v })} />
            <Slider label="Fade out" value={Math.min(edit.fadeOut, maxFade)} min={0} max={maxFade} step={0.05} format={seconds} onChange={(v) => patch({ fadeOut: v })} />
            <div className="chips" role="group" aria-label="Loudness">
              <button type="button" className="chip" aria-pressed={edit.normalize} onClick={() => patch({ normalize: !edit.normalize })}>
                Make as loud as possible
              </button>
            </div>
            <p className="hint">{edit.volume > 1 ? 'Above 100% is boosted with a soft limiter so it doesn’t crackle.' : edit.normalize ? 'The loudest moment is lifted to just under the limit, then the volume is applied.' : 'Soundbites from different places can be very different in loudness. Normalising evens them out.'}</p>
          </>
        )}

        {tool === 'effects' && ready && (
          <>
            <Slider label="Speed" value={edit.speed} min={0.5} max={2} step={0.05} format={times} onChange={(v) => patch({ speed: v })} />
            <div className="chips" role="group" aria-label="Speed presets">
              {SPEEDS.map((s) => (
                <button key={s} type="button" className="chip" aria-pressed={edit.speed === s} onClick={() => patch({ speed: s })}>
                  {times(s)}
                </button>
              ))}
            </div>
            <div className="chips" role="group" aria-label="More effects">
              <button type="button" className="chip" aria-pressed={edit.reverse} onClick={() => patch({ reverse: !edit.reverse })}>
                <Icon name="rotate" />
                <span>Backwards</span>
              </button>
              <button type="button" className="chip" aria-pressed={edit.mono} disabled={channels < 2} onClick={() => patch({ mono: !edit.mono })}>
                One channel
              </button>
            </div>
            <p className="hint">Faster sounds higher, slower sounds deeper, like a tape. One channel makes the file smaller.</p>
          </>
        )}

        {tool === 'size' && ready && (
          <>
            <div className="chips" role="group" aria-label="Quality">
              {SOUND_QUALITIES.map((q) => (
                <button key={q.id} type="button" className="chip" aria-pressed={edit.quality === q.id} disabled={edit.format === 'wav'} onClick={() => patch({ quality: q.id })}>
                  {q.label}
                </button>
              ))}
            </div>
            <div className="chips" role="group" aria-label="Save as">
              {SOUND_FORMATS.filter((f) => support[f.id]).map((f) => (
                <button key={f.id} type="button" className="chip" aria-pressed={edit.format === f.id} onClick={() => patch({ format: f.id })}>
                  {f.label}
                </button>
              ))}
            </div>
            <SizeReadout
              readout={{
                before: original.length,
                after: resultFresh ? resultFresh.bytes.length : null,
                busy: working && !resultFresh,
                estimate: guess,
                detail: resultFresh ? `${SOUND_FORMATS.find((f) => f.id === resultFresh.ext)?.label ?? resultFresh.ext.toUpperCase()}, ${seconds(length)}, ${channels > 1 && !edit.mono ? 'stereo' : 'mono'}` : `${seconds(length)}. Making the real result…`,
              }}
            >
              <div className="chips compress-compare" role="group" aria-label="Listen to">
                <button type="button" className="chip" aria-pressed={compare === 'before'} onClick={() => setCompare('before')}>
                  Before
                </button>
                <button type="button" className="chip" aria-pressed={compare === 'after'} onClick={() => setCompare('after')}>
                  After
                </button>
              </div>
            </SizeReadout>
            <p className="hint">
              {edit.format === 'wav' ? SOUND_FORMATS[2].note : `${SOUND_QUALITIES.find((q) => q.id === edit.quality)!.note} ${SOUND_FORMATS.find((f) => f.id === edit.format)!.note}`}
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
          <button
            key={item.id}
            type="button"
            aria-pressed={tool === item.id}
            onClick={() => {
              setTool(item.id);
              if (item.id === 'trim') setDraft([kept0, kept1]);
              if (item.id !== 'size') setCompare('after');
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
