import { useEffect, useMemo, useRef, useState } from 'react';
import type { Library, Sticker } from '@stickerkit/core';
import { useObjectUrl } from '../hooks';
import { ownPicture, restingPicture, type Resting } from '../thumbCache';
import { getPackSound, useReducedMotion } from '../settings';
import { buzz, chime } from '../packs/feel';
import { MAX_SUMMARY, RARITY_LABEL, packOpenedDetail, rank, type Pack, type PackOpenedDetail, type Rarity } from '../packs/opening';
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

/** The full-screen moment of opening a new pack: tear it, turn each card over, and see what came. */
export default function PackOpening({ lib, pack, preview = false, onOpened, onAddToCollection, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const calm = useReducedMotion();
  const [stage, setStage] = useState<Stage>('sealed');
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [tear, setTear] = useState(0);
  const told = useRef(false);
  const drag = useRef<{ x: number; width: number; moved: boolean } | null>(null);

  const cards = pack.cards;
  const card = cards[index];
  const summaryCards = useMemo(() => pack.stickers.slice(0, MAX_SUMMARY), [pack]);

  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
  }, []);

  // Pictures are decoded as they come up: this card and the next, never the whole pack.
  useEffect(() => {
    const next = cards[index + 1];
    if (stage === 'cards' && next) void restingPicture(lib, next.sticker);
  }, [lib, cards, index, stage]);

  const announce = () => {
    if (told.current || preview) return;
    told.current = true;
    onOpened?.(packOpenedDetail(pack, true));
  };

  const finish = () => {
    announce();
    setStage('summary');
  };

  // Closing from anywhere still counts the pack as opened, so nothing is lost by pressing Escape.
  const close = () => {
    announce();
    onClose();
  };

  const open = () => {
    if (stage !== 'sealed') return;
    buzz('uncommon');
    if (getPackSound() === 'on') chime('common');
    setTear(1);
    if (calm) return setStage(cards.length ? 'cards' : 'summary');
    setStage('tearing');
    setTimeout(() => setStage(cards.length ? 'cards' : 'summary'), 650);
  };

  const press = () => {
    if (!card) return finish();
    if (!flipped) {
      setFlipped(true);
      buzz(card.rarity);
      if (getPackSound() === 'on') chime(card.rarity);
    } else if (index < cards.length - 1) {
      setFlipped(false);
      setIndex(index + 1);
    } else finish();
  };

  const rarityOfBest: Rarity = pack.best;
  const moving = pack.stickers.filter((s) => s.animated).length;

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
            Skip
          </button>
        )}
      </div>

      {(stage === 'sealed' || stage === 'tearing') && (
        <div className="pk-stage">
          <button
            type="button"
            className={`pk-pack${stage === 'tearing' ? ' tearing' : ''}`}
            style={{ ['--tear' as string]: tear }}
            aria-label={`Open the pack of ${plural(pack.stickers.length, 'sticker')}`}
            onPointerDown={(event) => {
              drag.current = { x: event.clientX, width: event.currentTarget.getBoundingClientRect().width, moved: false };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              const d = drag.current;
              if (!d) return;
              const dx = Math.abs(event.clientX - d.x);
              if (dx > 8) d.moved = true;
              if (d.moved) setTear(Math.min(1, dx / (d.width * 0.6)));
            }}
            onPointerUp={() => {
              const d = drag.current;
              drag.current = null;
              if (d?.moved) {
                if (tear >= 0.99) open();
                else setTear(0);
              }
            }}
            onClick={() => {
              // A drag ends in a click too; only a plain press or the keyboard opens it from here.
              if (drag.current?.moved) return;
              open();
            }}
          >
            <span className="pk-flap" />
            <span className="pk-body">
              <span className="pk-logo" aria-hidden="true">★</span>
              <strong>{plural(pack.stickers.length, 'sticker')}</strong>
              <span className="pk-sub">{moving ? `${plural(moving, 'moving one')} inside` : 'New pack'}</span>
            </span>
            <span className="pk-shine" aria-hidden="true" />
          </button>
          <p className="pk-hint">{calm ? 'Press to open' : 'Swipe across the top, or tap, to tear it open'}</p>
        </div>
      )}

      {stage === 'cards' && card && (
        <div className="pk-stage">
          <p className="pk-count" aria-live="polite">
            {index + 1} of {cards.length}
          </p>
          <button type="button" className={`pk-card r-${card.rarity}${flipped ? ' flipped' : ''}`} onClick={press} aria-label={flipped ? `${RARITY_LABEL[card.rarity]}: ${card.sticker.name}. Next` : 'Turn the card over'}>
            <span className="pk-face pk-back" aria-hidden="true">
              <span className="pk-logo">★</span>
            </span>
            <span className="pk-face pk-front">
              {flipped && <CardPicture lib={lib} sticker={card.sticker} live={!calm} />}
              {flipped && <span className="pk-new">{preview ? 'Preview' : 'New'}</span>}
              {flipped && <span className="pk-rarity">{RARITY_LABEL[card.rarity]}</span>}
              {flipped && rank(card.rarity) >= 2 && !calm && (
                <span className="pk-sparks" aria-hidden="true">
                  {Array.from({ length: 6 + rank(card.rarity) * 4 }, (_, i) => (
                    <i key={i} style={{ ['--a' as string]: `${(i * 360) / (6 + rank(card.rarity) * 4)}deg`, ['--d' as string]: `${60 + ((i * 37) % 50)}px`, ['--t' as string]: `${(i % 5) * 40}ms` }} />
                  ))}
                </span>
              )}
            </span>
          </button>
          <p className="pk-hint">{flipped ? (card.sticker.name || 'Sticker') : 'Tap the card'}</p>
        </div>
      )}

      {stage === 'summary' && (
        <div className="pk-stage pk-summary">
          <h2>{preview ? 'That is how it looks' : plural(pack.stickers.length, 'new sticker')}</h2>
          <p className="pk-sub">
            {[moving ? `${moving} moving` : '', rank(pack.best) > 0 ? `best find: ${RARITY_LABEL[pack.best]}` : ''].filter(Boolean).join(' · ') || 'A fresh batch for your collection'}
          </p>
          <div className="pk-grid">
            {summaryCards.map((s) => (
              <Thumb key={s.id} lib={lib} sticker={s} className="pk-mini thumb" />
            ))}
          </div>
          {pack.stickers.length > summaryCards.length && <p className="pk-sub">and {pack.stickers.length - summaryCards.length} more</p>}
          <div className="pk-actions">
            {!preview && onAddToCollection && (
              <button type="button" className="button" onClick={() => onAddToCollection(pack.stickers.map((s) => s.id))}>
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
