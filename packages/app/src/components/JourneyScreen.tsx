import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { CollectionSummary, Hop, Library, Sticker } from '@stickerkit/core';
import { BADGE_GROUPS, BADGES, buildStats, type Stats } from '../journey/achievements';
import { freshBadges } from '../journey/watch';
import { flagOf, placeName } from '../journey/places';
import { useJourney } from '../journey/store';
import { loadWorld, type World } from '../journey/world';
import { GlobeView, type Pin } from './GlobeView';
import { Icon } from './Icon';
import { JourneySettings } from './JourneySettings';
import { Thumb } from './Thumb';

export type JourneyTab = 'globe' | 'badges';

interface Props {
  lib: Library;
  collections: CollectionSummary[];
  tab: JourneyTab;
  onTab(tab: JourneyTab): void;
}

const KIND: Record<Hop['kind'], string> = { made: 'Started', shared: 'Sent', received: 'Arrived' };
const dayText = (day: number) => new Date(day * 86_400_000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

const STAT_TILES: { key: keyof Stats; label: string }[] = [
  { key: 'made', label: 'Made' },
  { key: 'shared', label: 'Shared' },
  { key: 'packs', label: 'Packs opened' },
  { key: 'packsShared', label: 'Packs shared' },
  { key: 'stickers', label: 'Collected' },
  { key: 'countries', label: 'Countries' },
];

/** The Journey tab: a globe of where your stickers came from, and badges for making, sharing and collecting. */
export default function JourneyScreen({ lib, collections, tab, onTab }: Props) {
  const [state] = useJourney();
  const [world, setWorld] = useState<World>();
  const [settings, setSettings] = useState(false);
  const [place, setPlace] = useState<string>();
  const [stickerId, setStickerId] = useState<string>();
  const stickers = useLiveQuery(() => lib.list(), [lib]);

  useEffect(() => {
    let live = true;
    void loadWorld().then((w) => live && setWorld(w));
    return () => {
      live = false;
    };
  }, []);

  const trails = useMemo(() => (stickers ?? []).filter((s) => s.journey?.length), [stickers]);
  const byPlace = useMemo(() => {
    const map = new Map<string, Sticker[]>();
    for (const s of trails) for (const code of new Set(s.journey!.map((h) => h.place))) map.set(code, [...(map.get(code) ?? []), s]);
    return map;
  }, [trails]);
  const pins: Pin[] = useMemo(() => {
    const list: Pin[] = [...byPlace].map(([code, list]) => ({ code, count: list.length, home: state.on && code === state.place }));
    if (state.on && state.place && !byPlace.has(state.place)) list.push({ code: state.place, count: 0, home: true });
    return list;
  }, [byPlace, state.on, state.place]);
  const chosen = trails.find((s) => s.id === stickerId);
  const trailCodes = chosen?.journey?.map((h) => h.place);
  const stats = buildStats(stickers ?? [], collections.length, state);
  const here = place ? (byPlace.get(place) ?? []) : [];
  const places = [...byPlace].sort((a, b) => b[1].length - a[1].length || placeName(a[0]).localeCompare(placeName(b[0])));
  const fresh = freshBadges();

  const pick = (code: string) => {
    setPlace(code);
    setStickerId(undefined);
  };

  return (
    <section className={tab === 'globe' ? 'journey journey-fixed' : 'journey'} aria-label="Journey">
      <div className="journey-head">
        <div className="chips" role="group" aria-label="Journey view">
          <button type="button" className="chip" aria-pressed={tab === 'globe'} onClick={() => onTab('globe')}>
            Globe
          </button>
          <button type="button" className="chip" aria-pressed={tab === 'badges'} onClick={() => onTab('badges')}>
            Badges
          </button>
        </div>
        <button type="button" className="button quiet" aria-label="Privacy" onClick={() => setSettings(true)}>
          <Icon name="info" />
          <span>Privacy</span>
        </button>
      </div>

      {tab === 'globe' && (
        <>
          {!state.on && (
            <div className="journey-card">
              <p className="hint">Stamp stickers with your country and watch them travel. Country only, opt-in.</p>
              <button type="button" className="button primary" onClick={() => setSettings(true)}>
                Set up
              </button>
            </div>
          )}

          <div className="globe-stage">
            {world ? (
              <GlobeView
                world={world}
                pins={pins}
                lib={lib}
                stickers={trails}
                trail={trailCodes}
                selected={place}
                focus={place}
                onPick={pick}
                onPickSticker={(sticker, code) => {
                  setPlace(code);
                  setStickerId(sticker.id);
                }}
              />
            ) : (
              <div className="globe globe-loading" role="status">
                Loading the globe…
              </div>
            )}
          {place && (
            <div className="journey-card journey-sheet" aria-live="polite">
              <div className="journey-sheet-head">
                <h3>
                  {flagOf(place)} {placeName(place)}
                  {here.length > 0 && <span className="muted"> · {here.length === 1 ? '1 sticker' : `${here.length} stickers`}</span>}
                </h3>
                <button type="button" className="button quiet" aria-label="Close" onClick={() => { setPlace(undefined); setStickerId(undefined); }}>
                  <Icon name="close" />
                </button>
              </div>
              {here.length === 0 ? (
                <p className="hint">You are here. Trails start on this spot.</p>
              ) : (
                <div className="journey-strip" role="group" aria-label="Stickers here. Tap one to see its trail.">
                  {here.map((s) => (
                    <button key={s.id} type="button" aria-pressed={s.id === stickerId} aria-label={s.name} onClick={() => setStickerId(s.id === stickerId ? undefined : s.id)}>
                      <Thumb lib={lib} sticker={s} />
                    </button>
                  ))}
                </div>
              )}
              {chosen && (
                <ol className="journey-trail" aria-label={`Trail of ${chosen.name}`}>
                  {chosen.journey!.map((h) => (
                    <li key={h.id}>
                      <span aria-hidden="true">{flagOf(h.place)}</span>
                      <span>
                        {KIND[h.kind]} · {placeName(h.place)}
                      </span>
                      <time className="muted">{dayText(h.day)}</time>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}
          </div>

          {state.on && trails.length === 0 && <p className="hint globe-hint">Pins appear here as your stickers travel.</p>}

          {places.length > 0 && (
            <div className="journey-places">
              <ul aria-label="Places">
                {places.map(([code, list]) => (
                  <li key={code}>
                    <button type="button" aria-current={place === code || undefined} onClick={() => pick(code)}>
                      <span aria-hidden="true">{flagOf(code)}</span>
                      <span className="grow">{placeName(code)}</span>
                      <span className="count">{list.length}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {tab === 'badges' && (
        <>
          <div className="journey-stats">
            {STAT_TILES.map(({ key, label }) => (
              <div key={key}>
                <strong>{stats[key]}</strong>
                <span>{label}</span>
              </div>
            ))}
          </div>
          {BADGE_GROUPS.map((group) => (
            <section key={group.id} aria-label={`${group.title} badges`}>
              <h3 className="badge-group">{group.title}</h3>
              <ul className="badges">
                {BADGES.filter((badge) => badge.group === group.id).map((badge) => {
                  const value = Math.min(badge.value(stats), badge.goal);
                  const done = value >= badge.goal;
                  return (
                    <li key={badge.id} className={['badge', done && 'earned', fresh.has(badge.id) && 'fresh'].filter(Boolean).join(' ')}>
                      <span className="badge-icon" aria-hidden="true">
                        {done ? badge.emoji : '🔒'}
                      </span>
                      <span className="badge-title">{badge.title}</span>
                      <span className="badge-blurb">{badge.blurb}</span>
                      <progress max={badge.goal} value={value} aria-label={`${badge.title}: ${value} of ${badge.goal}`} />
                      <span className="badge-count">{done ? 'Earned' : `${value} / ${badge.goal}`}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </>
      )}

      {settings && world && <JourneySettings lib={lib} world={world} collections={collections} onClose={() => setSettings(false)} />}
    </section>
  );
}
