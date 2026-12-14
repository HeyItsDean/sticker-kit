import { useEffect, useMemo, useRef, useState } from 'react';
import type { Library, Sticker } from '@stickerkit/core';
import { groupByCountry, layoutStickers } from '../journey/mapStickers';
import { angle, arc, countryPath, countryReach, project, type View, type World } from '../journey/world';
import { Thumb } from './Thumb';

export interface Pin {
  code: string;
  /** How many stickers touch this place. Bigger pins for more. */
  count: number;
  home?: boolean;
}

interface Props {
  world: World;
  pins: Pin[];
  /** The stickers that go on the map, each in the country its trail began in. More show, and bigger, the closer you look. */
  lib?: Library;
  stickers?: Sticker[];
  /** Places of one sticker's journey, in order. Drawn as a path across the globe. */
  trail?: string[];
  selected?: string;
  /** Turn to face this place (when it changes). */
  focus?: string;
  onPick(code: string): void;
  /** A sticker on the map was tapped. */
  onPickSticker?(sticker: Sticker, code: string): void;
}

const reduced = () => document.documentElement.dataset.motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches;

/** All the way in, a country fills the screen several times over. */
const MAX_ZOOM = 120;
const clampZoom = (z: number) => Math.max(1, Math.min(MAX_ZOOM, z));

const wrap = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;

/** A globe you can turn with a finger, a mouse or the arrow keys. Plain SVG, drawn from the bundled shapes. */
export function GlobeView({ world, pins, lib, stickers, trail, selected, focus, onPick, onPickSticker }: Props) {
  // Starts facing home, or the first pin, or the Atlantic when there is nothing to show yet.
  const [view, setView] = useState<View>(() => {
    const start = pins.find((p) => p.home) ?? pins[0];
    const at = start ? world.centre(start.code) : undefined;
    return at ? { lon: at[0], lat: Math.max(-50, Math.min(50, at[1])) } : { lon: -20, lat: 20 };
  });
  const target = useRef<View | null>(null);
  const frame = useRef(0);
  const drag = useRef<{ x: number; y: number; moved: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(1);
  const root = useRef<HTMLDivElement>(null);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef(0);
  const lastTap = useRef(0);
  // The globe fills its whole box. The sphere sits in the middle of it at zoom 1; zoomed in, the view fills the rectangle.
  const [box, setBox] = useState({ w: 1, h: 1 });

  const zoomTo = (z: number) => {
    zoomRef.current = clampZoom(z);
    setZoom(zoomRef.current);
  };

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => setBox({ w: Math.max(1, el.clientWidth), h: Math.max(1, el.clientHeight) });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const short = Math.min(box.w, box.h);
  // Half-extent of what is visible, in globe units: the shorter side shows 1.04 / zoom, the longer side more.
  const halfX = (1.04 / zoom) * (box.w / short);
  const halfY = (1.04 / zoom) * (box.h / short);

  // Wheel and trackpad pinch (which arrives as ctrl+wheel) zoom the globe. Needs a non-passive listener to stop the page from scrolling.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomTo(zoomRef.current * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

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

  // Zoomed in, only the countries that can be on screen are drawn: the rest are far away, and drawing them every frame is what makes turning slow.
  const seen = Math.asin(Math.min(1, Math.hypot(halfX, halfY))) + 0.05;
  const paths = useMemo(
    () =>
      world.countries.flatMap((c) => {
        if (zoom > 2.5) {
          const at = countryReach(c);
          if (angle(view.lon, view.lat, at.lon, at.lat) - at.r > seen) return [];
        }
        return [{ code: c.code, d: countryPath(c, view) }];
      }),
    [world, view, zoom, seen],
  );

  const groups = useMemo(() => groupByCountry(stickers ?? []), [stickers]);
  const pxPerUnit = (short * zoom) / 2.08;
  const placed = useMemo(
    () => (lib && groups.size ? layoutStickers(world, groups, view, pxPerUnit, halfX, halfY) : []),
    [lib, groups, world, view, pxPerUnit, halfX, halfY],
  );
  const covered = useMemo(() => new Set(placed.map((p) => p.code)), [placed]);

  const dots = pins.flatMap((pin) => {
    const at = world.centre(pin.code);
    if (!at) return [];
    const p = project(at[0], at[1], view);
    // A place that shows its own stickers needs no dot (the home ring stays).
    return p.front && (pin.home || !covered.has(pin.code)) ? [{ ...pin, x: p.x, y: p.y, depth: p.depth }] : [];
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
      ref={root}
      className={zoom > 1.35 ? 'globe zoomed' : 'globe'}
      role="group"
      aria-label="Globe. Drag it, or use the arrow keys, to turn it. Pinch, scroll or press plus and minus to zoom. The places list has the same places."
      tabIndex={0}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 30 : 10;
        if (e.key === 'ArrowLeft') turn(-step, 0);
        else if (e.key === 'ArrowRight') turn(step, 0);
        else if (e.key === 'ArrowUp') turn(0, step);
        else if (e.key === 'ArrowDown') turn(0, -step);
        else if (e.key === '+' || e.key === '=') zoomTo(zoomRef.current * 1.4);
        else if (e.key === '-') zoomTo(zoomRef.current / 1.4);
        else return;
        e.preventDefault();
      }}
      onPointerDown={(e) => {
        touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (touches.current.size === 2) {
          const [a, b] = [...touches.current.values()];
          pinch.current = Math.hypot(a!.x - b!.x, a!.y - b!.y);
          if (drag.current) drag.current.moved = 99;
        }
        drag.current = { x: e.clientX, y: e.clientY, moved: touches.current.size > 1 ? 99 : 0 };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (touches.current.size >= 2) {
          const [a, b] = [...touches.current.values()];
          const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
          if (pinch.current > 0 && dist > 0) zoomTo(zoomRef.current * (dist / pinch.current));
          pinch.current = dist;
          return;
        }
        const d = drag.current;
        if (!d) return;
        const k = 120 / zoomRef.current / short;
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
        const wasPinch = touches.current.size > 1;
        touches.current.delete(e.pointerId);
        pinch.current = 0;
        // Fingers left after a pinch must not start a stray drag or tap.
        if (touches.current.size > 0) {
          const [rest] = [...touches.current.values()];
          drag.current = { x: rest!.x, y: rest!.y, moved: 99 };
          return;
        }
        drag.current = null;
        if (wasPinch) return;
        // Two quick taps zoom in, or back out when already zoomed.
        if (d && d.moved <= 6) {
          const now = Date.now();
          if (now - lastTap.current < 320) {
            lastTap.current = 0;
            zoomTo(zoomRef.current > 1.2 ? 1 : 2.5);
            return;
          }
          lastTap.current = now;
        }
        // A tap, not a drag: pick the pin nearest to where the finger landed.
        if (!d || d.moved > 6) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const ux = ((e.clientX - rect.left) / rect.width) * 2 * halfX - halfX;
        const uy = ((e.clientY - rect.top) / rect.height) * 2 * halfY - halfY;
        // A sticker on the map takes the tap first.
        if (onPickSticker) {
          let hit: (typeof placed)[number] | undefined;
          for (const item of placed) {
            const half = item.size / 2 / pxPerUnit;
            if (Math.abs(item.x - ux) <= half && Math.abs(item.y - uy) <= half) hit = item;
          }
          if (hit) {
            onPickSticker(hit.sticker, hit.code);
            return;
          }
        }
        let best: Pin | undefined;
        let bestD = (0.12 / zoomRef.current) ** 2 + 0.0004;
        for (const dot of dots) {
          const dist = (dot.x - ux) ** 2 + (dot.y - uy) ** 2;
          if (dist < bestD) {
            bestD = dist;
            best = dot;
          }
        }
        if (best) onPick(best.code);
      }}
      onPointerCancel={(e) => {
        touches.current.delete(e.pointerId);
        pinch.current = 0;
        drag.current = null;
      }}
    >
      <svg style={{ '--z': zoom } as React.CSSProperties} viewBox={`${-halfX} ${-halfY} ${halfX * 2} ${halfY * 2}`} aria-hidden="true" focusable="false">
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
            <circle className="globe-pin-dot" r={(0.022 + Math.min(pin.count, 12) * 0.003) * (0.55 + pin.depth * 0.45) / Math.sqrt(zoom)} />
          </g>
        ))}
      </svg>
      {lib && placed.length > 0 && (
        <div className="globe-stickers" aria-hidden="true">
          {placed.map((item) => (
            <Thumb
              key={item.sticker.id}
              lib={lib}
              sticker={item.sticker}
              className="globe-sticker"
              style={{
                width: item.size,
                height: item.size,
                transform: `translate(${(box.w / 2 + item.x * pxPerUnit - item.size / 2).toFixed(1)}px, ${(box.h / 2 + item.y * pxPerUnit - item.size / 2).toFixed(1)}px)`,
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
