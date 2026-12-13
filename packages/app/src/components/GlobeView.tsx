import { useEffect, useMemo, useRef, useState } from 'react';
import { arc, countryPath, project, type View, type World } from '../journey/world';

export interface Pin {
  code: string;
  /** How many stickers touch this place. Bigger pins for more. */
  count: number;
  home?: boolean;
}

interface Props {
  world: World;
  pins: Pin[];
  /** Places of one sticker's journey, in order. Drawn as a path across the globe. */
  trail?: string[];
  selected?: string;
  /** Turn to face this place (when it changes). */
  focus?: string;
  onPick(code: string): void;
}

const reduced = () => document.documentElement.dataset.motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches;

const wrap = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;

/** A globe you can turn with a finger, a mouse or the arrow keys. Plain SVG, drawn from the bundled shapes. */
export function GlobeView({ world, pins, trail, selected, focus, onPick }: Props) {
  // Starts facing home, or the first pin, or the Atlantic when there is nothing to show yet.
  const [view, setView] = useState<View>(() => {
    const start = pins.find((p) => p.home) ?? pins[0];
    const at = start ? world.centre(start.code) : undefined;
    return at ? { lon: at[0], lat: Math.max(-50, Math.min(50, at[1])) } : { lon: -20, lat: 20 };
  });
  const target = useRef<View | null>(null);
  const frame = useRef(0);
  const drag = useRef<{ x: number; y: number; moved: number } | null>(null);

  // Turn towards a place: straight there for people who want less motion, eased otherwise.
  useEffect(() => {
    const at = focus ? world.centre(focus) : undefined;
    if (!at) return;
    const goal = { lon: at[0], lat: Math.max(-60, Math.min(60, at[1])) };
    if (reduced()) {
      setView(goal);
      return;
    }
    target.current = goal;
    const step = () => {
      const goalNow = target.current;
      if (!goalNow) return;
      let arrived = false;
      setView((v) => {
        const dl = wrap(goalNow.lon - v.lon);
        const dt = goalNow.lat - v.lat;
        if (Math.abs(dl) < 0.4 && Math.abs(dt) < 0.4) {
          arrived = true;
          return goalNow;
        }
        return { lon: wrap(v.lon + dl * 0.16), lat: v.lat + dt * 0.16 };
      });
      if (!arrived) frame.current = requestAnimationFrame(step);
    };
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame.current);
  }, [focus, world]);

  const paths = useMemo(() => world.countries.map((c) => ({ code: c.code, d: countryPath(c, view) })), [world, view]);

  const dots = pins.flatMap((pin) => {
    const at = world.centre(pin.code);
    if (!at) return [];
    const p = project(at[0], at[1], view);
    return p.front ? [{ ...pin, x: p.x, y: p.y, depth: p.depth }] : [];
  });

  const line = useMemo(() => {
    if (!trail || trail.length < 2) return [];
    const segments: string[] = [];
    for (let i = 1; i < trail.length; i++) {
      const a = world.centre(trail[i - 1]!);
      const b = world.centre(trail[i]!);
      if (!a || !b || trail[i - 1] === trail[i]) continue;
      let run = '';
      for (const [lon, lat] of arc(a, b)) {
        const p = project(lon, lat, view);
        if (p.front) run += `${run ? 'L' : 'M'}${p.x.toFixed(3)} ${p.y.toFixed(3)}`;
        else if (run) {
          segments.push(run);
          run = '';
        }
      }
      if (run) segments.push(run);
    }
    return segments;
  }, [trail, view, world]);

  const turn = (dLon: number, dLat: number) => {
    target.current = null;
    setView((v) => ({ lon: wrap(v.lon - dLon), lat: Math.max(-80, Math.min(80, v.lat + dLat)) }));
  };

  return (
    <div
      className="globe"
      role="group"
      aria-label="Globe. Drag it, or use the arrow keys, to turn it. The list below has the same places."
      tabIndex={0}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 30 : 10;
        if (e.key === 'ArrowLeft') turn(-step, 0);
        else if (e.key === 'ArrowRight') turn(step, 0);
        else if (e.key === 'ArrowUp') turn(0, step);
        else if (e.key === 'ArrowDown') turn(0, -step);
        else return;
        e.preventDefault();
      }}
      onPointerDown={(e) => {
        drag.current = { x: e.clientX, y: e.clientY, moved: 0 };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const k = 120 / e.currentTarget.getBoundingClientRect().width;
        const dx = e.clientX - d.x;
        const dy = e.clientY - d.y;
        d.x = e.clientX;
        d.y = e.clientY;
        d.moved += Math.abs(dx) + Math.abs(dy);
        // The surface follows the finger: dragging right brings the west into view, so the centre moves west.
        turn(dx * k * 1.4, dy * k * 1.4);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        // A tap, not a drag: pick the pin nearest to where the finger landed.
        if (!d || d.moved > 6) return;
        const box = e.currentTarget.getBoundingClientRect();
        const ux = ((e.clientX - box.left) / box.width) * 2.08 - 1.04;
        const uy = ((e.clientY - box.top) / box.height) * 2.08 - 1.04;
        let best: Pin | undefined;
        let bestD = 0.12 ** 2;
        for (const dot of dots) {
          const dist = (dot.x - ux) ** 2 + (dot.y - uy) ** 2;
          if (dist < bestD) {
            bestD = dist;
            best = dot;
          }
        }
        if (best) onPick(best.code);
      }}
      onPointerCancel={() => (drag.current = null)}
    >
      <svg viewBox="-1.04 -1.04 2.08 2.08" aria-hidden="true" focusable="false">
        <circle className="globe-sea" r="1" />
        {paths.map(({ code, d }) => (d ? <path key={code} d={d} className={code === selected ? 'globe-land selected' : 'globe-land'} /> : null))}
        <circle className="globe-rim" r="1" />
        {line.map((d, i) => (
          <path key={i} d={d} className="globe-trail" />
        ))}
        {dots.map((pin) => (
          <g
            key={pin.code}
            className={['globe-pin', pin.home && 'home', pin.code === selected && 'selected'].filter(Boolean).join(' ')}
            transform={`translate(${pin.x.toFixed(3)} ${pin.y.toFixed(3)})`}
          >
            <circle className="globe-pin-dot" r={(0.022 + Math.min(pin.count, 12) * 0.003) * (0.55 + pin.depth * 0.45)} />
          </g>
        ))}
      </svg>
    </div>
  );
}
