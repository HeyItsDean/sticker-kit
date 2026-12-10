import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { CollectionSummary, Library, Undo } from '@stickerkit/core';
import { GIF_DEFAULTS, GIF_LOOPS, GIF_SPEEDS, applyGifSettings, firstFrame, gifInfo, isPlainGif, normaliseGifSettings, type GifSettings } from '../gif';
import { useLeave, useObjectUrl } from '../hooks';
import { describeStill, makeStill } from '../still';
import { ACTION_LABELS, reason, safeFileName, type Platform, type SendAction, type StickerFile } from '../platform';
import { Icon } from './Icon';
import { DRAG_TYPE } from './Tile';

interface Props {
  lib: Library;
  platform: Platform;
  id: string;
  collections: CollectionSummary[];
  onSend(file: StickerFile, action: SendAction): void;
  onDelete(): void;
  onEdit(): void;
  onDragged(): void;
  onClose(): void;
  /** Says something short, with a way back where there is one. */
  notify(message: string, undo?: Undo): void;
}

const kilobytes = (size: number) =>
  size < 1024 * 1024 ? `${Math.max(1, Math.round(size / 1024))} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`;

export function Inspector({ lib, platform, id, collections, onSend, onDelete, onEdit, onDragged, onClose, notify }: Props) {
  const [leaving, leave] = useLeave(onClose);
  const record = useLiveQuery(() => lib.db.stickers.get(id), [lib, id]);
  const memberOf = useLiveQuery(() => lib.collectionsOf(id), [lib, id]) ?? [];
  // Loaded ahead of any click, so copying and sharing happen straight away.
  const [bytes, setBytes] = useState<{ id: string; data: Uint8Array }>();
  // Again whenever the picture changes, as it does when a GIF's speed is changed.
  useEffect(() => {
    void lib.file(id).then((file) => file && setBytes({ id, data: file.bytes }));
  }, [lib, id, record?.hash]);
  const data = bytes?.id === id ? bytes.data : undefined;
  const url = useObjectUrl(data, record?.mime ?? 'image/png');
  const [tag, setTag] = useState('');
  useEffect(() => setTag(''), [id]);

  if (!record || record.deletedAt !== null) return null;

  const file: StickerFile | undefined = data && {
    name: record.name,
    mime: record.mime,
    animated: record.animated,
    fileName: safeFileName(record.name, record.ext),
    bytes: data,
  };
  const actions = platform.actions(record);
  const isGif = record.mime === 'image/gif' && record.animated;
  const gif = isGif ? normaliseGifSettings(record.recipe?.kind === 'gif' ? record.recipe.edit : undefined) : GIF_DEFAULTS;
  const gifFacts = isGif && data ? gifInfo(data) : null;

  /** Applies speed and repeat settings, always from the original, so they can be changed again and again. */
  const changeGif = async (next: GifSettings) => {
    try {
      const original = await lib.originalOf(id);
      if (!original) return;
      if (isPlainGif(next)) {
        await lib.revert(id);
        return;
      }
      const bytes = applyGifSettings(original.bytes, next);
      if (bytes === original.bytes) return notify('This GIF can’t be changed.');
      await lib.applyEdit(id, { bytes, recipe: { kind: 'gif', edit: next } });
    } catch (error) {
      notify(`Couldn’t change the GIF: ${reason(error)}.`);
    }
  };

  /** Turns this sticker itself into a still one. Its moving original is kept. */
  const stillHere = async () => {
    const report = await makeStill(lib, [id]);
    notify(describeStill(report), report.changed ? report.undo : undefined);
  };

  /** Leaves this one moving, and adds a still copy next to it. */
  const stillCopy = async () => {
    if (!data) return;
    try {
      const report = await lib.add([{ name: `${record.name} still.png`, bytes: await firstFrame(data, record.mime) }]);
      const [stillId] = report.added;
      if (stillId) {
        await lib.setTags(stillId, record.tags);
        for (const collection of memberOf) await lib.addToCollection(collection, [stillId]);
      }
      notify(stillId ? `Made a still sticker from “${record.name}”. Find it under Stickers.` : 'You already have that still picture.');
    } catch (error) {
      notify(`Couldn’t make a still: ${reason(error)}.`);
    }
  };

  const addTag = () => {
    if (!tag.trim()) return;
    void lib.setTags(id, [...record.tags, ...tag.split(',')]);
    setTag('');
  };

  return (
    <>
    <div className={leaving ? 'scrim leaving' : 'scrim'} onClick={leave} />
    <aside className={leaving ? 'inspector leaving' : 'inspector'} aria-label={`Details for ${record.name}`}>
      <div className="grabber" aria-hidden="true" />
      <button type="button" className="icon-button close" onClick={leave} aria-label="Close details">
        <Icon name="close" />
      </button>

      <div className="preview">
        {url && (
          <img
            src={url}
            alt={record.name}
            draggable
            onDragStart={(event) => {
              if (platform.startDrag && file) {
                event.preventDefault();
                void platform.startDrag(file).then((dropped) => dropped && onDragged());
                return;
              }
              event.dataTransfer.setData(DRAG_TYPE, id);
              event.dataTransfer.setData('DownloadURL', `${record.mime}:${file?.fileName}:${url}`);
            }}
            onDragEnd={(event) => event.dataTransfer.dropEffect !== 'none' && onDragged()}
          />
        )}
      </div>

      <div className="row name-row">
        <input
          key={record.id + record.name}
          className="field grow"
          aria-label="Name"
          defaultValue={record.name}
          onBlur={(e) => void lib.rename(id, e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <button
          type="button"
          className="icon-button heart"
          aria-pressed={record.favorite}
          aria-label="Favourite"
          onClick={() => void lib.setFavorite([id], !record.favorite)}
        >
          <Icon name="heart" filled={record.favorite} />
        </button>
      </div>

      <div className="row actions">
        {actions.map((action, index) => (
          <button
            key={action}
            type="button"
            className={index === 0 ? 'button primary grow' : 'button'}
            disabled={!file}
            onClick={() => file && onSend(file, action)}
          >
            {ACTION_LABELS[action]}
          </button>
        ))}
        {!record.animated && (
          <button type="button" className="icon-button edit-button" aria-label="Edit sticker" title="Edit sticker" disabled={!file} onClick={onEdit}>
            <Icon name="edit" />
          </button>
        )}
      </div>
      {record.animated && actions.includes('save') && !actions.includes('copyFile') && (
        <p className="hint">This one moves. Copying a picture would freeze it, so send the file itself.</p>
      )}

      {record.animated && (
        <section className="still-offer" aria-label="Make it still">
          <h3>
            <span className="moving-tag">Moving</span> This sticker moves
          </h3>
          <p className="hint">WhatsApp packs can’t mix moving and still stickers, and many apps only take still pictures. Make it still to use it there.</p>
          <button type="button" className="button primary" disabled={!data} onClick={() => void stillHere()}>
            <Icon name="still" />
            <span>Make it a still sticker</span>
          </button>
          <button type="button" className="button quiet" disabled={!data} onClick={() => void stillCopy()}>
            Keep it moving, add a still copy
          </button>
        </section>
      )}


      <details className="more">
        <summary>
          <span>Details</span>
          <span className="meta">
            {record.width} × {record.height} {record.ext.toUpperCase()}, {kilobytes(record.size)}
          </span>
        </summary>
        <div className="more-body">
          {isGif && (
            <section className="gif-settings" aria-label="GIF settings">
              <h3>GIF settings</h3>
              <div className="chips" role="group" aria-label="Speed">
                {GIF_SPEEDS.map((speed) => (
                  <button key={speed} type="button" className="chip" aria-pressed={gif.speed === speed} onClick={() => void changeGif({ ...gif, speed })}>
                    {speed}×
                  </button>
                ))}
              </div>
              <div className="chips" role="group" aria-label="Repeat">
                {GIF_LOOPS.map((loops) => (
                  <button key={loops.label} type="button" className="chip" aria-pressed={gif.loops === loops.value} onClick={() => void changeGif({ ...gif, loops: loops.value })}>
                    {loops.label}
                  </button>
                ))}
              </div>
              <div className="tools-row">
                {record.source && (
                  <button type="button" className="button quiet" onClick={() => void changeGif(GIF_DEFAULTS)}>
                    Reset
                  </button>
                )}
              </div>
            </section>
          )}
          <section>
            <h3>Tags</h3>
            <ul className="tags">
              {record.tags.map((name) => (
                <li key={name}>
                  <button
                    type="button"
                    className="tag"
                    aria-label={`Remove tag ${name}`}
                    onClick={() => void lib.setTags(id, record.tags.filter((t) => t !== name))}
                  >
                    {name}
                    <Icon name="close" />
                  </button>
                </li>
              ))}
            </ul>
            <input
              className="field"
              aria-label="Add a tag"
              placeholder="Add a tag"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && addTag()}
              onBlur={addTag}
            />
          </section>
          {gifFacts && (
            <p className="hint">{`${gifFacts.frames} frames, ${(gifFacts.duration / 100).toFixed(1)} s, ${gifFacts.repeats === null ? 'plays once' : gifFacts.repeats === 0 ? 'repeats forever' : `plays ${gifFacts.repeats + 1} times`}`}</p>
          )}
          {collections.length > 0 && (
            <section>
              <h3>Collections</h3>
              {collections.map((collection) => (
                <label key={collection.id} className="check">
                  <input
                    type="checkbox"
                    checked={memberOf.includes(collection.id)}
                    onChange={(e) =>
                      void (e.target.checked
                        ? lib.addToCollection(collection.id, [id])
                        : lib.removeFromCollection(collection.id, [id]))
                    }
                  />
                  {collection.name}
                </label>
              ))}
            </section>
          )}
          {!record.animated && record.source && (
            <p className="hint edited-note">
              {record.recipe?.kind === 'still' ? 'Made still from a moving picture. The original is kept.' : 'Edited. The original is kept, so you can change the edit again.'}{' '}
              <button
                type="button"
                className="link"
                onClick={async () => {
                  const undo = await lib.revert(id);
                  notify(`“${record.name}” is back to the original.`, undo ?? undefined);
                }}
              >
                {record.recipe?.kind === 'still' ? 'Bring the animation back' : 'Put the original back'}
              </button>
            </p>
          )}
          <button type="button" className="button quiet danger" onClick={onDelete}>
            <Icon name="trash" />
            <span>Delete sticker</span>
          </button>
        </div>
      </details>
    </aside>
    </>
  );
}
