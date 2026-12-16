import { useEffect, useMemo, useRef, useState } from 'react';
import { categoryOf, type Library, type Sticker } from '@stickerkit/core';
import { useObjectUrl } from '../hooks';
import { ownPicture, restingPicture, type Resting } from '../thumbCache';
import { getPackSound, useReducedMotion } from '../settings';
import { buzz, chime } from '../packs/feel';
import { MAX_SUMMARY, RARITY_LABEL, batchCount, batchOf, packOpenedDetail, rank, type Pack, type PackOpenedDetail, type Rarity } from '../packs/opening';
import { Thumb } from './Thumb';

interface Props {
  lib: Library;
  pack: Pack;
  /** The sender's try-out: nothing was added, so there is nothing to add to a collection and nothing is announced. */
  preview?: boolean;
  /** Called once when the person finishes or skips, with what to announce. */
  onOpened?(detail: PackOpenedDetail): void;
  onAddToCollection?(ids: string[]): void;
  onClose(): void;
}

type Stage = 'sealed' | 'tearing' | 'cards' | 'summary';
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** What a pack's contents are called: stickers, emoticons and animations are all "things" in a mixed pack. */
const thing = (n: number, stickers: Sticker[], fresh = false) => {
  const kinds = new Set(stickers.map(categoryOf));
  const noun = kinds.size === 1 ? { stickers: 'sticker', gifs: 'animation', emoticons: 'emoticon', soundbites: 'soundbite' }[[...kinds][0]!] : 'item';
  return plural(n, (fresh ? 'new ' : '') + noun);
};

/** One card's picture. Moving ones play only on the card being looked at, and only for someone who has not asked for calm. */
function CardPicture({ lib, sticker, live }: { lib: Library; sticker: Sticker; live: boolean }) {
  const [rest, setRest] = useState<Resting>();
  const [own, setOwn] = useState<Uint8Array>();
  const playable = live && sticker.animated && !sticker.mime.startsWith('video/');
  useEffect(() => {
    let current = true;
    void restingPicture(lib, sticker).then((found) => current && found && setRest(found));
    return () => {
      current = false;
    };
  }, [lib, sticker.id, sticker.hash]);
  useEffect(() => {
    if (!playable) {
      setOwn(undefined);
      return;
    }
    let current = true;
    void ownPicture(lib, sticker).then((bytes) => current && bytes && setOwn(bytes));
    return () => {
      current = false;
    };
  }, [lib, sticker.id, sticker.hash, playable]);
  const url = useObjectUrl(own ?? rest?.bytes, own ? sticker.mime : (rest?.mime ?? 'image/webp'));
  return url ? <img src={url} alt={sticker.alt || sticker.name} decoding="async" draggable={false} /> : <span className="pk-wait" aria-hidden="true" />;
}

type Point = { x: number; y: number };
const length = (p: Point) => Math.hypot(p.x, p.y);
const toward = (p: Point): Point => {
  const l = length(p) || 1;
  return { x: p.x / l, y: p.y / l };
};
/** How far a finger has to travel, in any direction, to open the pack or send a batch away. */
const OPEN_DISTANCE = 90;
const SEND_DISTANCE = 80;

/**
 * The full-screen moment of opening a new pack: swipe it open in any direction, then see a few cards at a time and
 * swipe each handful away. What was already in the library is merged, and only listed at the end.
 */
export default function PackOpening({ lib, pack, preview = false, onOpened, onAddToCollection, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const calm = useReducedMotion();
  const [stage, setStage] = useState<Stage>(!preview && pack.cards.length === 0 && pack.owned.length > 0 ? 'summary' : 'sealed');
  const [batchIndex, setBatchIndex] = useState(0);
  /** How many cards of this batch are face up. */
  const [shown, setShown] = useState(0);
  /** Where the pack or batch is right now while a finger moves it, or while it flies off. */
  const [offset, setOffset] = useState<Point | null>(null);
  const [motion, setMotion] = useState<'idle' | 'drag' | 'fly'>('idle');
  const told = useRef(false);
  const gesture = useRef<{ x: number; y: number; at: number; moved: boolean } | null>(null);
  const turned = useRef(new Set<string>());
  const openedList = useRef<HTMLDivElement>(null);

  const cards = pack.cards;
  const batches = batchCount(cards);
  const batch = useMemo(() => batchOf(cards, batchIndex), [cards, batchIndex]);
  /** Everything from the batches already turned over: it stays on screen and grows as more are opened. */
  const opened = useMemo(() => cards.slice(0, batchIndex * 3), [cards, batchIndex]);
  const summaryCards = useMemo(() => pack.stickers.slice(0, MAX_SUMMARY), [pack]);
  const ownedCards = useMemo(() => pack.owned.slice(0, MAX_SUMMARY), [pack]);

  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
  }, []);

  // Pictures are decoded as they come up: this batch and the next, never the whole pack.
  useEffect(() => {
    if (stage !== 'cards') return;
    for (const next of batchOf(cards, batchIndex + 1)) void restingPicture(lib, next.sticker);
  }, [lib, cards, batchIndex, stage]);

  // Keep the newest of the opened cards in view as the list grows.
  useEffect(() => {
    const el = openedList.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: calm ? 'auto' : 'smooth' });
  }, [opened.length, calm]);

  const announce = () => {
    if (told.current || preview) return;
    told.current = true;
    onOpened?.(packOpenedDetail(pack, true));
  };

  const finish = () => {
    announce();
    setOffset(null);
    setMotion('idle');
    setStage('summary');
  };

  // Closing from anywhere still counts the pack as opened, so nothing is lost by pressing Escape.
  const close = () => {
    announce();
    onClose();
  };

  /** Turns card `i` of the batch face up, with its buzz and chime. Each card only once. */
  const turn = (i: number) => {
    const card = batch[i];
    const key = `${batchIndex}:${i}`;
    if (!card || turned.current.has(key)) return;
    turned.current.add(key);
    setShown((n) => Math.max(n, i + 1));
    buzz(card.rarity);
    if (getPackSound() === 'on') chime(card.rarity);
  };
  const turnAll = () => batch.forEach((_, i) => turn(i));

  // Each new batch is dealt face down and turns over one card after another.
  useEffect(() => {
    if (stage !== 'cards') return;
    setShown(0);
    setOffset(null);
    setMotion('idle');
    const timers = batch.map((_, i) => setTimeout(() => turn(i), calm ? 0 : 380 + i * 190));
    return () => timers.forEach(clearTimeout);
    // `turn` only reads `batch` and `batchIndex`, which are what this effect depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, batchIndex, calm]);

  const open = (direction: Point = { x: 0, y: -1 }) => {
    if (stage !== 'sealed') return;
    buzz('uncommon');
    if (getPackSound() === 'on') chime('common');
    const next = cards.length ? 'cards' : 'summary';
    if (calm) return setStage(next);
    setOffset({ x: direction.x * 60, y: direction.y * 60 });
    setMotion('fly');
    setStage('tearing');
    setTimeout(() => setStage(next), 520);
  };

  /** Sends this batch off in `direction`, then deals the next, or ends with the summary after the last. */
  const advance = (direction: Point = { x: 0, y: -1 }) => {
    if (motion === 'fly') return;
    const last = batchIndex >= batches - 1;
    if (calm) return last ? finish() : setBatchIndex(batchIndex + 1);
    setMotion('fly');
    setOffset({ x: direction.x * window.innerWidth * 1.1, y: direction.y * window.innerHeight * 1.1 });
    setTimeout(() => (last ? finish() : setBatchIndex(batchIndex + 1)), 240);
  };

  const begin = (event: React.PointerEvent<HTMLElement>) => {
    if (motion === 'fly') return;
    gesture.current = { x: event.clientX, y: event.clientY, at: performance.now(), moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const track = (event: React.PointerEvent<HTMLElement>) => {
    const g = gesture.current;
    if (!g) return;
    const move = { x: event.clientX - g.x, y: event.clientY - g.y };
    if (length(move) > 8) g.moved = true;
    if (g.moved) {
      setMotion('drag');
      setOffset(move);
    }
  };
  /** Ends a touch: tells the caller the direction when it was a real swipe, or `null` for a tap or a short drag. */
  const release = (event: React.PointerEvent<HTMLElement>): { swipe: Point | null; tap: boolean } => {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return { swipe: null, tap: false };
    const move = { x: event.clientX - g.x, y: event.clientY - g.y };
    const speed = length(move) / Math.max(1, performance.now() - g.at);
    if (!g.moved) return { swipe: null, tap: true };
    return { swipe: length(move) > (stage === 'sealed' ? OPEN_DISTANCE : SEND_DISTANCE) || (speed > 0.6 && length(move) > 30) ? toward(move) : null, tap: false };
  };

  const rarityOfBest: Rarity = pack.best;
  const moving = pack.stickers.filter((s) => s.animated).length;
  const total = pack.stickers.length;
  const from = batchIndex * 3 + 1;
  const to = Math.min(cards.length, from + batch.length - 1);
  const allShown = shown >= batch.length;
  const pull = offset ? Math.min(1, length(offset) / OPEN_DISTANCE) : 0;
  const style = offset ? { transform: `translate(${offset.x}px, ${offset.y}px) rotate(${Math.max(-18, Math.min(18, offset.x * 0.05))}deg)` } : undefined;

  const next = (direction?: Point) => (allShown ? advance(direction) : turnAll());

  return (
    <dialog
      ref={ref}
      className="pk"
      data-best={rarityOfBest}
      data-stage={stage}
      aria-label={preview ? 'Preview of opening a pack' : 'Opening a new pack'}
      onClose={close}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <div className="pk-top">
        {preview && <span className="pk-badge">Preview: this is how it opens for them</span>}
        {stage !== 'summary' && (
          <button type="button" className="pk-skip" onClick={finish}>
            Skip all
          </button>
        )}
      </div>

      {(stage === 'sealed' || stage === 'tearing') && (
        <div className="pk-stage">
          <button
            type="button"
            className={`pk-pack${stage === 'tearing' ? ' tearing' : ''}${motion === 'drag' ? ' dragging' : ''}`}
            style={{ ['--tear' as string]: pull, ...(stage === 'sealed' ? style : undefined) }}
            aria-label={`Open the pack of ${thing(total, pack.stickers)}`}
            onPointerDown={begin}
            onPointerMove={track}
            onPointerCancel={() => {
              gesture.current = null;
              setOffset(null);
              setMotion('idle');
            }}
            onPointerUp={(event) => {
              const { swipe, tap } = release(event);
              if (swipe) open(swipe);
              else {
                setOffset(null);
                setMotion('idle');
                if (tap) open();
              }
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                open();
              }
            }}
          >
            <span className="pk-flap" />
            <span className="pk-body">
              <span className="pk-logo" aria-hidden="true">★</span>
              <strong>{thing(total, pack.stickers)}</strong>
              <span className="pk-sub">
                {[moving ? `${moving} moving` : '', pack.owned.length ? `${pack.owned.length} you already had` : ''].filter(Boolean).join(' · ') || 'New pack'}
              </span>
            </span>
            <span className="pk-shine" aria-hidden="true" />
          </button>
          <p className="pk-hint">{calm ? 'Press to open' : 'Swipe any way, or tap, to open'}</p>
        </div>
      )}

      {stage === 'cards' && batch.length > 0 && (
        <div className="pk-stage">
          <p className="pk-count" aria-live="polite">
            {from === to ? from : `${from}–${to}`} of {cards.length}
          </p>
          <div className="pk-progress" aria-hidden="true">
            <i style={{ width: `${(to / cards.length) * 100}%` }} />
          </div>
          {opened.length > 0 && (
            <div ref={openedList} className="pk-opened" role="list" aria-label={`Opened so far: ${opened.length}`}>
              {opened.map((card) => (
                <span key={card.sticker.id} role="listitem" className={`pk-chip r-${card.rarity}`}>
                  <Thumb lib={lib} sticker={card.sticker} className="pk-mini thumb" />
                </span>
              ))}
            </div>
          )}
          <div
            key={batchIndex}
            className={`pk-batch n${batch.length}`}
            data-motion={motion}
            style={style}
            role="group"
            tabIndex={0}
            aria-label={`${batch.map((c) => c.sticker.name || 'Sticker').join(', ')}. Swipe any way, or press Enter, for the next ones`}
            onPointerDown={begin}
            onPointerMove={track}
            onPointerCancel={() => {
              gesture.current = null;
              setOffset(null);
              setMotion('idle');
            }}
            onPointerUp={(event) => {
              const { swipe, tap } = release(event);
              if (swipe) next(swipe);
              else {
                setOffset(null);
                setMotion('idle');
                if (tap) next();
              }
            }}
            onKeyDown={(event) => {
              const keys: Record<string, Point> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };
              if (keys[event.key]) {
                event.preventDefault();
                next(keys[event.key]);
              } else if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                next();
              }
            }}
          >
            {batch.map((card, i) => {
              const flipped = i < shown;
              return (
                <div key={card.sticker.id} className={`pk-card r-${card.rarity}${flipped ? ' flipped' : ''}`} style={{ ['--i' as string]: i }}>
                  <span className="pk-face pk-back" aria-hidden="true">
                    <span className="pk-logo">★</span>
                  </span>
                  <span className="pk-face pk-front">
                    {flipped && <CardPicture lib={lib} sticker={card.sticker} live={!calm} />}
                    {flipped && <span className="pk-new">{preview ? 'Preview' : 'New'}</span>}
                    {flipped && <span className="pk-rarity">{RARITY_LABEL[card.rarity]}</span>}
                    {flipped && rank(card.rarity) >= 2 && !calm && (
                      <span className="pk-sparks" aria-hidden="true">
                        {Array.from({ length: 6 + rank(card.rarity) * 4 }, (_, k) => (
                          <i key={k} style={{ ['--a' as string]: `${(k * 360) / (6 + rank(card.rarity) * 4)}deg`, ['--d' as string]: `${60 + ((k * 37) % 50)}px`, ['--t' as string]: `${(k % 5) * 40}ms` }} />
                        ))}
                      </span>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
          <p className="pk-hint">{allShown ? (batchIndex >= batches - 1 ? 'Swipe any way to finish' : `Swipe any way for the next ${batchOf(cards, batchIndex + 1).length}`) : 'Tap to turn them all over'}</p>
          <button type="button" className="button pk-next" onClick={() => next()}>
            {!allShown ? 'Turn over' : batchIndex >= batches - 1 ? 'Finish' : 'Next'}
          </button>
        </div>
      )}

      {stage === 'summary' && (
        <div className="pk-stage pk-summary">
          <h2>{preview ? 'That is how it looks' : pack.source === 'starter' && total ? `${thing(total, pack.stickers, true)} from Sticker Kit` : total ? thing(total, pack.stickers, true) : 'Nothing new'}</h2>
          <p className="pk-sub">
            {total === 0 && pack.owned.length
              ? `All ${pack.owned.length} were already in your library, so nothing was copied.`
              : [moving ? `${moving} moving` : '', rank(pack.best) > 0 ? `best find: ${RARITY_LABEL[pack.best]}` : '', pack.owned.length ? `${pack.owned.length} you already had, merged` : ''].filter(Boolean).join(' · ') || 'A fresh batch for your collection'}
          </p>
          {summaryCards.length > 0 && (
            <div className="pk-grid" aria-label="New stickers">
              {summaryCards.map((s) => (
                <Thumb key={s.id} lib={lib} sticker={s} className="pk-mini thumb" />
              ))}
            </div>
          )}
          {total > summaryCards.length && <p className="pk-sub">and {total - summaryCards.length} more</p>}
          {ownedCards.length > 0 && (
            <>
              <p className="pk-sub pk-owned-title">Already in your library (merged, not duplicated)</p>
              <div className="pk-grid pk-owned" aria-label="Already owned">
                {ownedCards.map((s) => (
                  <Thumb key={s.id} lib={lib} sticker={s} className="pk-mini thumb" />
                ))}
              </div>
              {pack.owned.length > ownedCards.length && <p className="pk-sub">and {pack.owned.length - ownedCards.length} more</p>}
            </>
          )}
          <div className="pk-actions">
            {!preview && onAddToCollection && (
              <button type="button" className="button" onClick={() => onAddToCollection([...pack.stickers, ...pack.owned].map((s) => s.id))}>
                Add to collection…
              </button>
            )}
            <button type="button" className="button primary" onClick={close} autoFocus>
              {preview ? 'Close' : 'Done'}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
