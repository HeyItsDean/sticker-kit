import { useRef, type KeyboardEvent, type PointerEvent as ReactPointer } from 'react';

interface Props {
  min: number;
  max: number;
  step: number;
  /** The two handles, in the same units as min and max. */
  start: number;
  end: number;
  /** The picture's current place, drawn as a thin line. */
  head?: number;
  /** The least the two handles may be apart. */
  gap?: number;
  startLabel: string;
  endLabel: string;
  format?(value: number): string;
  onChange(start: number, end: number): void;
  /** Called when a handle is let go, so the picture can show where it ended up. */
  onHandle?(which: 'start' | 'end', value: number): void;
}

/** A track with two handles to slide: where the kept part starts and where it ends. */
export function RangeScrubber({ min, max, step, start, end, head, gap = step, startLabel, endLabel, format = String, onChange, onHandle }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const span = Math.max(1e-9, max - min);
  const share = (value: number) => `${((value - min) / span) * 100}%`;
  const snap = (value: number) => Math.min(max, Math.max(min, Math.round(value / step) * step));

  const set = (which: 'start' | 'end', raw: number) => {
    if (which === 'start') {
      const next = Math.min(snap(raw), end - gap);
      const value = Math.max(min, next);
      onChange(value, end);
      onHandle?.('start', value);
    } else {
      const next = Math.max(snap(raw), start + gap);
      const value = Math.min(max, next);
      onChange(start, value);
      onHandle?.('end', value);
    }
  };

  const at = (event: ReactPointer) => {
    const box = track.current!.getBoundingClientRect();
    return min + Math.min(1, Math.max(0, (event.clientX - box.left) / Math.max(1, box.width))) * span;
  };
  const move = (which: 'start' | 'end') => (event: ReactPointer) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) set(which, at(event));
  };
  const down = (event: ReactPointer) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const keys = (which: 'start' | 'end') => (event: KeyboardEvent) => {
    const now = which === 'start' ? start : end;
    const jump = event.shiftKey ? step * 10 : step;
    const next = event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? now - jump : event.key === 'ArrowRight' || event.key === 'ArrowUp' ? now + jump : event.key === 'Home' ? min : event.key === 'End' ? max : null;
    if (next === null) return;
    event.preventDefault();
    set(which, next);
  };

  return (
    <div className="range-scrubber" ref={track}>
      <span className="range-rail" />
      <span className="range-kept" style={{ left: share(start), right: `calc(100% - ${share(end)})` }} />
      {head !== undefined && <span className="range-head" style={{ left: share(Math.min(max, Math.max(min, head))) }} />}
      {(['start', 'end'] as const).map((which) => {
        const value = which === 'start' ? start : end;
        return (
          <span
            key={which}
            className={`range-handle ${which}`}
            role="slider"
            tabIndex={0}
            aria-label={which === 'start' ? startLabel : endLabel}
            aria-valuemin={min}
            aria-valuemax={max}
            aria-valuenow={value}
            aria-valuetext={format(value)}
            style={{ left: share(value) }}
            onPointerDown={down}
            onPointerMove={move(which)}
            onKeyDown={keys(which)}
          />
        );
      })}
    </div>
  );
}
