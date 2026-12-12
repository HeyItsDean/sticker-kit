import { useMemo, useState } from 'react';
import type { CollectionSummary, Library } from '@stickerkit/core';
import { clearMyHops } from '../journey/track';
import { flagOf, placeName } from '../journey/places';
import { useJourney } from '../journey/store';
import { allCodes, countryAt, type World } from '../journey/world';
import { Sheet } from './Sheet';

interface Props {
  lib: Library;
  world: World;
  collections: CollectionSummary[];
  onClose(): void;
}

/** The journey's privacy controls: on or off, which country counts as yours, what a hop holds, and taking hops back. */
export function JourneySettings({ lib, world, collections, onClose }: Props) {
  const [state, update] = useJourney();
  const [note, setNote] = useState('');
  const [sure, setSure] = useState(false);
  const places = useMemo(() => allCodes(world).map((code) => ({ code, name: placeName(code) })).sort((a, b) => a.name.localeCompare(b.name)), [world]);
  const sample = JSON.stringify({ id: 'a41f09c2e7b3', kind: 'shared', day: Math.floor(Date.now() / 86_400_000), place: state.place || 'CA' }, null, 1);

  const locate = () => {
    if (!navigator.geolocation) return setNote('This device can’t say where it is. Pick your country from the list.');
    setNote('Asking once…');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        // Looked at here, turned into a country and dropped. The numbers are never kept.
        const code = countryAt(world, position.coords.longitude, position.coords.latitude);
        if (code) {
          update((s) => ({ ...s, place: code }));
          setNote(`Looked once. Only the country (${placeName(code)}) was kept.`);
        } else setNote('Couldn’t tell the country. Pick it from the list.');
      },
      () => setNote('No location, and that’s fine. Pick your country from the list.'),
      { maximumAge: 600_000, timeout: 10_000, enableHighAccuracy: false },
    );
  };

  const quiet = new Set(state.quiet);
  const clear = async () => {
    if (!sure) return setSure(true);
    const removed = await clearMyHops(lib);
    setSure(false);
    setNote(removed ? `Took back ${removed} ${removed === 1 ? 'hop' : 'hops'} from your stickers.` : 'You had no hops to take back.');
  };

  return (
    <Sheet label="Journey privacy" kind="panel" onClose={onClose}>
      <div className="journey-settings">
        <h3>Journey privacy</h3>
        <p className="hint">Off until you turn it on. When it is on, a sticker you add, send or receive picks up a small stamp with your country. Nothing is ever sent to a server.</p>

        <label className="journey-switch">
          <input type="checkbox" checked={state.on} disabled={!state.place} onChange={(e) => update((s) => ({ ...s, on: e.target.checked }))} />
          <span>Record journeys</span>
        </label>
        {!state.place && <p className="hint">Choose your country first.</p>}

        <label className="journey-field">
          <span>Your country</span>
          <select value={state.place} onChange={(e) => update((s) => ({ ...s, place: e.target.value, on: e.target.value ? s.on : false }))}>
            <option value="">Not chosen</option>
            {places.map((p) => (
              <option key={p.code} value={p.code}>
                {flagOf(p.code)} {p.name}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="button quiet" onClick={locate}>
          Use my location once
        </button>

        <h4>What a hop holds</h4>
        <pre className="journey-sample" aria-label="Example of a hop">{sample}</pre>
        <p className="hint">A random id made fresh each time, what happened, the day, and the country. No time, no city, no coordinates, no name, no device or account, and the ids can’t be linked to each other. It lives in your library and in Sticker Kit shares and syncs. It is never written into a picture file, a pack for another app, or anything you send to WhatsApp, Telegram or Signal.</p>

        {collections.length > 0 && (
          <>
            <h4>Journeys by collection</h4>
            <p className="hint">Turn one off and nothing is added to it, and no trail goes out when you send it.</p>
            <div className="journey-collections">
              {collections.map((c) => (
                <label key={c.id} className="journey-switch">
                  <input
                    type="checkbox"
                    checked={!quiet.has(c.id)}
                    onChange={(e) => update((s) => ({ ...s, quiet: e.target.checked ? s.quiet.filter((id) => id !== c.id) : [...s.quiet, c.id] }))}
                  />
                  <span>{c.name}</span>
                </label>
              ))}
            </div>
          </>
        )}

        <h4>Take them back</h4>
        <button type="button" className={sure ? 'button danger' : 'button'} onClick={() => void clear()}>
          {sure ? 'Tap again to clear my hops' : 'Clear my hops'}
        </button>
        <p className="hint">Removes every hop you made from the stickers here. Copies you already gave to other people keep what they were given.</p>
        {note && <p className="hint" role="status">{note}</p>}
      </div>
    </Sheet>
  );
}
