import { useState } from 'react';
import { CATEGORIES, type Category, type CollectionSummary, type Library, type Sticker } from '@stickerkit/core';
import { Icon, type IconName } from './Icon';
import { Sheet } from './Sheet';
import { CollectionsOverview } from './CollectionsOverview';
import type { PreviewMode } from '../collectionPreview';

const KIND_INFO: Record<Category, { noun: string; hint: string; icon: IconName }> = {
  stickers: { noun: 'Sticker', hint: 'A picture or photo', icon: 'still' },
  gifs: { noun: 'Animation', hint: 'A GIF or short clip', icon: 'gif' },
  emoticons: { noun: 'Emoticon', hint: 'A text face like :-)', icon: 'emoticon' },
  soundbites: { noun: 'Soundbite', hint: 'A short sound to play', icon: 'soundbite' },
};


interface Props {
  lib: Library;
  collections: CollectionSummary[];
  covers: Map<string, Sticker[]>;
  preview: PreviewMode;
  shuffle: string;
  /** When the kind is already known (a drop, a paste) the sheet starts at the folders. */
  kind: Category | null;
  onChoose(choice: { id: string; kind: Category }): void;
  onClose(): void;
}

/** Add asks what, then where: first the kind of thing, then the folder it goes in, shown as the folders themselves. */
export function AddTargetSheet({ lib, collections, covers, preview, shuffle, kind: given, onChoose, onClose }: Props) {
  const [kind, setKind] = useState<Category | null>(given);
  const [naming, setNaming] = useState(false);
  const [error, setError] = useState('');

  return (
    <Sheet label={kind ? 'Which collection' : 'What do you want to add'} kind="panel" onClose={onClose}>
      {(leave) => {
        if (!kind) {
          return (
            <div className="add-step" key="kind">
              <h2 className="sheet-title">What do you want to add?</h2>
              <div className="add-kinds">
                {CATEGORIES.map((k) => {
                  const info = KIND_INFO[k];
                  return (
                    <button key={k} type="button" className="add-kind" onClick={() => setKind(k)}>
                      <span className="add-kind-badge">
                        <Icon name={info.icon} />
                      </span>
                      <span className="add-kind-name">{info.noun}</span>
                      <small className="muted">{info.hint}</small>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        }
        const mine = collections.filter((c) => (c.kind ?? 'stickers') === kind);
        const pick = (id: string) => {
          onChoose({ id, kind });
          leave();
        };
        return (
          <div className="add-step add-sheet" key={`folders-${kind}`}>
            <h2 className="sheet-title">Add to which collection?</h2>
            <p className="muted add-sub">Tap a collection to put your {KIND_INFO[kind].noun.toLowerCase()} in.</p>
            {mine.length > 0 && (
              <CollectionsOverview lib={lib} collections={mine} covers={covers} layout="compact" preview={preview} shuffle={shuffle} onOpen={pick} />
            )}
            {naming || mine.length === 0 ? (
              <form
                className="add-new"
                onSubmit={async (event) => {
                  event.preventDefault();
                  const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
                  if (!name) return setError('Give the collection a name');
                  try {
                    pick((await lib.createCollection(name, kind)).id);
                  } catch (problem) {
                    setError((problem as Error).message);
                  }
                }}
              >
                <input className="field" name="name" aria-label="New collection name" placeholder={mine.length ? 'New collection name' : 'Name your first collection'} autoFocus />
                <button type="submit" className="button primary">
                  Create
                </button>
                {error && (
                  <p className="error" role="alert">
                    {error}
                  </p>
                )}
              </form>
            ) : (
              <button type="button" className="add-new-button" onClick={() => setNaming(true)}>
                <Icon name="plus" />
                New collection
              </button>
            )}
            {!given && (
              <button type="button" className="add-back" onClick={() => { setKind(null); setNaming(false); setError(''); }}>
                Back
              </button>
            )}
          </div>
        );
      }}
    </Sheet>
  );
}
