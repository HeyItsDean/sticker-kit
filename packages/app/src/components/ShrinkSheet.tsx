import { useEffect, useMemo, useRef, useState } from 'react';
import type { Library, Sticker, Undo } from '@stickerkit/core';
import { useObjectUrl } from '../hooks';
import { reason } from '../platform';
import { OUTPUT_PRESETS, type OutFormat } from '../compress/options';
import { STILL_PRESETS } from '../compress/still';
import { CUSTOM_ID, PRESETS, sizeLabel, type MovingRule, type StillFormat, type Target } from '../shrink/presets';
import { applyResults, makeRunner, shrinkAll, type Item, type Runner } from '../shrink/run';
import { NEUTRAL_OUTPUT } from '../compress/options';
import { NEUTRAL_STILL } from '../compress/still';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

type Phase = 'setup' | 'running' | 'review';
type FormatChoice = 'auto' | StillFormat;
type MovingChoice = 'auto' | Exclude<OutFormat, 'keep'>;

const MOVING_FORMATS: { id: MovingChoice; label: string }[] = [
  { id: 'auto', label: 'Same' },
  { id: 'webp', label: 'WebP' },
  { id: 'gif', label: 'GIF' },
  { id: 'apng', label: 'APNG' },
];
/** A size no picture reaches, for converting without squeezing. */
const NO_LIMIT = 2 ** 40;

const FORMATS: { id: FormatChoice; label: string }[] = [
  { id: 'auto', label: 'Best fit' },
  { id: 'webp', label: 'WebP' },
  { id: 'png', label: 'PNG' },
  { id: 'jpeg', label: 'JPEG' },
];
const UNITS = { KB: 1024, MB: 1024 * 1024 } as const;

const STATUS_TEXT = {
  already: 'Nothing to do',
  toobig: 'Couldn’t get it under the limit',
  unsupported: 'Can’t be shrunk',
} as const;

function Result({ item, on, onToggle }: { item: Item; on: boolean; onToggle(): void }) {
  const { sticker, outcome, error } = item;
  const usable = !!outcome?.bytes;
  const after = useObjectUrl(outcome?.bytes, outcome?.mime ?? 'image/png');
  const status = error ?? (outcome && outcome.status !== 'done' && outcome.status !== 'already' ? STATUS_TEXT[outcome.status] : '');
  const saved = outcome ? Math.max(0, 100 - Math.round((outcome.after / outcome.before) * 100)) : 0;
  return (
    <li className={`shrink-row${usable ? '' : ' off'}`}>
      <label className="shrink-pick">
        <input type="checkbox" checked={usable && on} disabled={!usable} onChange={onToggle} aria-label={`Use the smaller ${sticker.name}`} />
        <span className="shrink-thumb">{after ? <img src={after} alt="" /> : null}</span>
        <span className="shrink-text">
          <span className="label">{sticker.name}</span>
          <span className="hint">
            {outcome && outcome.status !== 'already' && outcome.status !== 'unsupported'
              ? `${sizeLabel(outcome.before)} → ${sizeLabel(outcome.after)}${outcome.status === 'done' ? (saved > 0 ? ` · ${saved}% smaller` : ' · resized to fit') : ''}`
              : sizeLabel(sticker.size)}
          </span>
          <span className={`hint${status && outcome?.status !== 'already' ? ' wa-warning' : ''}`}>{status || outcome?.detail}</span>
          {status && usable && outcome?.detail && <span className="hint">Best try: {outcome.detail}</span>}
        </span>
      </label>
    </li>
  );
}

/** Makes the chosen stickers fit under a file size, shows what it did, then applies it if the person agrees. */
export function ShrinkSheet({ lib, ids, convert = false, onClose, onDone }: { lib: Library; ids: string[]; /** Change the format only, without aiming for a size. */ convert?: boolean; onClose(): void; onDone(message: string, undo?: Undo): void }) {
  const [stickers, setStickers] = useState<Sticker[]>([]);
  const [phase, setPhase] = useState<Phase>('setup');
  const [presetId, setPresetId] = useState('b500k');
  const [amount, setAmount] = useState('500');
  const [unit, setUnit] = useState<keyof typeof UNITS>('KB');
  const [side, setSide] = useState('');
  const [square, setSquare] = useState(false);
  const [format, setFormat] = useState<FormatChoice>('auto');
  const [items, setItems] = useState<(Item | undefined)[]>([]);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<'replace' | 'copy'>(convert ? 'copy' : 'replace');
  const [movingFormat, setMovingFormat] = useState<MovingChoice>(convert ? 'webp' : 'auto');
  const [start, setStart] = useState('original');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const runner = useRef<Runner | null>(null);

  useEffect(() => {
    let live = true;
    void lib.db.stickers.bulkGet(ids).then((found) => live && setStickers(found.filter((s): s is Sticker => !!s && s.deletedAt === null && !s.mime.startsWith('video/') && !s.mime.startsWith('audio/'))));
    return () => {
      live = false;
      runner.current?.stop();
    };
  }, [lib, ids]);

  const preset = PRESETS.find((p) => p.id === presetId);
  const custom = presetId === CUSTOM_ID;
  const customBytes = Math.round((Number(amount) || 0) * UNITS[unit]);
  const maxBytes = convert ? NO_LIMIT : custom ? customBytes : preset!.target.maxBytes;

  const choose = (id: string) => {
    setPresetId(id);
    const p = PRESETS.find((x) => x.id === id);
    // A platform's picture rules fill in the options below, which can still be changed.
    setSide(p?.target.maxSide ? String(p.target.maxSide) : '');
    setSquare(p?.target.square ?? false);
    setFormat('auto');
  };

  const target = useMemo<Target>(() => {
    const base = preset?.target.formats ?? (['webp', 'png', 'jpeg'] as StillFormat[]);
    return {
      maxBytes,
      maxSide: Number(side) >= 16 ? Math.round(Number(side)) : null,
      square: square && Number(side) >= 16,
      formats: format === 'auto' ? base : [format],
    };
  }, [maxBytes, side, square, format, preset]);

  const total = stickers.reduce((sum, s) => sum + s.size, 0);
  const done = items.filter(Boolean).length;
  const results = items.filter((i): i is Item => !!i);
  const chosen = results.filter((i) => i.outcome?.bytes && !off.has(i.sticker.id));
  const before = chosen.reduce((sum, i) => sum + i.outcome!.before, 0);
  const after = chosen.reduce((sum, i) => sum + i.outcome!.after, 0);

  const begin = async () => {
    if (maxBytes < 1024) return setProblem('Pick a size of at least 1 KB.');
    setProblem('');
    setItems([]);
    setOff(new Set());
    setPhase('running');
    const r = (runner.current = makeRunner());
    const quality = { moving: { ...OUTPUT_PRESETS.find((p) => p.id === start)!.set, format: 'keep' as const }, still: { ...STILL_PRESETS.find((p) => p.id === start)!.set, format: 'keep' as const } };
    const choices = {
      moving: { ...NEUTRAL_OUTPUT, ...quality.moving, format: movingFormat === 'auto' ? ('keep' as const) : movingFormat },
      still: { ...NEUTRAL_STILL, ...quality.still, format: format === 'auto' || convert ? ('keep' as const) : format },
    };
    // A platform with its own rules for moving pictures uses them (and its format, unless one was chosen here). Side and square edits apply to both.
    const moving: MovingRule | undefined = !convert && !custom && preset?.moving ? { ...preset.moving, target: { ...preset.moving.target, maxSide: target.maxSide, square: target.square } } : undefined;
    await shrinkAll(lib, stickers, { target, moving, choices }, r, (index, item) =>
      setItems((list) => {
        const next = list.slice();
        next[index] = item;
        return next;
      }),
    );
    setPhase('review');
  };

  const stop = () => runner.current?.stop();

  const apply = async () => {
    setBusy(true);
    try {
      const report = await applyResults(lib, chosen, mode, convert);
      onClose();
      onDone(
        mode === 'copy'
          ? `Saved ${report.changed} ${convert ? 'converted' : 'smaller'} ${report.changed === 1 ? 'copy' : 'copies'}.`
          : `${convert ? 'Converted' : 'Made'} ${report.changed} ${report.changed === 1 ? 'sticker' : 'stickers'}${convert ? '' : ' smaller'}. The earlier pictures are kept, so you can undo this.`,
        report.changed ? report.undo : undefined,
      );
    } catch (error) {
      setProblem(`Couldn’t save them: ${reason(error)}.`);
      setBusy(false);
    }
  };

  const count = stickers.length;
  return (
    <Sheet label={convert ? 'Convert' : 'Make smaller'} kind="panel" onClose={onClose}>
      <h2 className="sheet-title">{convert ? 'Convert' : 'Make smaller'}</h2>

      {phase === 'setup' && (
        <>
          {convert ? (
            <>
              <p className="hint">
                {count} {count === 1 ? 'picture' : 'pictures'}. Moving ones become:
              </p>
              <div className="chips" role="group" aria-label="Convert to">
                {MOVING_FORMATS.filter((f) => f.id !== 'auto').map((f) => (
                  <button key={f.id} type="button" className="chip" aria-pressed={movingFormat === f.id} onClick={() => setMovingFormat(f.id)}>
                    {f.label}
                  </button>
                ))}
              </div>
              <p className="hint">Each one is squeezed as it is converted, so the new file is usually smaller too. Stills are left alone.</p>
            </>
          ) : (
            <>
              <p className="hint">
                {count} {count === 1 ? 'sticker' : 'stickers'}, {sizeLabel(total)} in all. Pick the file size to fit under.
              </p>
              <div className="chips" role="group" aria-label="Size limit">
                {[...PRESETS, { id: CUSTOM_ID, label: 'Custom' }].map((p) => (
                  <button key={p.id} type="button" className="chip" aria-pressed={presetId === p.id} onClick={() => choose(p.id)}>
                    {p.label}
                  </button>
                ))}
              </div>
              {custom ? (
                <div className="shrink-custom">
                  <input className="field" inputMode="decimal" aria-label="Largest file size" value={amount} onChange={(e) => setAmount(e.target.value)} />
                  <div className="chips" role="group" aria-label="Unit">
                    {(Object.keys(UNITS) as (keyof typeof UNITS)[]).map((u) => (
                      <button key={u} type="button" className="chip" aria-pressed={unit === u} onClick={() => setUnit(u)}>
                        {u}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="hint">{preset!.note}</p>
              )}
            </>
          )}

          {!convert && (
          <details className="shrink-more">
            <summary>More options</summary>
            <label className="wa-publisher">
              <span>Longest side, in pixels (empty keeps the size)</span>
              <input className="field" inputMode="numeric" value={side} onChange={(e) => setSide(e.target.value.replace(/\D/g, ''))} placeholder="Keep" />
            </label>
            <label className="check">
              <input type="checkbox" checked={square} disabled={!(Number(side) >= 16)} onChange={(e) => setSquare(e.target.checked)} />
              Fit in a square, with clear space around
            </label>
            <span className="hint">Start from (it only goes lower if the file is still too big)</span>
            <div className="chips" role="group" aria-label="Start quality">
              {OUTPUT_PRESETS.map((p) => (
                <button key={p.id} type="button" className="chip" aria-pressed={start === p.id} onClick={() => setStart(p.id)}>
                  {p.id === 'original' ? 'Best' : p.label}
                </button>
              ))}
            </div>
            <span className="hint">Moving pictures become</span>
            <div className="chips" role="group" aria-label="Moving format">
              {MOVING_FORMATS.map((f) => (
                <button key={f.id} type="button" className="chip" aria-pressed={movingFormat === f.id} onClick={() => setMovingFormat(f.id)}>
                  {f.id === 'auto' ? (preset?.moving ? `Platform’s (${preset.moving.formats[0].toUpperCase()})` : 'Same') : f.label}
                </button>
              ))}
            </div>
            <span className="hint">Still pictures become</span>
            <div className="chips" role="group" aria-label="Format">
              {FORMATS.map((f) => (
                <button key={f.id} type="button" className="chip" aria-pressed={format === f.id} onClick={() => setFormat(f.id)}>
                  {f.label}
                </button>
              ))}
            </div>
          </details>
          )}

          {problem && (
            <p className="hint wa-warning" role="alert">
              {problem}
            </p>
          )}
          <button type="button" className="button primary shrink-go" disabled={!count || !maxBytes} onClick={() => void begin()}>
            <Icon name="shrink" />
            <span>{convert ? 'Convert' : 'Check'} {count === 1 ? 'it' : `all ${count}`}</span>
          </button>
          <p className="hint">Nothing changes yet. You’ll see the results first.</p>
        </>
      )}

      {phase === 'running' && (
        <>
          <p className="hint" role="status">
            Working on {Math.min(done + 1, count)} of {count}… You can keep this open or leave it; it works in the background.
          </p>
          <progress className="shrink-bar" max={count} value={done} aria-label="Progress" />
          <button type="button" className="button" onClick={stop}>
            Stop
          </button>
        </>
      )}

      {phase === 'review' && (
        <>
          <p role="status">
            {chosen.length === 0
              ? 'Nothing to change.'
              : `${chosen.length} of ${count} will change from ${sizeLabel(before)} to ${sizeLabel(after)}.`}
          </p>
          <ul className="shrink-list">
            {results.map((item) => (
              <Result
                key={item.sticker.id}
                item={item}
                on={!off.has(item.sticker.id)}
                onToggle={() =>
                  setOff((set) => {
                    const next = new Set(set);
                    if (!next.delete(item.sticker.id)) next.add(item.sticker.id);
                    return next;
                  })
                }
              />
            ))}
          </ul>
          {results.length < count && <p className="hint">Stopped early. The rest were left as they are.</p>}
          <div className="chips" role="group" aria-label="How to save">
            <button type="button" className="chip" aria-pressed={mode === 'replace'} onClick={() => setMode('replace')}>
              Replace
            </button>
            <button type="button" className="chip" aria-pressed={mode === 'copy'} onClick={() => setMode('copy')}>
              Save as copies
            </button>
          </div>
          <p className="hint">{mode === 'replace' ? 'Keeps names, tags and collections. The earlier picture is kept behind it, and you can undo.' : `Adds ${convert ? 'converted' : '“(small)”'} copies in the same collections and leaves the originals alone.`} A sticker you only compressed before is squeezed again from its untouched original, so nothing is squeezed twice.</p>
          {problem && (
            <p className="hint wa-warning" role="alert">
              {problem}
            </p>
          )}
          <div className="tools-row">
            <button type="button" className="button" onClick={() => setPhase('setup')}>
              {convert ? 'Back' : 'Change size'}
            </button>
            <button type="button" className="button primary" disabled={!chosen.length || busy} onClick={() => void apply()}>
              {busy ? 'Saving…' : `Apply to ${chosen.length}`}
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}
